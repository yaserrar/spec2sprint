import { z } from 'zod';
import { itemTypeSchema, POINTS, prioritySchema } from '~/lib/ai-schemas';
import { idSchema, roleSchema } from './common';

export const epicParams = z.object({ epicId: idSchema });
export const itemParams = z.object({ itemId: idSchema });

export const pointsSchema = z
  .number()
  .int()
  .refine((n) => (POINTS as readonly number[]).includes(n), `Points: ${POINTS.join(', ')}`);

export const epicBody = z.object({
  title: z.string().trim().min(1, 'Give the epic a title').max(200),
  description: z.string().trim().max(4000),
});

export const itemBody = z.object({
  epicId: idSchema,
  type: itemTypeSchema,
  title: z.string().trim().min(1, 'Give the item a title').max(200),
  description: z.string().trim().max(8000),
  acceptanceCriteria: z.array(z.string().trim().min(1).max(500)).max(12),
  points: pointsSchema,
  pointsRationale: z.string().trim().max(500).nullable(),
  role: roleSchema,
  priority: prioritySchema,
  requirementIds: z.array(idSchema).max(100),
  dependsOn: z.array(idSchema).max(50),
});
export type ItemInput = z.input<typeof itemBody>;

export const itemPatch = itemBody.partial().extend({ status: z.enum(['ACTIVE', 'DESCOPED']).optional(), needsReview: z.boolean().optional() });
export type ItemPatch = z.input<typeof itemPatch>;

export const moveItemBody = z.object({ epicId: idSchema, position: z.number().finite() });
export const mergeItemsBody = z.object({ ids: z.array(idSchema).min(2).max(10) });
export const splitItemBody = z.object({
  parts: z.array(z.object({ title: z.string().trim().min(1).max(200), points: pointsSchema })).min(2).max(6),
});
export const pinItemBody = z.object({ sprint: z.number().int().min(0).max(399).nullable() });

/** Regenerating deletes reviewed work: without confirmLoss the API answers 409 CONFIRMATION_REQUIRED with the counts (test-plan spec §3.1). */
export const generateBacklogBody = z.object({ confirmLoss: z.boolean().default(false) });
export type GenerateBacklogInput = z.input<typeof generateBacklogBody>;

/**
 * `details` of that 409 (test-plan spec §3.1): what a regenerate would delete.
 * Draft AI cases aren't counted: they can be drafted again. The counts
 * overlap (a manual case can be reviewed and have a result).
 */
export const regenerateLossSchema = z.object({
  reviewedCases: z.number().int().min(0),
  manualCases: z.number().int().min(0),
  casesWithResult: z.number().int().min(0),
  linkedActions: z.number().int().min(0),
});
export type RegenerateLoss = z.infer<typeof regenerateLossSchema>;
