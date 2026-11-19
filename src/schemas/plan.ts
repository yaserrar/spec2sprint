import { z } from 'zod';
import { isoDateSchema, roleSchema } from './common';

export const teamBody = z
  .object({
    roles: z
      .array(
        z.object({
          role: roleSchema,
          people: z.number().int().min(0, 'Can’t be negative').max(100),
          velocity: z.number().int().min(1, 'At least 1 point').max(200),
          /** Other roles whose items it picks up when they're full. */
          alsoDoes: z.array(roleSchema).max(15).default([]),
        }),
      )
      .min(1, 'Add at least one role')
      .max(15),
    sprintWeeks: z.union([z.literal(1), z.literal(2)]),
    startDate: isoDateSchema,
    focusFactor: z.number().min(0.3, 'At least 30%').max(1, 'At most 100%'),
    deadline: isoDateSchema.nullable(),
    nonWorkingDays: z.array(isoDateSchema).max(200),
  })
  .refine((v) => new Set(v.roles.map((r) => r.role)).size === v.roles.length, { path: ['roles'], message: 'Each role once' })
  .refine((v) => !v.deadline || v.deadline > v.startDate, { path: ['deadline'], message: 'After the start date' });
export type TeamInput = z.input<typeof teamBody>;

export const sprintNameBody = z.object({
  name: z.string().trim().min(1, 'Name the sprint').max(80),
  goal: z.string().trim().max(400),
});
export const sprintParams = z.object({ projectId: z.string().min(1), index: z.coerce.number().int().min(0).max(399) });
