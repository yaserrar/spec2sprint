import { z } from 'zod';
import { actionKindSchema, riskCategorySchema, riskStrategySchema } from '~/lib/ai-schemas';
import { pointsSchema } from './backlog';
import { idSchema, isoDateSchema, roleSchema } from './common';
import { draftsFlag, languageSchema } from './tests';

/** Risk map: the register, its actions, signals and documents (test-plan spec §3.6–3.8, §4.1). */

export const RISK_STATUSES = ['DRAFT', 'OPEN', 'MITIGATING', 'OCCURRED', 'CLOSED'] as const;
export const riskStatusSchema = z.enum(RISK_STATUSES);
export type RiskStatus = z.infer<typeof riskStatusSchema>;
export const RISK_STATUS_LABEL: Record<RiskStatus, string> = { DRAFT: 'Draft', OPEN: 'Open', MITIGATING: 'Being mitigated', OCCURRED: 'Occurred', CLOSED: 'Closed' };

export const RISK_SOURCES = ['COMPUTED', 'AI', 'MANUAL'] as const;
export const riskSourceSchema = z.enum(RISK_SOURCES);
export type RiskSource = z.infer<typeof riskSourceSchema>;
export const RISK_SOURCE_LABEL: Record<RiskSource, string> = { COMPUTED: 'Computed', AI: 'Claude', MANUAL: 'Manual' };

/** From the 4 × 4 level grid (test-plan spec §3.6); computed, never stored. */
export const RISK_LEVELS = ['LOW', 'MODERATE', 'HIGH', 'CRITICAL'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];
export const RISK_LEVEL_LABEL: Record<RiskLevel, string> = { LOW: 'Low', MODERATE: 'Moderate', HIGH: 'High', CRITICAL: 'Critical' };

export const SNAPSHOT_KINDS = ['KICKOFF', 'SPRINT', 'COPIL'] as const;
export const snapshotKindSchema = z.enum(SNAPSHOT_KINDS);
export type SnapshotKind = z.infer<typeof snapshotKindSchema>;

/** The client document: the kickoff baseline, or a steering committee with what moved since the last one. */
export const RISK_DOC_MODES = ['kickoff', 'copil'] as const;
export const riskDocModeSchema = z.enum(RISK_DOC_MODES);
export type RiskDocMode = z.infer<typeof riskDocModeSchema>;

/** Probability or impact, 1 to 4. */
export const riskScoreSchema = z.number().int().min(1, 'From 1 to 4').max(4, 'From 1 to 4');
export type RiskScore = 1 | 2 | 3 | 4;

export const riskParams = z.object({ riskId: idSchema });
export const riskActionParams = z.object({ actionId: idSchema });
export const riskSnapshotParams = z.object({ snapshotId: idSchema });

export const generateRisksBody = z.object({ language: languageSchema.default('fr') });
export type GenerateRisksInput = z.input<typeof generateRisksBody>;

const riskFields = z.object({
  category: riskCategorySchema,
  title: z.string().trim().min(1, 'Give the risk a title').max(200, 'Keep it under 200 characters'),
  cause: z.string().trim().max(1000),
  consequence: z.string().trim().max(1000),
  probability: riskScoreSchema,
  impact: riskScoreSchema,
  residualProbability: riskScoreSchema.nullable(),
  residualImpact: riskScoreSchema.nullable(),
  strategy: riskStrategySchema,
  contingency: z.string().trim().max(1000),
  /** A team role, `project-lead` or `client`. */
  owner: roleSchema,
  /** Optional free text: "Karim B.". */
  ownerName: z.string().trim().max(80),
  /** The early-warning sign. */
  indicator: z.string().trim().max(500),
  clientVisible: z.boolean(),
  relatedCodes: z.array(z.string().trim().min(1).max(30)).max(30),
  relatedItemIds: z.array(idSchema).max(50),
});

/** The residual position is both scores or neither. */
function residualRule(value: { residualProbability?: number | null; residualImpact?: number | null }, ctx: z.RefinementCtx) {
  if (value.residualProbability === undefined && value.residualImpact === undefined) return;
  const noProbability = (value.residualProbability ?? null) === null;
  const noImpact = (value.residualImpact ?? null) === null;
  if (noProbability !== noImpact) {
    ctx.addIssue({ code: 'custom', path: ['residualImpact'], message: 'Set both residual scores, or neither' });
  }
}

export const riskBody = riskFields.superRefine(residualRule);
export type RiskInput = z.input<typeof riskBody>;

/** GET …/risks: the language of the computed signals' text (test-plan spec §13, open question 1). */
export const riskMapQuery = z.object({ lang: languageSchema.default('fr') });

/**
 * POST …/risks: a risk written by hand, one computed signal added to the register, or every NEW one.
 * `language`: the computed text's language (French by default, test-plan spec §13, open question 1).
 */
export const addSignalBody = z.object({ signalKey: z.string().trim().min(1).max(80), language: languageSchema.default('fr') });
export const addAllSignalsBody = z.object({ signalKeys: z.literal('all-new'), language: languageSchema.default('fr') });
export const createRiskBody = z.union([addSignalBody, addAllSignalsBody, riskBody]);
export type AddSignalsInput = z.input<typeof addSignalBody> | z.input<typeof addAllSignalsBody>;

export const riskPatch = riskFields
  .partial()
  .extend({
    status: riskStatusSchema.optional(),
    /** Stamps "Dernière revue" with today. */
    reviewedToday: z.literal(true).optional(),
    needsReview: z.boolean().optional(),
  })
  .superRefine(residualRule);
export type RiskPatch = z.input<typeof riskPatch>;

/** DRAFT → OPEN, and "last reviewed" = now for all. */
export const reviewRisksBody = z.object({ ids: z.array(idSchema).min(1).max(500) });

export const dismissSignalBody = z.object({ signalKey: z.string().trim().min(1).max(80), dismissed: z.boolean() });
export type DismissSignalInput = z.input<typeof dismissSignalBody>;

const riskActionFields = z.object({
  text: z.string().trim().min(1, 'Describe the action').max(500, 'Keep it under 500 characters'),
  kind: actionKindSchema,
  dueDate: isoDateSchema.nullable(),
  done: z.boolean(),
});

export const riskActionBody = riskActionFields.extend({ done: z.boolean().default(false) });
export type RiskActionInput = z.input<typeof riskActionBody>;

export const riskActionPatch = riskActionFields.partial();
export type RiskActionPatch = z.input<typeof riskActionPatch>;

/** "Add to backlog" on a SPIKE, BUFFER or TASK action; epicId null = the "Risk mitigation" epic. */
export const actionToBacklogBody = z.object({
  epicId: idSchema.nullable(),
  role: roleSchema,
  points: pointsSchema,
  title: z.string().trim().min(1, 'Give the item a title').max(200),
});
export type ActionToBacklogInput = z.input<typeof actionToBacklogBody>;

export const riskCsvQuery = z.object({ lang: languageSchema.default('fr'), drafts: draftsFlag });

export const riskPreviewQuery = z.object({ lang: languageSchema.default('fr'), mode: riskDocModeSchema.default('kickoff'), date: isoDateSchema.optional() });

/** The client document; `date` is the COPIL date (default today). */
export const riskPdfBody = z.object({ lang: languageSchema, mode: riskDocModeSchema, date: isoDateSchema.optional() });
export type RiskPdfInput = z.input<typeof riskPdfBody>;
