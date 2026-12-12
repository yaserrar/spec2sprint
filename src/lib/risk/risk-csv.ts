import type { ActionKind, RiskCategory, RiskStrategy } from '~/lib/ai-schemas';
import type { RiskScore, RiskSource, RiskStatus } from '~/schemas/risks';
import type { Language } from '~/schemas/tests';
import type { RiskTrend } from '~/types';
import { csvField } from '../coverage';
import { fileSlug } from '../format';
import { IMPACT_ANCHORS, PROBABILITY_ANCHORS, criticalityOf, levelOf, sortRisks } from './risk-matrix';
import {
  ACTION_KIND_LABELS,
  CATEGORY_LABELS,
  LEVEL_LABELS,
  RISK_LABELS,
  SOURCE_LABELS,
  STATUS_LABELS,
  STRATEGY_LABELS,
  TREND_LABELS,
  formatOwner,
  formatRiskDate,
} from './risk-labels';

/**
 * The risk register as a CSV for the team (test-plan spec §3.8): one row per
 * risk, every register field, values through the label maps (no raw enum),
 * internal risks included with a client-visible column, drafts only on
 * request. Fields go through `csvField` (quoting, formula injection
 * defused); the service adds the UTF-8 BOM, as for the coverage CSV.
 */

export type CsvRisk = {
  code: string;
  source: RiskSource;
  category: RiskCategory;
  title: string;
  cause: string;
  consequence: string;
  evidence: string;
  probability: RiskScore;
  impact: RiskScore;
  residualProbability: RiskScore | null;
  residualImpact: RiskScore | null;
  strategy: RiskStrategy;
  contingency: string;
  owner: string;
  ownerName: string;
  indicator: string;
  status: RiskStatus;
  clientVisible: boolean;
  relatedCodes: string[];
  relatedItemIds: string[];
  /** ISO timestamp or yyyy-mm-dd. */
  reviewedAt: string | null;
  actions: { text: string; kind: ActionKind; dueDate: string | null; done: boolean }[];
};

export type RiskCsvOptions = {
  language: Language;
  /** Include `DRAFT` risks. */
  drafts: boolean;
  /** Each risk's move against the latest snapshot, by code; empty before the first snapshot. */
  trend: Readonly<Record<string, RiskTrend>>;
  /** Item titles by id, for the related items. */
  itemTitles: ReadonlyMap<string, string>;
};

function score(value: RiskScore | null, anchors: Record<RiskScore, { label: string }>) {
  return value === null ? '' : `${value} · ${anchors[value].label}`;
}

function actionLine(a: CsvRisk['actions'][number], language: Language) {
  const l = RISK_LABELS[language];
  const notes = [
    a.dueDate ? `${l.due} ${formatRiskDate(a.dueDate, language)}` : null,
    a.done ? l.done : null,
  ].filter(Boolean);
  const head = `${ACTION_KIND_LABELS[language][a.kind]}${language === 'fr' ? ' : ' : ': '}${a.text}`;
  return notes.length ? `${head} (${notes.join(', ')})` : head;
}

export function risksCsv(risks: readonly CsvRisk[], options: RiskCsvOptions): string {
  const { language } = options;
  const l = RISK_LABELS[language];
  const header = [
    l.code,
    l.title,
    l.category,
    l.source,
    l.status,
    l.cause,
    l.consequence,
    l.evidence,
    l.probability,
    l.impact,
    l.criticality,
    l.level,
    l.strategy,
    l.actions,
    l.contingency,
    l.owner,
    l.indicator,
    l.residualProbability,
    l.residualImpact,
    l.residualLevel,
    l.clientVisible,
    l.relatedCodes,
    l.relatedItems,
    l.lastReview,
    l.trend,
  ];
  const rows = sortRisks(risks.filter((r) => options.drafts || r.status !== 'DRAFT')).map((r) => {
    const residual = r.residualProbability !== null && r.residualImpact !== null;
    const trend = options.trend[r.code];
    return [
      r.code,
      r.title,
      CATEGORY_LABELS[language][r.category],
      SOURCE_LABELS[language][r.source],
      STATUS_LABELS[language][r.status],
      r.cause,
      r.consequence,
      r.evidence,
      score(r.probability, PROBABILITY_ANCHORS[language]),
      score(r.impact, IMPACT_ANCHORS[language]),
      criticalityOf(r.probability, r.impact),
      LEVEL_LABELS[language][levelOf(r.probability, r.impact)],
      STRATEGY_LABELS[language][r.strategy],
      r.actions.map((a) => actionLine(a, language)).join('\n'),
      r.contingency,
      formatOwner(r.owner, r.ownerName, language),
      r.indicator,
      score(r.residualProbability, PROBABILITY_ANCHORS[language]),
      score(r.residualImpact, IMPACT_ANCHORS[language]),
      residual ? LEVEL_LABELS[language][levelOf(r.residualProbability!, r.residualImpact!)] : '',
      r.clientVisible ? l.yes : l.no,
      r.relatedCodes.join(', '),
      r.relatedItemIds
        .map((id) => options.itemTitles.get(id))
        .filter((t): t is string => t !== undefined)
        .join(' | '),
      r.reviewedAt ? formatRiskDate(r.reviewedAt, language) : '',
      trend ? TREND_LABELS[language][trend] : '',
    ];
  });
  return `${[header, ...rows].map((row) => row.map(csvField).join(',')).join('\r\n')}\r\n`;
}

/** `<slug>-registre-des-risques.csv` in French, `<slug>-risk-register.csv` in English. */
export const riskCsvFileName = (projectName: string, language: Language) =>
  `${fileSlug(projectName)}-${language === 'fr' ? 'registre-des-risques' : 'risk-register'}.csv`;
