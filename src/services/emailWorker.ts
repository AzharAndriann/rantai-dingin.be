import { randomUUID } from 'node:crypto';
import type { EmailDelivery, EmailDeliveryStatus } from '@prisma/client';
import type { FastifyBaseLogger } from 'fastify';
import { prisma } from '../db';
import { env } from '../env';
import { publish } from '../lib/sse';
import { EmailProviderError, emailSettings, sendResendEmail } from './email';
import { writeLog } from './activityLog';

const MAX_ATTEMPTS = 5;
// Resend retains idempotency keys for 24 hours. Leave a full hour of margin;
// an uncertain request must never be replayed after that provider window.
const RETRY_WINDOW_MS = 23 * 60 * 60 * 1000;
const shutdown = new AbortController();
let timer: ReturnType<typeof setTimeout> | undefined;
let active: Promise<void> | undefined;

function changed(job: EmailDelivery, status: EmailDeliveryStatus) {
  publish(job.coopId, 'offer.email_updated', { offerId: job.offerId, deliveryId: job.id, status });
}

async function finish(
  job: EmailDelivery,
  status: Exclude<EmailDeliveryStatus, 'SENDING' | 'ACCEPTED'>,
  error: string,
  uncertain = job.uncertain,
  delayMs = 0,
) {
  const count = await prisma.$transaction(async (tx) => {
    const result = await tx.emailDelivery.updateMany({
      where: { id: job.id, status: 'SENDING', workerId: job.workerId },
      data: {
        status,
        error,
        uncertain,
        leaseUntil: null,
        workerId: null,
        nextAttemptAt: new Date(Date.now() + delayMs),
      },
    });
    if (result.count)
      await writeLog(
        { coopId: job.coopId, actorType: 'SYSTEM' },
        `offer_email_${status.toLowerCase()}`,
        {
          output: { offerId: job.offerId, deliveryId: job.id, status, error },
        },
        tx,
      );
    return result.count;
  });
  if (count) changed(job, status);
}

async function processNext() {
  const job = await prisma.$transaction(async (tx) => {
    const [candidate] = await tx.$queryRaw<{ id: string; now: Date }[]>`
      SELECT id, CURRENT_TIMESTAMP AS now FROM "EmailDelivery"
      WHERE (status = 'QUEUED' AND "nextAttemptAt" <= CURRENT_TIMESTAMP)
         OR (status = 'SENDING' AND "leaseUntil" <= CURRENT_TIMESTAMP)
      ORDER BY "nextAttemptAt", id LIMIT 1 FOR UPDATE SKIP LOCKED`;
    if (!candidate || shutdown.signal.aborted) return null;
    const current = await tx.emailDelivery.findUniqueOrThrow({ where: { id: candidate.id } });
    return tx.emailDelivery.update({
      where: { id: current.id },
      data: {
        status: 'SENDING',
        workerId: randomUUID(),
        attempts: { increment: 1 },
        leaseUntil: new Date(candidate.now.getTime() + 90000),
        uncertain: current.uncertain || current.status === 'SENDING',
      },
    });
  });
  if (!job) return;
  if (
    job.attempts > MAX_ATTEMPTS ||
    (job.firstAttemptAt && Date.now() - job.firstAttemptAt.getTime() >= RETRY_WINDOW_MS)
  ) {
    await finish(
      job,
      job.uncertain ? 'REVIEW_REQUIRED' : 'FAILED',
      'Batas percobaan atau jendela pengiriman habis. Periksa log Resend sebelum membuat penawaran baru.',
    );
    return;
  }
  // Do not send a stale offer, even when an earlier request was uncertain:
  // replaying it could become a new send if the provider never accepted it.
  const offer = await prisma.offer.findFirst({
    where: { id: job.offerId, batch: { coopId: job.coopId }, buyer: { coopId: job.coopId } },
    include: { batch: true, emailDelivery: { select: { approval: { select: { status: true } } } } },
  });
  if (!offer || offer.emailDelivery?.approval.status !== 'EXECUTED') {
    await finish(
      job,
      job.uncertain ? 'REVIEW_REQUIRED' : 'CANCELLED',
      'Persetujuan pengiriman tidak lagi tersedia.',
    );
    return;
  }
  if (offer.status !== 'DRAFT' || offer.batch.status !== 'IN_STORAGE') {
    await finish(
      job,
      job.uncertain ? 'REVIEW_REQUIRED' : 'CANCELLED',
      'Penawaran atau stok sudah berubah; periksa riwayat pengiriman.',
    );
    return;
  }
  if (shutdown.signal.aborted) {
    await finish(job, 'QUEUED', 'Pengiriman menunggu server aktif kembali.', job.uncertain, 2000);
    return;
  }
  const marked = await prisma.emailDelivery.updateMany({
    where: {
      id: job.id,
      status: 'SENDING',
      workerId: job.workerId,
      leaseUntil: { gt: new Date() },
    },
    data: { firstAttemptAt: job.firstAttemptAt ?? new Date(), uncertain: true },
  });
  if (!marked.count) return;
  changed(job, 'SENDING');
  let providerMessageId: string;
  try {
    providerMessageId = await sendResendEmail(
      job,
      `offer-email/${job.id}`,
      AbortSignal.any([shutdown.signal, AbortSignal.timeout(15000)]),
    );
  } catch (error) {
    const failure =
      error instanceof EmailProviderError
        ? error
        : new EmailProviderError(false, false, 'Konfigurasi pengiriman email tidak tersedia.');
    const uncertain = job.uncertain || failure.uncertain;
    const retry = failure.retryable && job.attempts < MAX_ATTEMPTS;
    await finish(
      job,
      retry ? 'QUEUED' : uncertain ? 'REVIEW_REQUIRED' : 'FAILED',
      failure.message,
      uncertain,
      Math.max(failure.retryAfterMs, Math.min(300000, 5000 * 2 ** (job.attempts - 1))),
    );
    return;
  }
  // Persist the provider acknowledgement and offer status atomically. If this
  // transaction fails/crashes, the lease expires and the SAME key is replayed.
  const saved = await prisma.$transaction(async (tx) => {
    const result = await tx.emailDelivery.updateMany({
      where: { id: job.id, status: 'SENDING', workerId: job.workerId },
      data: {
        status: 'ACCEPTED',
        providerMessageId,
        acceptedAt: new Date(),
        error: null,
        uncertain: false,
        leaseUntil: null,
        workerId: null,
      },
    });
    if (!result.count) return false;
    await tx.offer.updateMany({
      where: { id: job.offerId, status: 'DRAFT' },
      data: { status: 'SENT' },
    });
    await tx.offer.updateMany({
      where: { id: job.offerId, sentAt: null },
      data: { sentAt: new Date() },
    });
    await writeLog(
      { coopId: job.coopId, actorType: 'SYSTEM' },
      'offer_email_accepted',
      {
        output: { offerId: job.offerId, deliveryId: job.id, providerMessageId },
      },
      tx,
    );
    return true;
  });
  if (saved) changed(job, 'ACCEPTED');
}

export function startEmailWorker(logger: FastifyBaseLogger) {
  if (timer || active || shutdown.signal.aborted) return;
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM || !env.EMAIL_REPLY_TO) return;
  emailSettings();
  const tick = () => {
    active = processNext()
      .catch((error: unknown) => logger.error(error, 'Email worker failed'))
      .finally(() => {
        active = undefined;
        if (!shutdown.signal.aborted) timer = setTimeout(tick, 2000);
      });
  };
  tick();
}

export async function stopEmailWorker() {
  shutdown.abort();
  clearTimeout(timer);
  timer = undefined;
  await active;
}
