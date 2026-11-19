import { z } from 'zod';
import { idSchema, roleSchema } from './common';

export const projectParams = z.object({ projectId: idSchema });

export const projectBody = z.object({
  name: z.string().trim().min(1, 'Give the project a name').max(80, 'Keep it under 80 characters'),
  clientName: z.string().trim().max(80, 'Keep it under 80 characters'),
  /** What the product is and who uses it: given to Claude with every step. */
  context: z.string().trim().max(4000, 'Keep it under 4000 characters'),
  roles: z
    .array(roleSchema)
    .min(1, 'Add at least one role')
    .max(10, 'Ten roles at most')
    .refine((r) => new Set(r).size === r.length, 'Each role once'),
  /** Day rate for the cost of spec changes. Empty = not shown. */
  dayRate: z.number().positive('Must be more than 0').max(100000).nullable(),
  currency: z.string().trim().length(3, 'A 3-letter currency code, like EUR').toUpperCase(),
});
export type ProjectInput = z.input<typeof projectBody>;

export const settingsBody = z.object({
  /** Empty string clears the saved key; undefined leaves it. */
  anthropicApiKey: z.string().trim().max(300).optional(),
  model: z.string().trim().max(100).nullable().optional(),
});
export type SettingsInput = z.input<typeof settingsBody>;
