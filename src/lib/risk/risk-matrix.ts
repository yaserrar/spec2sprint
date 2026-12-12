import { compareCodes } from '~/lib/format';
import type { RiskLevel, RiskScore, RiskStatus } from '~/schemas/risks';
import type { Language } from '~/schemas/tests';
import type { HeatCell } from '~/types';

/**
 * The risk matrix (test-plan spec §3.6): a 4 × 4 grid of probability ×
 * impact. Criticality (P × I) sorts; the level comes from a lookup per
 * cell, so every impact-4 cell is at least High. Pure, no I/O.
 */

/** The scale: 1 to 4 on both axes. An even scale has no middle value to park every risk at. */
export const RISK_SCALE = [1, 2, 3, 4] as const satisfies readonly RiskScore[];

/** `LEVEL_GRID[probability][impact]`: mostly what P × I gives, but impact 4 is never below High. */
export const LEVEL_GRID: Record<RiskScore, Record<RiskScore, RiskLevel>> = {
  4: { 1: 'MODERATE', 2: 'HIGH', 3: 'CRITICAL', 4: 'CRITICAL' },
  3: { 1: 'LOW', 2: 'MODERATE', 3: 'HIGH', 4: 'CRITICAL' },
  2: { 1: 'LOW', 2: 'MODERATE', 3: 'MODERATE', 4: 'HIGH' },
  1: { 1: 'LOW', 2: 'LOW', 3: 'LOW', 4: 'HIGH' },
};

/** Low → Critical, for comparing levels. */
export const LEVEL_RANK: Record<RiskLevel, number> = { LOW: 0, MODERATE: 1, HIGH: 2, CRITICAL: 3 };

export const levelOf = (probability: RiskScore, impact: RiskScore): RiskLevel =>
  LEVEL_GRID[probability][impact];

/** P × I, 1 to 16: for sorting only (a sum of ordinal scores means nothing to a client). */
export const criticalityOf = (probability: RiskScore, impact: RiskScore) => probability * impact;

/** Any number to a score, clamped to 1–4 (the job clamps a stray 5 from the model instead of refusing it). */
export function clampScore(value: number): RiskScore {
  if (!Number.isFinite(value)) return 1;
  return Math.min(4, Math.max(1, Math.round(value))) as RiskScore;
}

/** Impact of a slip of the end date, in working days: ≤ 2 → 1, ≤ 10 → 2, ≤ 20 → 3, else 4. */
export function impactOfDelay(daysLate: number): RiskScore {
  if (daysLate <= 2) return 1;
  if (daysLate <= 10) return 2;
  if (daysLate <= 20) return 3;
  return 4;
}

/**
 * What each score means, shown as hints in the risk sheet, printed on the
 * client document's scales page and passed word for word to the AI prompt.
 */
export const PROBABILITY_ANCHORS: Record<Language, Record<RiskScore, { label: string; range: string }>> = {
  fr: {
    1: { label: 'Peu probable', range: '< 10 %' },
    2: { label: 'Possible', range: '10–40 %' },
    3: { label: 'Probable', range: '40–70 %' },
    4: { label: 'Très probable', range: '> 70 %' },
  },
  en: {
    1: { label: 'Unlikely', range: '< 10%' },
    2: { label: 'Possible', range: '10–40%' },
    3: { label: 'Likely', range: '40–70%' },
    4: { label: 'Very likely', range: '> 70%' },
  },
};

/** Impact is the worst of four dimensions. Impact 4 is "Grave" / "Severe", so it never reads like a level. */
export type ImpactAnchor = { label: string; delay: string; effort: string; scope: string; legal: string };

export const IMPACT_DIMENSIONS: Record<Language, Record<Exclude<keyof ImpactAnchor, 'label'>, string>> = {
  fr: {
    delay: 'Retard (glissement de la date de fin, jours ouvrés)',
    effort: 'Effort supplémentaire (% des points prévus)',
    scope: 'Périmètre / qualité',
    legal: 'Juridique / image',
  },
  en: {
    delay: 'Delay (slip of the end date, working days)',
    effort: 'Extra effort (% of the planned points)',
    scope: 'Scope / quality',
    legal: 'Legal / reputation',
  },
};

