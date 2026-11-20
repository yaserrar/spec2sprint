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
