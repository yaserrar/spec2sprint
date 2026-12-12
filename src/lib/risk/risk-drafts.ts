import type { ActionKind, DraftRisk, RiskCategory, RiskStrategy } from '~/lib/ai-schemas';
import type { RiskScore } from '~/schemas/risks';
import { similarity } from '../spec-diff';
import { clampScore } from './risk-matrix';
import { PROJECT_LEAD } from './risk-labels';

/**
 * What the `RISKS` job keeps of Claude's drafts (test-plan spec §6.1): code
 * clamps and clips, it never refuses. Probability and impact go to 1–4, at
 * most 12 risks and 3 actions each, field lengths of the register form,
 * related codes that exist, and an owner that is allowed (else the project
 * lead). A draft that repeats a risk the register keeps (reviewed, computed
 * or manual: same category, a title at least 80 % alike) is left out, so a
 * new run doesn't add a reviewed risk again as a draft. Pure, no I/O.
 */

export const MAX_DRAFT_RISKS = 12;
export const MAX_DRAFT_ACTIONS = 3;
/** The register form's limits (src/schemas/risks.ts). */
export const DRAFT_LIMITS = { title: 200, text: 1000, indicator: 500, action: 500, codes: 30 } as const;
/** Same category and titles this alike: the same risk. */
export const SAME_RISK = 0.8;

export type ClippedRisk = {
  category: RiskCategory;
  title: string;
  cause: string;
  consequence: string;
  probability: RiskScore;
  impact: RiskScore;
  strategy: RiskStrategy;
  owner: string;
  indicator: string;
  contingency: string;
  relatedCodes: string[];
  actions: { text: string; kind: ActionKind }[];
};

/** Trimmed, and cut with an ellipsis past `max` characters. */
export function clipText(text: string, max: number): string {
  const trimmed = text.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 1).trimEnd()}…` : trimmed;
}

export function clipRiskDrafts(
  drafts: readonly DraftRisk[],
  allowed: { owners: ReadonlySet<string>; codes: ReadonlySet<string> },
  kept: readonly { category: RiskCategory; title: string }[] = [],
): ClippedRisk[] {
  const repeats = (d: DraftRisk) =>
    kept.some((k) => k.category === d.category && similarity(k.title, d.title) >= SAME_RISK);
  return drafts
    .filter((d) => d.title.trim())
    .slice(0, MAX_DRAFT_RISKS)
    .filter((d) => !repeats(d))
    .map((d) => ({
      category: d.category,
      title: clipText(d.title, DRAFT_LIMITS.title),
      cause: clipText(d.cause, DRAFT_LIMITS.text),
      consequence: clipText(d.consequence, DRAFT_LIMITS.text),
      probability: clampScore(d.probability),
      impact: clampScore(d.impact),
      strategy: d.strategy,
      owner: allowed.owners.has(d.owner) ? d.owner : PROJECT_LEAD,
      indicator: clipText(d.indicator, DRAFT_LIMITS.indicator),
      contingency: clipText(d.contingency, DRAFT_LIMITS.text),
      relatedCodes: [...new Set(d.relatedCodes)]
        .filter((c) => allowed.codes.has(c))
        .slice(0, DRAFT_LIMITS.codes),
      actions: d.actions
        .filter((a) => a.text.trim())
        .slice(0, MAX_DRAFT_ACTIONS)
        .map((a) => ({ text: clipText(a.text, DRAFT_LIMITS.action), kind: a.kind })),
    }));
}
