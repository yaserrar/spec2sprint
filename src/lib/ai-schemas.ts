import { z } from 'zod';

/**
 * What each AI step must return (spec §6). Claude answers in structured
 * output against these schemas; the app validates again and checks what a
 * schema can't (codes that exist, roles of the team, points scale).
 */
export const REQUIREMENT_TYPES = ['FEATURE', 'BUSINESS_RULE', 'SCREEN', 'NON_FUNCTIONAL', 'CONSTRAINT', 'OUT_OF_SCOPE'] as const;
export const requirementTypeSchema = z.enum(REQUIREMENT_TYPES);
export type RequirementType = z.infer<typeof requirementTypeSchema>;

export const REQUIREMENT_TYPE_LABEL: Record<RequirementType, string> = {
  FEATURE: 'Feature',
  BUSINESS_RULE: 'Business rule',
  SCREEN: 'Screen',
  NON_FUNCTIONAL: 'Non-functional',
  CONSTRAINT: 'Constraint',
  OUT_OF_SCOPE: 'Out of scope',
};

export const extractedRequirementSchema = z.object({
  /** The spec's own id (F-10, RG-10.3, SCR-15), or null when it has none. */
  code: z.string().nullable(),
  type: requirementTypeSchema,
  title: z.string(),
  text: z.string(),
  module: z.string(),
  sourcePages: z.array(z.number().int()),
  parentCode: z.string().nullable(),
});
export type ExtractedRequirement = z.infer<typeof extractedRequirementSchema>;

export const extractionSchema = z.object({ requirements: z.array(extractedRequirementSchema) });
export type Extraction = z.infer<typeof extractionSchema>;

export const ITEM_TYPES = ['STORY', 'TASK'] as const;
export const itemTypeSchema = z.enum(ITEM_TYPES);
export type ItemType = z.infer<typeof itemTypeSchema>;

export const PRIORITY_VALUES = ['MUST', 'SHOULD', 'COULD'] as const;
export const prioritySchema = z.enum(PRIORITY_VALUES);
export type Priority = z.infer<typeof prioritySchema>;

/** Story points: Fibonacci, never above 13 (bigger must be split). */
export const POINTS = [1, 2, 3, 5, 8, 13] as const;
export const isPoints = (n: number) => (POINTS as readonly number[]).includes(n);

export const draftItemSchema = z.object({
  type: itemTypeSchema,
  title: z.string(),
  description: z.string(),
  acceptanceCriteria: z.array(z.string()),
  points: z.number().int(),
  pointsRationale: z.string(),
  role: z.string(),
  priority: prioritySchema,
  /** Requirement codes the item covers. */
  covers: z.array(z.string()),
  /** Titles of other items it waits for. */
  dependsOn: z.array(z.string()),
});
export type DraftItem = z.infer<typeof draftItemSchema>;

export const backlogDraftSchema = z.object({
  epic: z.object({ title: z.string(), description: z.string() }),
  /** New work only: may be empty when existing items already do it all. */
  items: z.array(draftItemSchema),
  /** Requirements delivered by items that already exist (by exact title), instead of drafting the same work again. */
  alsoCovers: z.array(z.object({ item: z.string(), covers: z.array(z.string()) })),
});
export type BacklogDraft = z.infer<typeof backlogDraftSchema>;

export const sprintNamesSchema = z.object({
  sprints: z.array(z.object({ index: z.number().int(), name: z.string(), goal: z.string() })),
});
export type SprintNames = z.infer<typeof sprintNamesSchema>;

export const estimateSchema = z.object({ points: z.number().int(), rationale: z.string() });
export type Estimate = z.infer<typeof estimateSchema>;

/** The client-facing words of a sprint report: drafted by Claude, edited by hand. */
export const sprintSummarySchema = z.object({ headline: z.string(), summary: z.string(), highlights: z.array(z.string()) });
export type SprintSummary = z.infer<typeof sprintSummarySchema>;

// ─── Test plan and risks (test-plan spec §6.1) ──────────────────────────────

/** Main path, boundary values, error handling, who must not be able to, a performance / security / accessibility check. */
export const TEST_KINDS = ['MAIN', 'EDGE', 'ERROR', 'PERMISSION', 'NON_FUNCTIONAL'] as const;
export const testKindSchema = z.enum(TEST_KINDS);
export type TestKind = z.infer<typeof testKindSchema>;

export const TEST_KIND_LABEL: Record<TestKind, string> = {
  MAIN: 'Main path',
  EDGE: 'Edge case',
  ERROR: 'Error case',
  PERMISSION: 'Permissions',
  NON_FUNCTIONAL: 'Non-functional',
};

/** Where a case runs (the test pyramid). */
export const TEST_LEVELS = ['UNIT', 'API', 'E2E'] as const;
export const testLevelSchema = z.enum(TEST_LEVELS);
export type TestLevel = z.infer<typeof testLevelSchema>;

