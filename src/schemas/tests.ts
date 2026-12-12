import { z } from 'zod';
import { testKindSchema, testLevelSchema, testModeSchema } from '~/lib/ai-schemas';
import { idSchema } from './common';

/** Test plan: test cases, results and the Definition of Done (test-plan spec §3.1, §3.2, §3.5, §4.1). */

export const TEST_PRIORITIES = ['HIGH', 'MEDIUM', 'LOW'] as const;
export const testPrioritySchema = z.enum(TEST_PRIORITIES);
export type TestPriority = z.infer<typeof testPrioritySchema>;
export const TEST_PRIORITY_LABEL: Record<TestPriority, string> = { HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low' };

/** About the text of the case: reviewed or not. */
export const TEST_STATUSES = ['DRAFT', 'REVIEWED'] as const;
export const testStatusSchema = z.enum(TEST_STATUSES);
export type TestStatus = z.infer<typeof testStatusSchema>;
export const TEST_STATUS_LABEL: Record<TestStatus, string> = { DRAFT: 'Draft', REVIEWED: 'Reviewed' };

/** About the software: the last run of a reviewed case. */
export const TEST_RESULTS = ['NOT_RUN', 'PASSED', 'FAILED', 'BLOCKED'] as const;
export const testResultSchema = z.enum(TEST_RESULTS);
export type TestResult = z.infer<typeof testResultSchema>;
export const TEST_RESULT_LABEL: Record<TestResult, string> = { NOT_RUN: 'Not run', PASSED: 'Passed', FAILED: 'Failed', BLOCKED: 'Blocked' };

export const TEST_SOURCES = ['AI', 'MANUAL'] as const;
export const testSourceSchema = z.enum(TEST_SOURCES);
export type TestSource = z.infer<typeof testSourceSchema>;

/** Which items a "Draft test cases" run covers: without a case, MUST ones without a case, or every one (redrafting AI drafts). */
export const TEST_SCOPES = ['missing', 'must', 'all'] as const;
export const testScopeSchema = z.enum(TEST_SCOPES);
export type TestScope = z.infer<typeof testScopeSchema>;

export const testCaseParams = z.object({ caseId: idSchema });

export const generateTestCasesBody = z.object({
  scope: testScopeSchema.default('missing'),
  /** "Draft cases for this item": only these items. */
  itemIds: z.array(idSchema).min(1).max(500).optional(),
});
export type GenerateTestCasesInput = z.input<typeof generateTestCasesBody>;

const testCaseFields = z.object({
  title: z.string().trim().min(1, 'Say what the case checks').max(200, 'Keep it under 200 characters'),
  kind: testKindSchema,
  level: testLevelSchema,
  mode: testModeSchema,
  priority: testPrioritySchema,
  /** 0-based index of the item's acceptance criterion; null = the whole item (permissions, non-functional). */
  criterionIndex: z.number().int().min(0).max(11).nullable(),
  /** NON_FUNCTIONAL cases: the requirement codes they check. */
  requirementCodes: z.array(z.string().trim().min(1).max(30)).max(20),
  preconditions: z.string().trim().max(1000),
  steps: z.array(z.string().trim().min(1, 'Write the step').max(500)).min(1, 'Add at least one step').max(8, 'Eight steps at most'),
  expected: z.string().trim().min(1, 'Describe what must be observed').max(1000),
  testData: z.string().trim().max(1000),
});

/** UNIT cases are always automated; only non-functional cases cite requirement codes (test-plan spec §3.1). */
function caseRules(value: { level?: string; mode?: string; kind?: string; requirementCodes?: string[] }, ctx: z.RefinementCtx) {
  if (value.level === 'UNIT' && value.mode === 'MANUAL') ctx.addIssue({ code: 'custom', path: ['mode'], message: 'Unit tests are automated' });
  if (value.kind && value.kind !== 'NON_FUNCTIONAL' && value.requirementCodes?.length) {
    ctx.addIssue({ code: 'custom', path: ['requirementCodes'], message: 'Only non-functional cases cite requirements' });
  }
}

export const testCaseBody = testCaseFields.superRefine(caseRules);
export type TestCaseInput = z.input<typeof testCaseBody>;

/** POST test-cases: a case written by hand (source MANUAL). */
export const createTestCaseBody = testCaseFields.extend({ itemId: idSchema }).superRefine(caseRules);
export type CreateTestCaseInput = z.input<typeof createTestCaseBody>;

export const testCasePatch = testCaseFields.partial().extend({
  status: testStatusSchema.optional(),
  /** The case's sheet was opened: counts as read. */
  seen: z.literal(true).optional(),
  needsReview: z.boolean().optional(),
});
export type TestCasePatch = z.input<typeof testCasePatch>;

export const reviewTestCasesBody = z.object({ ids: z.array(idSchema).min(1).max(1000) });

/** A Jira issue key, like SCRUM-88. */
export const defectKeySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9]+-\d+$/, 'A Jira key, like SCRUM-88');

export const recordResultsBody = z.object({
  /** The sprint (0-based) the cases were run in. */
  sprintIndex: z.number().int().min(0).max(399),
  results: z
    .array(
      z.object({
        id: idSchema,
        result: testResultSchema,
        note: z.string().trim().max(500, '500 characters at most').optional(),
        defectKey: defectKeySchema.optional(),
      }),
    )
    .min(1)
    .max(500),
  /** "Mark the rest as passed": recorded with the note "Marked passed in bulk". */
  bulk: z.boolean().default(false),
  /** Only the note and the defect of failed or blocked cases changed: the run keeps its sprint and time. */
  details: z.boolean().default(false),
});
export type RecordResultsInput = z.input<typeof recordResultsBody>;

/** The Definition of Done; null = back to the defaults. New entries get their id from code. */
export const dodBody = z.object({
  criteria: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(40).optional(),
        text: z.string().trim().min(1, 'Write the entry').max(120, '120 characters at most'),
      }),
    )
    .min(2, 'Keep at least two entries')
    .max(15, '15 entries at most')
    .nullable(),
});
export type DodInput = z.input<typeof dodBody>;

export const LANGUAGES = ['fr', 'en'] as const;
export const languageSchema = z.enum(LANGUAGES);
export type Language = z.infer<typeof languageSchema>;

/** `?drafts=1` includes drafts. */
export const draftsFlag = z
  .enum(['0', '1'])
  .default('0')
  .transform((v) => v === '1');

export const testsCsvQuery = z.object({ lang: languageSchema.default('en'), drafts: draftsFlag });
