import type { AgentJob, Prisma } from '@prisma/client';
import type { Content } from '@google/genai';
import type { FastifyBaseLogger } from 'fastify';
import { randomUUID } from 'node:crypto';
import { prisma } from '../db';
import { env } from '../env';
import { ApiError } from '../lib/errors';
import { json } from '../lib/json';
import { publish } from '../lib/sse';
import { runAgent } from './runAgent';

const shutdown = new AbortController();
let timer: ReturnType<typeof setTimeout> | undefined;
let active: Promise<void> | undefined;
const workerId = randomUUID();
const interrupted =
  'Pekerjaan terputus. Sebagian aksi mungkin sudah tercatat; tinjau sebelum mengirim pekerjaan baru.';

export async function requestAgent(
  coopId: string,
  trigger: string,
  prompt: string,
  history: Content[] = [],
  options: { requesterId?: string; idempotencyKey?: string } = {},
) {
  if (shutdown.signal.aborted) throw new ApiError(503, 'Agen sedang dihentikan.');
  if (!env.AGENT_ENABLED) throw new ApiError(503, 'Agen belum aktif.');
  if (!prompt.trim() || prompt.length > 20000) throw new ApiError(400, 'Pesan agen tidak valid.');
  return prisma.$transaction(async (tx) => {
    // Admission and worker coordination use different advisory-lock keys.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(17350, 2)::text`;
    let jobHistory = history;
    if (options.requesterId) {
      const user = await tx.user.findFirst({
        where: { id: options.requesterId, coopId, role: 'MANAGER', isActive: true },
      });
      if (!user) throw new ApiError(403, 'Hanya pengelola aktif.');
      if (options.idempotencyKey) {
        const existing = await tx.agentJob.findFirst({
          where: {
            coopId,
            requesterId: options.requesterId,
            idempotencyKey: options.idempotencyKey,
          },
        });
        if (existing) {
          if (existing.chatArchived)
            throw new ApiError(
              409,
              'Percakapan sudah dihapus. Kirim pesan baru dengan Idempotency-Key baru.',
            );
          if (existing.prompt !== prompt || existing.trigger !== trigger)
            throw new ApiError(409, 'Idempotency-Key sudah digunakan untuk pesan berbeda.');
          return existing;
        }
      }
      // Load history under the same admission lock used by DELETE /api/chat.
      // A send racing with deletion must not keep the previous conversation.
      const messages = await tx.chatMessage.findMany({
        where: { userId: options.requesterId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 20,
      });
      jobHistory = messages.reverse().map((message) => ({
        role: message.role,
        parts: [{ text: message.content }],
      }));
    }
    if ((await tx.agentJob.count({ where: { status: 'QUEUED' } })) >= env.AGENT_QUEUE_LIMIT)
      throw new ApiError(503, 'Antrean agen penuh. Coba lagi nanti.');
    const job = await tx.agentJob.create({
      data: {
        coopId,
        trigger,
        prompt,
        history: json(jobHistory.slice(-20)),
        kind: options.requesterId ? 'CHAT' : 'SYSTEM',
        requesterId: options.requesterId,
        idempotencyKey: options.idempotencyKey,
      },
    });
    if (options.requesterId)
      await tx.chatMessage.create({
        data: { userId: options.requesterId, role: 'user', content: prompt },
      });
    return job;
  });
}

export async function enqueueAgent(coopId: string, trigger: string, prompt: string) {
  if (!env.AGENT_ENABLED) return;
  try {
    await requestAgent(coopId, trigger, prompt);
  } catch (error) {
    // The triggering business transaction is already committed.
    console.error(
      'Agent enqueue failed:',
      error instanceof ApiError ? error.message : 'Database tidak tersedia.',
    );
  }
}

type Result = { runId: string; status: string; summary: string };
async function completeJob(tx: Prisma.TransactionClient, job: AgentJob, result: Result) {
  const claimed = await tx.agentJob.updateMany({
    where: { id: job.id, status: 'RUNNING', workerId: job.workerId },
    data: { status: 'COMPLETED', result: json(result), error: null, finishedAt: new Date() },
  });
  if (claimed.count && job.kind === 'CHAT' && job.requesterId) {
    await tx.chatMessage.upsert({
      where: { jobId: job.id },
      create: { jobId: job.id, userId: job.requesterId, role: 'model', content: result.summary },
      update: {},
    });
  }
}

function announce(job: AgentJob) {
  publish(job.coopId, 'agent.job_updated', { id: job.id }, job.requesterId ?? undefined);
}

async function recoverJob(job: AgentJob) {
  const run = await prisma.agentRun.findUnique({ where: { jobId: job.id } });
  await prisma.$transaction(async (tx) => {
    if (run && ['completed', 'step_limit'].includes(run.status) && run.summary !== null) {
      await completeJob(tx, job, { runId: run.id, status: run.status, summary: run.summary });
    } else {
      await tx.agentJob.updateMany({
        where: { id: job.id, status: 'RUNNING', workerId: job.workerId },
        data: { status: 'FAILED', error: run?.error ?? interrupted, finishedAt: new Date() },
      });
      await tx.agentRun.updateMany({
        where: { jobId: job.id, status: 'running' },
        data: { status: 'failed', error: interrupted, finishedAt: new Date() },
      });
    }
  });
  announce(job);
}

async function work() {
  // Hold a PostgreSQL transaction lock throughout the run. Other app instances
  // can take over only after this coordination transaction has ended. Business
  // writes use separate short transactions so a long model request holds no rows.
  await prisma.$transaction(
    async (coordination) => {
      const [lock] = await coordination.$queryRaw<{ locked: boolean }[]>`
      SELECT pg_try_advisory_xact_lock(17350, 1) AS locked`;
      if (!lock?.locked) return;
      const orphans = await prisma.agentJob.findMany({ where: { status: 'RUNNING' } });
      for (const orphan of orphans) await recoverJob(orphan);
      if (shutdown.signal.aborted || !env.AGENT_ENABLED) return;
      const job = await prisma.$transaction(async (tx) => {
        const [next] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "AgentJob" WHERE status = 'QUEUED'
        ORDER BY "createdAt", id LIMIT 1 FOR UPDATE SKIP LOCKED`;
        if (!next) return null;
        return tx.agentJob.update({
          where: { id: next.id },
          data: { status: 'RUNNING', workerId, startedAt: new Date() },
        });
      });
      if (!job) return;
      announce(job);
      const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(env.AI_RUN_TIMEOUT_MS)]);
      const ensureActive = async () => {
        signal.throwIfAborted();
        // A failed/expired coordination transaction must stop all later tool calls.
        await coordination.$queryRaw`SELECT 1`;
        const owned = await prisma.agentJob.count({
          where: { id: job.id, workerId, status: 'RUNNING' },
        });
        if (!owned) throw new ApiError(409, 'Pekerjaan tidak lagi dimiliki worker ini.');
        if (job.kind === 'CHAT') {
          const user =
            job.requesterId &&
            (await prisma.user.findFirst({
              where: { id: job.requesterId, coopId: job.coopId, isActive: true, role: 'MANAGER' },
              select: { id: true },
            }));
          if (!user) throw new ApiError(403, 'Pengelola pemohon tidak lagi aktif.');
        }
      };
      try {
        await ensureActive();
        const result = await runAgent(
          job.coopId,
          job.trigger,
          job.prompt,
          job.history as unknown as Content[],
          {
            signal,
            ensureActive,
            jobId: job.id,
            recipientUserId: job.requesterId ?? undefined,
          },
        );
        await prisma.$transaction((tx) => completeJob(tx, job, result));
      } catch {
        // Finalize a saved result or fail without replaying possibly committed tools.
        // The exclusive worker lock is still held here.
        await recoverJob(job);
      }
      announce(job);
    },
    { timeout: env.AI_RUN_TIMEOUT_MS + 60000, maxWait: 5000 },
  );
}

export function startAgents(logger: FastifyBaseLogger) {
  if (timer || active || shutdown.signal.aborted) return;
  const tick = () => {
    active = work()
      .catch((error: unknown) => logger.error(error, 'Agent worker failed'))
      .finally(() => {
        active = undefined;
        if (!shutdown.signal.aborted) timer = setTimeout(tick, env.AGENT_POLL_MS);
      });
  };
  tick();
}

export async function stopAgents() {
  shutdown.abort();
  clearTimeout(timer);
  timer = undefined;
  await active;
}

export async function waitForAgentJob(id: string, waitMs: number) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const job = await prisma.agentJob.findUniqueOrThrow({ where: { id } });
    if (
      !['QUEUED', 'RUNNING'].includes(job.status) ||
      Date.now() >= deadline ||
      shutdown.signal.aborted
    )
      return job;
    await new Promise((resolve) => setTimeout(resolve, Math.min(250, deadline - Date.now())));
  }
}
