import { z } from 'zod';
import { requirementTypeSchema } from '~/lib/ai-schemas';
import { idSchema } from './common';

export const specParams = z.object({ specId: idSchema });
export const requirementParams = z.object({ requirementId: idSchema });

const pagesSchema = z.array(z.number().int().min(1).max(2000)).max(50);

export const requirementBody = z.object({
  code: z
    .string()
    .trim()
    .min(1, 'Give it a code, like F-12')
    .max(30)
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'Letters, numbers, dots and dashes'),
  type: requirementTypeSchema,
  title: z.string().trim().min(1, 'Give it a title').max(200),
  text: z.string().trim().min(1, 'Describe the requirement').max(4000),
  module: z.string().trim().min(1, 'Name the module').max(120),
  sourcePages: pagesSchema,
});
export type RequirementInput = z.input<typeof requirementBody>;

export const requirementPatch = requirementBody.partial().extend({
  status: z.enum(['NEW', 'REVIEWED', 'OUT_OF_SCOPE']).optional(),
  outOfScopeReason: z.string().trim().max(500).nullable().optional(),
});
export type RequirementPatch = z.input<typeof requirementPatch>;

export const mergeRequirementsBody = z.object({ ids: z.array(idSchema).min(2, 'Pick at least two').max(20) });

export const splitRequirementBody = z.object({
  parts: z.array(z.object({ title: z.string().trim().min(1).max(200), text: z.string().trim().min(1).max(4000) })).min(2).max(10),
});
export type SplitRequirementInput = z.infer<typeof splitRequirementBody>;
