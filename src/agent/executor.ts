import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { ApiError, required } from '../lib/errors';
import { json } from '../lib/json';
import { publish } from '../lib/sse';
import { writeLog } from '../services/activityLog';
import { notify } from '../services/notify';
import { buyerEmail, emailSettings } from '../services/email';
import { toolRegistry } from './tools';
import { proposalMeta, type ToolContext, type ToolDef } from './tools/types';

export interface Proposal {
  toolName: string;
  action: string;
  reason: string;
  impactRp: number;
  alternatives: string[];
  proposedParams: unknown;
  batchId?: string;
  dedupeKey: string;
  urgency: number;
}

export interface ExecutorDependencies {
  registry: Map<string, ToolDef>;
  propose: (proposal: Proposal, ctx: ToolContext) => Promise<{ id: string }>;
  log: (ctx: ToolContext, name: string, args: unknown, output: unknown) => Promise<unknown>;
  notifyMedium: (ctx: ToolContext, name: string) => Promise<unknown>;
}

export function createAgentExecutor(deps: ExecutorDependencies) {
  return async (name: string, rawArgs: unknown, ctx: ToolContext) => {
    const tool = deps.registry.get(name);
    if (!tool) return { error: `Tool "${name}" tidak ada.` };
    const parsed = tool.schema.safeParse(rawArgs);
    if (!parsed.success) return { error: 'Argumen tidak valid', detail: parsed.error.issues };
    const args = parsed.data;
    // Fail closed even if a future HIGH tool is accidentally registered incorrectly.
    if (tool.risk === 'HIGH' || tool.requiresApproval) {
      const meta = proposalMeta.parse(args);
      const batchId = tool.batchIdOf?.(args);
      const actionable = { ...(args as Record<string, unknown>) };
      for (const key of ['alasan', 'dampak_rupiah', 'alternatif']) delete actionable[key];
      const identity = JSON.stringify(
        Object.fromEntries(Object.entries(actionable).sort(([a], [b]) => a.localeCompare(b))),
      );
      const approval = await deps.propose(
        {
          toolName: name,
          action: tool.describeAction?.(args) ?? name,
          reason: meta.alasan,
          impactRp: meta.dampak_rupiah,
          alternatives: meta.alternatif,
          proposedParams: args,
          batchId,
          dedupeKey: `${name}:${batchId ?? createHash('sha256').update(identity).digest('hex')}`,
          urgency: Math.min(2147483647, Math.abs(meta.dampak_rupiah)),
        },
        ctx,
      );
      return { status: 'pending_approval', id_persetujuan: approval.id };
    }
    const output = await tool.handler(args, ctx);
    await deps.log(ctx, name, args, output);
    if (tool.risk === 'MEDIUM' && tool.name !== 'kirim_peringatan_staf')
      await deps.notifyMedium(ctx, name);
    return output;
  };
}

async function propose(proposal: Proposal, ctx: ToolContext) {
  // Enforce ownership before showing any proposal to the manager.
  if (proposal.batchId)
    required(
      await prisma.batch.findFirst({
        where: { id: proposal.batchId, coopId: ctx.coopId, status: 'IN_STORAGE' },
      }),
    );
  const offerId = (proposal.proposedParams as Record<string, unknown>).offerId;
  if (typeof offerId === 'string') {
    const offer = required(
      await prisma.offer.findFirst({
        where: {
          id: offerId,
          batch: { coopId: ctx.coopId, status: 'IN_STORAGE' },
          buyer: { coopId: ctx.coopId },
        },
        include: { buyer: true, emailDelivery: true },
      }),
    );
    if (proposal.toolName === 'kirim_penawaran') {
      if (offer.status !== 'DRAFT' || offer.emailDelivery)
        throw new ApiError(409, 'Penawaran sudah berubah atau sudah memiliki pengiriman.');
      emailSettings();
      buyerEmail(offer.buyer.channel, offer.buyer.contact);
    }
  }
  const existing = await prisma.approval.findFirst({
    where: { coopId: ctx.coopId, dedupeKey: proposal.dedupeKey, status: 'PENDING' },
  });
  if (existing) return existing;
  try {
    const approval = await prisma.$transaction(async (tx) => {
      const created = await tx.approval.create({
        data: { ...proposal, coopId: ctx.coopId, proposedParams: json(proposal.proposedParams) },
      });
      await writeLog(
        ctx,
        'approval_proposed',
        {
          toolName: proposal.toolName,
          input: proposal.proposedParams,
          output: { approvalId: created.id },
          batchId: proposal.batchId,
        },
        tx,
      );
      return created;
    });
    publish(ctx.coopId, 'approval.created', { id: approval.id });
    return approval;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const duplicate = await prisma.approval.findFirst({
        where: { coopId: ctx.coopId, dedupeKey: proposal.dedupeKey, status: 'PENDING' },
      });
      if (duplicate) return duplicate;
    }
    throw error;
  }
}

export const runToolFromAgent = createAgentExecutor({
  registry: toolRegistry,
  propose,
  log: (ctx, name, args, output) =>
    writeLog(ctx, 'tool_executed', { toolName: name, input: args, output }),
  notifyMedium: (ctx, name) =>
    notify(ctx.coopId, 'Aksi otomatis SegarLaut', `Agen menjalankan ${name}.`),
});

// Called only by the human approval service, inside the execution transaction.
export async function runApprovedTool(
  id: string,
  ctx: ToolContext & { db: Prisma.TransactionClient; userId: string },
) {
  const manager = await ctx.db.user.findFirst({
    where: { id: ctx.userId, coopId: ctx.coopId, role: 'MANAGER', isActive: true },
  });
  if (!manager || ctx.actorType !== 'USER')
    throw new ApiError(403, 'Persetujuan manusia diperlukan.');
  const approval = required(
    await ctx.db.approval.findFirst({
      where: { id, coopId: ctx.coopId, status: 'APPROVED', decidedById: ctx.userId },
    }),
  );
  const tool = required(toolRegistry.get(approval.toolName));
  if (!tool.requiresApproval) throw new ApiError(400, 'Tool ini tidak menggunakan persetujuan.');
  return tool.handler(tool.schema.parse(approval.finalParams ?? approval.proposedParams), {
    ...ctx,
    approvalId: id,
  });
}
