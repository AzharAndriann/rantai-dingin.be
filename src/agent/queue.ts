import PQueue from 'p-queue';
import type { Content } from '@google/genai';
import { env } from '../env';
import { ApiError } from '../lib/errors';
import { runAgent } from './runAgent';

const queue = new PQueue({ concurrency: 1 });
const shutdown = new AbortController();
const active = new Set<Promise<unknown>>();

export function requestAgent(
  coopId: string,
  trigger: string,
  prompt: string,
  history: Content[] = [],
) {
  if (shutdown.signal.aborted) return Promise.reject(new ApiError(503, 'Agen sedang dihentikan.'));
  if (queue.size >= 100)
    return Promise.reject(new ApiError(503, 'Antrean agen penuh. Coba lagi nanti.'));
  return queue.add(
    async () => {
      const job = runAgent(coopId, trigger, prompt, history, { signal: shutdown.signal });
      active.add(job);
      try {
        return await job;
      } finally {
        active.delete(job);
      }
    },
    { signal: shutdown.signal },
  );
}

export function enqueueAgent(coopId: string, trigger: string, prompt: string) {
  if (!env.AGENT_ENABLED) return;
  void requestAgent(coopId, trigger, prompt).catch((error: unknown) => {
    console.error('Agent job failed:', error instanceof Error ? error.message : error);
  });
}

export async function stopAgents() {
  shutdown.abort();
  queue.pause();
  await queue.onIdle();
  await Promise.allSettled([...active]);
}