export const IMPACT_ANCHORS: Record<Language, Record<RiskScore, ImpactAnchor>> = {
  fr: {
    1: { label: 'Mineur', delay: '≤ 2 jours', effort: '< 2 %', scope: 'Cosmétique', legal: 'Aucun' },
    2: {
      label: 'Significatif',
      delay: '≤ 2 semaines (10 jours)',
      effort: '2–5 %',
      scope: 'Une fonctionnalité secondaire dégradée',
      legal: 'Interne',
    },
    3: {
      label: 'Majeur',
      delay: '≤ 1 mois (20 jours)',
      effort: '5–10 %',
      scope: 'Une fonctionnalité principale dégradée',
      legal: 'Client mécontent',
    },
    4: {
      label: 'Grave',
      delay: '> 1 mois, ou un jalon contractuel manqué',
      effort: '> 10 %',
      scope: 'Produit inutilisable ou refusé en recette',
      legal: 'Infraction réglementaire, données client exposées',
    },
  },
  en: {
    1: { label: 'Minor', delay: '≤ 2 days', effort: '< 2%', scope: 'Cosmetic', legal: 'None' },
    2: {
      label: 'Significant',
      delay: '≤ 2 weeks (10 days)',
      effort: '2–5%',
      scope: 'A secondary feature degraded',
      legal: 'Internal',
    },
    3: {
      label: 'Major',
      delay: '≤ 1 month (20 days)',
      effort: '5–10%',
      scope: 'A main feature degraded',
      legal: 'Client unhappy',
    },
    4: {
      label: 'Severe',
      delay: '> 1 month, or a contractual milestone missed',
      effort: '> 10%',
      scope: 'Product not usable, or refused at acceptance testing',
      legal: 'Regulatory breach, client data exposed',
    },
  },
};

/** What the matrix needs from a risk: a register row, a DTO or a snapshot entry. */
export type MatrixRisk = {
  code: string;
  probability: RiskScore;
  impact: RiskScore;
  residualProbability: RiskScore | null;
  residualImpact: RiskScore | null;
  status: RiskStatus;
};

/** On the heat map and in the level counts: open and being mitigated. Drafts, closed and occurred risks are not. */
export const isLiveRisk = (status: RiskStatus) => status === 'OPEN' || status === 'MITIGATING';

/** Criticality desc, then impact desc, then code. */
export function sortRisks<T extends Pick<MatrixRisk, 'code' | 'probability' | 'impact'>>(
  risks: readonly T[],
): T[] {
  return [...risks].sort(
    (a, b) =>
      criticalityOf(b.probability, b.impact) - criticalityOf(a.probability, a.impact) ||
      b.impact - a.impact ||
      compareCodes(a.code, b.code),
  );
}

/** Where a risk sits: its residual position (when set) in the residual view, else its current one. */
function positionOf(
  risk: MatrixRisk,
  view: 'current' | 'residual',
): { probability: RiskScore; impact: RiskScore } {
  if (view === 'residual' && risk.residualProbability !== null && risk.residualImpact !== null) {
    return { probability: risk.residualProbability, impact: risk.residualImpact };
  }
  return { probability: risk.probability, impact: risk.impact };
}

/**
 * The 16 cells, top row first (probability 4 down to 1), impact 1 to 4 in
 * each row, so the red corner is top right. Live risks only; the codes in a
 * cell are ordered by the risk's current score, then code.
 */
export function heatMap(risks: readonly MatrixRisk[], view: 'current' | 'residual'): HeatCell[] {
  const live = sortRisks(risks.filter((r) => isLiveRisk(r.status)));
  const cells: HeatCell[] = [];
  for (const probability of [...RISK_SCALE].reverse()) {
    for (const impact of RISK_SCALE) {
      const codes = live
        .filter((r) => {
          const at = positionOf(r, view);
          return at.probability === probability && at.impact === impact;
        })
        .map((r) => r.code);
      cells.push({ probability, impact, level: levelOf(probability, impact), codes });
    }
  }
  return cells;
}

export const emptyLevelCounts = (): Record<RiskLevel, number> => ({
  LOW: 0,
  MODERATE: 0,
  HIGH: 0,
  CRITICAL: 0,
});

/** The number of open and mitigating risks per level: the figure the evolution chart tracks. */
export function levelCounts(
  risks: readonly Pick<MatrixRisk, 'probability' | 'impact' | 'status'>[],
): Record<RiskLevel, number> {
  const counts = emptyLevelCounts();
  for (const r of risks) if (isLiveRisk(r.status)) counts[levelOf(r.probability, r.impact)]++;
  return counts;
}

/** "Risks that occurred": listed apart from the heat map (they're issues now), sorted like the register. */
export function occurredRisks<T extends Pick<MatrixRisk, 'code' | 'probability' | 'impact' | 'status'>>(
  risks: readonly T[],
): T[] {
  return sortRisks(risks.filter((r) => r.status === 'OCCURRED'));
}
