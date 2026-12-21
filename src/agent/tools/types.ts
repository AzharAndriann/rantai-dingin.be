import { z } from 'zod';
import type { ActorType, Prisma } from '@prisma/client';

export interface ToolContext {
  coopId: string;
  actorType: ActorType;
  userId?: string;
  db?: Prisma.TransactionClient;
  signal?: AbortSignal;
  approvalId?: string;
}

export interface ToolDef {
  name: string;
  description: string;
  risk: 'LOW' | 'MEDIUM' | 'HIGH';
  requiresApproval: boolean;
  schema: z.ZodType;
  handler: (args: unknown, ctx: ToolContext) => Promise<unknown>;
  describeAction?: (args: unknown) => string;
  batchIdOf?: (args: unknown) => string | undefined;
}

export function defineTool<S extends z.ZodType>(
  definition: Omit<ToolDef, 'schema' | 'handler' | 'describeAction' | 'batchIdOf'> & {
    schema: S;
    handler: (args: z.output<S>, ctx: ToolContext) => Promise<unknown>;
    describeAction?: (args: z.output<S>) => string;
    batchIdOf?: (args: z.output<S>) => string | undefined;
  },
): ToolDef {
  if (definition.risk === 'HIGH' && !definition.requiresApproval)
    throw new Error('HIGH tools must require approval.');
  return {
    ...definition,
    handler: (args, ctx) => definition.handler(definition.schema.parse(args), ctx),
    describeAction: definition.describeAction
      ? (args) => definition.describeAction!(definition.schema.parse(args))
      : undefined,
    batchIdOf: definition.batchIdOf
      ? (args) => definition.batchIdOf!(definition.schema.parse(args))
      : undefined,
  };
}

export const proposalMeta = z.object({
  alasan: z.string().min(5).max(2000),
  dampak_rupiah: z.number().int().min(-2147483647).max(2147483647),
  alternatif: z.array(z.string().max(500)).max(10).default([]),
});
