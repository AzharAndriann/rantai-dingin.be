import { GoogleGenAI, type Content, type Part } from '@google/genai';
import { prisma } from '../db';
import { env } from '../env';
import { json } from '../lib/json';
import { publish } from '../lib/sse';
import { runToolFromAgent } from './executor';
import { toolDeclarations } from './tools';
import { SYSTEM_PROMPT } from './systemPrompt';

export async function runAgent(
  coopId: string,
  trigger: string,
  prompt: string,
  history: Content[] = [],
) {
  const run = await prisma.agentRun.create({ data: { coopId, trigger } });
  const steps: unknown[] = [];
  let summary = 'Berhenti: batas langkah tercapai.';
  let status = 'step_limit';
  try {
    if (!env.AGENT_ENABLED || !env.GEMINI_API_KEY)
      throw new Error('Agen belum diaktifkan. Isi GEMINI_API_KEY dan AGENT_ENABLED=true.');
    const ai = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY, httpOptions: { timeout: 60000 } });
    const [rooms, batches, species] = await Promise.all([
      prisma.room.findMany({ where: { coopId } }),
      prisma.batch.findMany({
        where: { coopId, status: 'IN_STORAGE' },
        take: 100,
        include: { species: true },
      }),
      prisma.fishSpecies.findMany(),
    ]);
    const contents: Content[] = [
      ...history,
      {
        role: 'user',
        parts: [
          {
            text: `Konteks data koperasi: ${JSON.stringify({ rooms, batches, species })}\nPermintaan: ${prompt}`,
          },
        ],
      },
    ];
    for (let i = 0; i < env.MAX_AGENT_STEPS; i++) {
      const response = await ai.models.generateContent({
        model: env.GEMINI_MODEL,
        contents,
        config: {
          systemInstruction: SYSTEM_PROMPT,
          tools: [{ functionDeclarations: toolDeclarations() }],
        },
      });
      const modelContent = response.candidates?.[0]?.content;
      // Preserve the entire model response, including thought signatures.
      if (modelContent) contents.push(modelContent);
      const calls = response.functionCalls ?? [];
      if (!calls.length) {
        summary = response.text ?? 'Tidak ada jawaban dari model.';
        status = 'completed';
        break;
      }
      const parts: Part[] = [];
      // Bound both rounds and individual calls, including parallel model calls.
      for (const call of calls) {
        if (steps.length >= env.MAX_AGENT_STEPS) break;
        const name = call.name ?? '';
        let output: unknown;
        try {
          output = await runToolFromAgent(name, call.args ?? {}, { coopId, actorType: 'AGENT' });
        } catch (error) {
          output = { error: error instanceof Error ? error.message : 'Tool gagal.' };
        }
        steps.push({ name, args: call.args, output });
        parts.push({
          functionResponse: {
            id: call.id,
            name,
            response: json(output) as Record<string, unknown>,
          },
        });
      }
      if (steps.length >= env.MAX_AGENT_STEPS) break;
      contents.push({ role: 'user', parts });
    }
    await prisma.agentRun.update({
      where: { id: run.id },
      data: { status, summary, steps: json(steps), finishedAt: new Date() },
    });
    publish(coopId, 'agent.finished', { id: run.id, status, summary });
    return { runId: run.id, status, summary };
  } catch (error) {
    await prisma.agentRun.update({
      where: { id: run.id },
      data: {
        status: 'failed',
        error: error instanceof Error ? error.message : String(error),
        steps: json(steps),
        finishedAt: new Date(),
      },
    });
    publish(coopId, 'agent.failed', { id: run.id });
    throw error;
  }
}
