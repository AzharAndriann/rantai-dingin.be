import { randomUUID } from 'node:crypto';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '../env';
import { ApiError } from '../lib/errors';

const mimeTypes = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const;
export type ImageMime = keyof typeof mimeTypes;

function client() {
  if (!env.S3_ENDPOINT || !env.S3_BUCKET || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY)
    throw new ApiError(503, 'Penyimpanan foto belum dikonfigurasi.');
  return new S3Client({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
  });
}

export async function presignPhoto(coopId: string, mimeType: ImageMime) {
  const key = `${coopId}/${randomUUID()}.${mimeTypes[mimeType]}`;
  const uploadUrl = await getSignedUrl(
    client(),
    new PutObjectCommand({ Bucket: env.S3_BUCKET, Key: key, ContentType: mimeType }),
    { expiresIn: 300 },
  );
  return { key, uploadUrl, expiresIn: 300 };
}

export async function presignPhotoRead(coopId: string, key: string) {
  if (!key.startsWith(`${coopId}/`)) throw new ApiError(403, 'Foto bukan milik koperasi ini.');
  const photoUrl = await getSignedUrl(
    client(),
    new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key }),
    { expiresIn: 300 },
  );
  return { photoUrl, photoKey: key, expiresIn: 300 };
}

export async function photoData(coopId: string, key: string) {
  if (!key.startsWith(`${coopId}/`)) throw new ApiError(403, 'Foto bukan milik koperasi ini.');
  const object = await client().send(new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key }));
  const mimeType = object.ContentType ?? '';
  if (
    !(mimeType in mimeTypes) ||
    !object.Body ||
    (object.ContentLength ?? Infinity) > 5 * 1024 * 1024
  )
    throw new ApiError(400, 'Foto harus JPEG/PNG/WebP dan maksimal 5 MB.');
  const bytes = await object.Body.transformToByteArray();
  if (bytes.length > 5 * 1024 * 1024) throw new ApiError(400, 'Foto terlalu besar.');
  return { data: Buffer.from(bytes).toString('base64'), mimeType };
}
