import type { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { json } from '../lib/json';
import type { ToolContext } from '../agent/tools/types';

export async function writeLog(
  ctx: ToolContext,
  action: string,
  details: {
    toolName?: string;
    input?: unknown;
    output?: unknown;
    reason?: string;
    batchId?: string;
    roomId?: string;
  } = {},
  db: Prisma.TransactionClient = ctx.db ?? prisma,
) {
  return db.activityLog.create({
    data: {
      coopId: ctx.coopId,
      actorType: ctx.actorType,
      actorId: ctx.userId,
      action,
      ...details,
      input: details.input === undefined ? undefined : json(details.input),
      output: details.output === undefined ? undefined : json(details.output),
    },
  });
}
