import { z } from 'zod';
import { idSchema } from './common';

export const reportParams = z.object({ projectId: idSchema, index: z.coerce.number().int().min(0).max(399) });

/** Empty = none; otherwise an http(s) link. */
const optionalUrl = z
  .string()
  .trim()
  .max(500)
  .refine((v) => v === '' || /^https?:\/\/\S+$/i.test(v), 'A link starting with https://');

export const reportBody = z.object({
  language: z.enum(['fr', 'en']),
  demoUrl: optionalUrl,
  stagingUrl: optionalUrl,
  accounts: z
    .array(
      z.object({
        label: z.string().trim().max(80),
        login: z.string().trim().max(200),
        password: z.string().max(200),
        note: z.string().trim().max(200),
      }),
    )
    .max(20),
  links: z.array(z.object({ label: z.string().trim().max(80), url: optionalUrl })).max(20),
  notes: z.string().max(4000),
  knownIssues: z.string().max(4000),
  /** Items ticked done by hand (sprints not in Jira). */
  done: z.record(z.string(), z.boolean()),
  summary: z
    .object({
      headline: z.string().trim().max(200),
      summary: z.string().trim().max(2000),
      highlights: z.array(z.string().trim().max(200)).max(8),
    })
    .nullable(),
  /** The risk page (test-plan spec §3.8): null = automatic, true / false = forced. Left out = unchanged. */
  includeRisks: z.boolean().nullable().optional(),
});
export type ReportInput = z.input<typeof reportBody>;

export const accentBody = z.object({
  accentColor: z
    .string()
    .trim()
    .regex(/^#[0-9a-f]{6}$/i, 'A colour like #3f74f2')
    .nullable(),
});
