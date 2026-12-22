import multipart from '@fastify/multipart';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { jsonSchemaTransform } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { apiResponse } from '../lib/apiResponse';
import { ApiError } from '../lib/errors';
import { MAX_PHOTO_BYTES, uploadPhoto } from '../services/storage';
import { secure } from './schemas';

const uploadedPhotoSchema = z.object({ photo_key: z.string() });
const errorSchema = z.object({ error: z.string() });

export const batchPhotoRoutes: FastifyPluginAsyncZod = async (app) => {
  await app.register(multipart, {
    throwFileSizeLimit: true,
    limits: {
      fileSize: MAX_PHOTO_BYTES,
      files: 1,
      fields: 0,
      parts: 1,
      fieldNameSize: 100,
      headerPairs: 50,
    },
  });
  app.post(
    '/photo',
    {
      // Authenticate before the multipart stream is read or buffered.
      onRequest: app.authenticate,
      config: {
        rateLimit: { max: 20, timeWindow: '1 minute' },
        swaggerTransform: (input) => {
          const transformed = jsonSchemaTransform(input);
          return {
            ...transformed,
            schema: {
              ...transformed.schema,
              // The handler validates streamed parts; Swagger needs the file picker schema.
              body: {
                type: 'object',
                required: ['file'],
                additionalProperties: false,
                properties: {
                  file: {
                    type: 'string',
                    format: 'binary',
                    description: 'Satu foto JPEG/PNG/WebP, maksimal 5 MB.',
                  },
                },
              },
            },
          };
        },
      },
      schema: {
        tags: ['batches'],
        summary: 'Upload langsung satu foto lewat form-data; hasilkan photo_key untuk batch',
        security: secure,
        consumes: ['multipart/form-data'],
        response: {
          201: uploadedPhotoSchema,
          400: errorSchema,
          413: errorSchema,
          415: errorSchema,
          503: errorSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.isMultipart())
        throw new ApiError(415, 'Gunakan multipart/form-data dengan field file.');
      let photo: { bytes: Buffer; mimeType: string } | undefined;
      try {
        for await (const part of request.parts()) {
          if (part.type !== 'file') throw new ApiError(400, 'Kirim satu foto pada field file.');
          const bytes = await part.toBuffer();
          if (part.fieldname !== 'file' || photo)
            throw new ApiError(400, 'Kirim satu foto pada field file.');
          if (part.file.truncated) throw new ApiError(413, 'Ukuran foto maksimal 5 MB.');
          photo = { bytes, mimeType: part.mimetype };
        }
      } catch (error) {
        if (error instanceof Error && !('statusCode' in error))
          throw new ApiError(
            400,
            'Form-data tidak valid. Kirim satu file foto dengan boundary yang benar.',
          );
        throw error;
      }
      if (!photo) throw new ApiError(400, 'File foto wajib diisi pada field file.');
      const result = await uploadPhoto(request.user.coopId, photo.bytes, photo.mimeType);
      reply.header('cache-control', 'private, no-store');
      return reply.code(201).send(apiResponse(uploadedPhotoSchema, result));
    },
  );
};
