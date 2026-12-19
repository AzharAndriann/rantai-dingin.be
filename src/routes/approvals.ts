import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { prisma } from '../db';
import { approve, reject } from '../services/approvals';
import { idParams, pagination, secure } from './schemas';
import { required } from '../lib/errors';
import { apiResponse } from '../lib/apiResponse';
import { approvalDetailSchema } from './responses';

export const approvalRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/:id',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['approvals'],
        summary: 'Detail usulan dengan konteks batch, penawaran, dan pengambil keputusan',
        security: secure,
        params: idParams,
        response: { 200: approvalDetailSchema },
      },
    },
    async (request) => {
      const coopId = request.user.coopId;
      const approval = required(
        await prisma.approval.findFirst({
          where: { id: request.params.id, coopId },
        }),
        'Usulan tidak ditemukan.',
      );
      const params = approval.finalParams ?? approval.proposedParams;
      const args = params && typeof params === 'object' && !Array.isArray(params) ? params : {};
      const offerId = typeof args.offerId === 'string' ? args.offerId : undefined;
      const offer = offerId
        ? await prisma.offer.findFirst({
            where: { id: offerId, batch: { coopId }, buyer: { coopId } },
            include: { buyer: true },
          })
        : null;
      const batchId =
        approval.batchId ?? (typeof args.batchId === 'string' ? args.batchId : offer?.batchId);
      const [batch, decidedBy] = await Promise.all([
        batchId
          ? prisma.batch.findFirst({
              where: { id: batchId, coopId },
              include: { species: true, room: true },
            })
          : null,
        approval.decidedById
          ? prisma.user.findFirst({
              where: { id: approval.decidedById, coopId },
              select: { id: true, name: true, role: true },
            })
          : null,
      ]);
      return apiResponse(approvalDetailSchema, { ...approval, batch, offer, decidedBy });
    },
  );
  app.get(
    '/',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['approvals'],
        security: secure,
        querystring: pagination.extend({
          status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'EXECUTED', 'FAILED']).optional(),
        }),
      },
    },
    (request) => {
      const { take, skip, status } = request.query;
      return prisma.approval.findMany({
        where: { coopId: request.user.coopId, status },
        take,
        skip,
        orderBy: [{ urgency: 'desc' }, { createdAt: 'desc' }],
      });
    },
  );
  app.post(
    '/:id/approve',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['approvals'],
        security: secure,
        params: idParams,
        body: z
          .strictObject({
            edited_params: z
              .record(z.string().regex(/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/), z.unknown())
              .optional(),
          })
          .default({}),
      },
    },
    (request) =>
      approve(request.params.id, request.user.coopId, request.user.sub, request.body.edited_params),
  );
  app.post(
    '/:id/reject',
    {
      preHandler: app.onlyManager,
      schema: {
        tags: ['approvals'],
        security: secure,
        params: idParams,
        body: z.object({ reason: z.string().min(3).max(2000) }),
      },
    },
    (request) =>
      reject(request.params.id, request.user.coopId, request.user.sub, request.body.reason),
  );
};