export const TEST_LEVEL_LABEL: Record<TestLevel, string> = { UNIT: 'Unit', API: 'API', E2E: 'End to end' };

/** How a case runs. UNIT is always AUTOMATED; MANUAL cases form the cahier de recette. */
export const TEST_MODES = ['AUTOMATED', 'MANUAL'] as const;
export const testModeSchema = z.enum(TEST_MODES);
export type TestMode = z.infer<typeof testModeSchema>;

export const TEST_MODE_LABEL: Record<TestMode, string> = { AUTOMATED: 'Automated', MANUAL: 'Manual' };

export const RISK_CATEGORIES = ['SCOPE', 'SCHEDULE', 'TEAM', 'TECHNICAL', 'INTEGRATION', 'SECURITY', 'REGULATORY', 'PERFORMANCE', 'CLIENT', 'QUALITY', 'OPERATIONS'] as const;
export const riskCategorySchema = z.enum(RISK_CATEGORIES);
export type RiskCategory = z.infer<typeof riskCategorySchema>;

export const RISK_CATEGORY_LABEL: Record<RiskCategory, string> = {
  SCOPE: 'Scope',
  SCHEDULE: 'Schedule',
  TEAM: 'Team',
  TECHNICAL: 'Technical',
  INTEGRATION: 'Integrations',
  SECURITY: 'Security',
  REGULATORY: 'Regulatory & data',
  PERFORMANCE: 'Performance',
  CLIENT: 'Client dependencies',
  QUALITY: 'Quality',
  OPERATIONS: 'Hosting & operations',
};

export const RISK_STRATEGIES = ['AVOID', 'REDUCE', 'TRANSFER', 'ACCEPT'] as const;
export const riskStrategySchema = z.enum(RISK_STRATEGIES);
export type RiskStrategy = z.infer<typeof riskStrategySchema>;

export const RISK_STRATEGY_LABEL: Record<RiskStrategy, string> = { AVOID: 'Avoid', REDUCE: 'Reduce', TRANSFER: 'Transfer', ACCEPT: 'Accept' };

/** Mitigation actions. SPIKE, BUFFER and TASK can become backlog items; DECISION and CONTRACT are for the COPIL and the contract. */
export const ACTION_KINDS = ['SPIKE', 'BUFFER', 'TASK', 'DECISION', 'CONTRACT'] as const;
export const actionKindSchema = z.enum(ACTION_KINDS);
export type ActionKind = z.infer<typeof actionKindSchema>;

export const ACTION_KIND_LABEL: Record<ActionKind, string> = {
  SPIKE: 'Spike',
  BUFFER: 'Schedule buffer',
  TASK: 'Task',
  DECISION: 'Decision needed',
  CONTRACT: 'Contract change',
};

/**
 * One epic's test cases (test-plan spec §6.1), per item ref (`I1`, `I2`…).
 * `criterion` is the 1-based number of the acceptance criterion as the prompt
 * lists it (the job stores `criterion - 1` as `criterionIndex`); null for an
 * item-wide case (permissions, non-functional). Priority, codes and positions
 * are set by code, never by the model.
 */
export const draftTestCaseSchema = z.object({
  criterion: z.number().int().nullable(),
  kind: testKindSchema,
  level: testLevelSchema,
  mode: testModeSchema,
  /** NON_FUNCTIONAL cases only: the requirement codes they check. */
  requirementCodes: z.array(z.string()),
  title: z.string(),
  preconditions: z.string(),
  steps: z.array(z.string()),
  expected: z.string(),
  testData: z.string(),
});
export type DraftTestCase = z.infer<typeof draftTestCaseSchema>;

export const testCaseDraftSchema = z.object({
  items: z.array(z.object({ ref: z.string(), cases: z.array(draftTestCaseSchema) })),
});
export type TestCaseDraft = z.infer<typeof testCaseDraftSchema>;

/**
 * Risks Claude finds in the spec (test-plan spec §6.1). Probability and
 * impact are loose integers, as points are: the job clamps them to 1–4, so a
 * stray 5 doesn't cost the one retry.
 */
export const draftRiskSchema = z.object({
  category: riskCategorySchema,
  title: z.string(),
  cause: z.string(),
  consequence: z.string(),
  probability: z.number().int(),
  impact: z.number().int(),
  strategy: riskStrategySchema,
  /** A team role, `project-lead` or `client`. */
  owner: z.string(),
  /** The early-warning sign. */
  indicator: z.string(),
  contingency: z.string(),
  actions: z.array(z.object({ text: z.string(), kind: actionKindSchema })),
  /** Requirement codes the risk comes from. */
  relatedCodes: z.array(z.string()),
});
export type DraftRisk = z.infer<typeof draftRiskSchema>;

export const riskDraftSchema = z.object({ risks: z.array(draftRiskSchema) });
export type RiskDraft = z.infer<typeof riskDraftSchema>;
