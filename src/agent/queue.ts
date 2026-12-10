import PQueue from 'p-queue';
import type { Content } from '@google/genai';
import { env } from '../env';
import { ApiError } from '../lib/errors';
import { runAgent } from './runAgent';

const queue = new PQueue({ concurrency: 1 });

export function requestAgent(
  coopId: string,
  trigger: string,
  prompt: string,
  history: Content[] = [],
) {
  if (queue.size >= 100)
    return Promise.reject(new ApiError(503, 'Antrean agen penuh. Coba lagi nanti.'));
  return queue.add(() => runAgent(coopId, trigger, prompt, history));
}

export function enqueueAgent(coopId: string, trigger: string, prompt: string) {
  if (!env.AGENT_ENABLED) return;
  void requestAgent(coopId, trigger, prompt).catch((error: unknown) => {
    console.error('Agent job failed:', error instanceof Error ? error.message : error);
  });
}

export async function stopAgents() {
  queue.pause();
  queue.clear();
  await queue.onIdle();
}
