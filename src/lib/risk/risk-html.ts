import type { ActionKind, RiskStrategy } from '~/lib/ai-schemas';
import { compareCodes, fileSlug } from '~/lib/format';
import { brand, esc, frameDocument, framePage, frameStyles, type FrameFonts } from '~/lib/report/frame';
import { LABELS as REPORT_LABELS } from '~/lib/report/report-data';
import type { RiskDocMode, RiskLevel, RiskScore, SnapshotKind } from '~/schemas/risks';
import type { Language } from '~/schemas/tests';
import type { HeatCell, RiskTrend, SnapshotRisk } from '~/types';
import {
  ACTION_KIND_LABELS,
  CATEGORY_LABELS,
  CLIENT_OWNER,
  copilLabel,
  formatOwner,
  formatRiskDate,
  LEVEL_LABELS,
  RISK_LABELS,
  snapshotLabel,
  STATUS_LABELS,
  STRATEGY_LABELS,
  TREND_LABELS,
} from './risk-labels';
import {
  heatMap,
  IMPACT_ANCHORS,
  IMPACT_DIMENSIONS,
  isLiveRisk,
  LEVEL_GRID,
  LEVEL_RANK,
  levelCounts,
  levelOf,
  occurredRisks,
  PROBABILITY_ANCHORS,
  RISK_SCALE,
  sortRisks,
} from './risk-matrix';
import { compareSnapshots, previousSnapshot, sortSnapshots, type ActionMove } from './trend';

/**
 * The client document of the risk map (test-plan spec §3.8): a kickoff
 * baseline, or a steering committee (COPIL) document with what moved since
 * the previous one, in French or English, on the landscape A4 frame shared
 * with sprint reports. Only reviewed, client-visible risks are drawn, and
 * closed ones only in COPIL's "closed since" list. Pure: every value is
 * escaped; the server gathers the data and Chrome prints it.
 */

/** One risk as the document freezes it: what a snapshot stores, plus the words the register prints. */
export type RiskDocRisk = SnapshotRisk & { cause: string; consequence: string; strategy: RiskStrategy };

export type RiskDocEvolution = { label: string; date: string; levelCounts: Record<RiskLevel, number>; occurred: number };

export type RiskDocData = {
  language: Language;
  mode: RiskDocMode;
  project: { name: string; client: string | null; accent: string };
  /** yyyy-mm-dd: the kickoff day, or the COPIL date. */
  date: string;
  /** Reviewed, client-visible, not closed (the renderer filters again). */
  risks: RiskDocRisk[];
  /** COPIL only: against the previous COPIL, else the kickoff baseline. */
  copil: {
    /** The snapshot compared against; null when there is none (nothing moved yet). */
    since: { label: string; date: string } | null;
    trend: Record<string, RiskTrend>;
    closed: { code: string; title: string }[];
    actionsDone: ActionMove[];
    actionsLate: ActionMove[];
    /** Open client risks per level, snapshot by snapshot, ending with this document. */
    evolution: RiskDocEvolution[];
  } | null;
  generatedAt: string;
};

export type RiskDocAssets = { fonts: FrameFonts; logo: string | null };

/** Rows per page of the register annex: fixed-height rows, so a page never overflows. */
export const REGISTER_ROWS = 7;
/** "Principaux risques": the top of the register by criticality. */
export const TOP_RISKS = 8;
/** Rows of each list on the client page and the COPIL pages before "+N". */
const LIST_ROWS = 8;
/** Bars of the evolution chart: the latest ones. */
export const EVOLUTION_BARS = 8;

const DOC_LABELS = {
  fr: {
    openRisks: 'Risques ouverts',
    highOrCritical: 'Élevés ou critiques',
    clientActions: 'Attendu côté client',
    clientRisks: 'Risques portés par le client',
    decisions: 'Décisions à prendre',
    noClientRisk: 'Aucun risque ouvert n’est porté par le client.',
    noDecision: 'Aucune décision en attente.',
    noRisk: 'Aucun risque ouvert.',
    levelGrid: 'Niveau selon la probabilité et l’impact',
    impactWorst: 'L’impact retenu est le plus fort des quatre critères.',
    since: (label: string) => `Depuis : ${label}`,
    firstCopil: 'Premier comité : pas encore d’évolution à comparer.',
    moves: 'Mouvements',
    noMove: 'Aucun.',
    actionsDone: 'Actions réalisées',
    actionsLate: 'Actions en retard',
    noneDone: 'Aucune action réalisée depuis.',
    noneLate: 'Aucune action en retard.',
    annex: 'Annexe',
    continued: 'suite',
    risk: 'Risque',
    score: 'P · I',
    notReviewed: 'Non revu',
    occurredCount: 'Risques avérés',
  },
  en: {
    openRisks: 'Open risks',
    highOrCritical: 'High or critical',
    clientActions: 'Expected from the client',
    clientRisks: 'Risks owned by the client',
    decisions: 'Decisions needed',
    noClientRisk: 'No open risk is owned by the client.',
    noDecision: 'No decision pending.',
    noRisk: 'No open risk.',
    levelGrid: 'Level by probability and impact',
    impactWorst: 'Impact is the worst of the four criteria.',
    since: (label: string) => `Since: ${label}`,
    firstCopil: 'First steering committee: nothing to compare with yet.',
    moves: 'Changes',
    noMove: 'None.',
    actionsDone: 'Actions done',
    actionsLate: 'Late actions',
    noneDone: 'No action done since.',
    noneLate: 'No late action.',
    annex: 'Appendix',
    continued: 'continued',
    risk: 'Risk',
    score: 'P · I',
    notReviewed: 'Not reviewed',
    occurredCount: 'Risks that occurred',
  },
} as const;

type Words = { L: (typeof RISK_LABELS)[Language]; D: (typeof DOC_LABELS)[Language]; lang: Language };

// ─── Shared with the sprint report's risk page ──────────────────────────────

const levelClass = (level: RiskLevel) => `lvl-${level.toLowerCase()}`;

/** A level as a coloured pill, with its name written (never colour alone). */
export const levelPill = (level: RiskLevel, lang: Language) => `<span class="level ${levelClass(level)}">${esc(LEVEL_LABELS[lang][level])}</span>`;

/** Codes in a cell: the first `max`, then "+N". */
const cellCodes = (codes: readonly string[], max: number) => esc(codes.slice(0, max).join(' ')) + (codes.length > max ? ` <span class="dim">+${codes.length - max}</span>` : '');

/**
 * The 4 × 4 heat map as a table: probability up (4 on top), impact right,
 * each cell with its level written and the risk codes in it.
 */
export function heatMapTable(cells: readonly HeatCell[], lang: Language, size: 'sm' | 'md', label: string) {
  const L = RISK_LABELS[lang];
  const at = (p: RiskScore, i: RiskScore) => cells.find((c) => c.probability === p && c.impact === i);
  const rows = [...RISK_SCALE]
    .reverse()
    .map((p) => {
      const tds = RISK_SCALE.map((i) => {
        const level = levelOf(p, i);
        const codes = at(p, i)?.codes ?? [];
        return `<td class="cell ${levelClass(level)}"><span class="cell-level">${esc(LEVEL_LABELS[lang][level])}</span><span class="cell-codes mono">${cellCodes(codes, 3)}</span></td>`;
      }).join('');
      return `<tr><th scope="row" class="heat-p"><span class="mono">${p}</span> ${esc(PROBABILITY_ANCHORS[lang][p].label)}</th>${tds}</tr>`;
    })
    .join('');
  const foot = RISK_SCALE.map((i) => `<th scope="col"><span class="mono">${i}</span> ${esc(IMPACT_ANCHORS[lang][i].label)}</th>`).join('');
  return `<table class="heat heat-${size}" aria-label="${esc(label)}">
    <tbody>${rows}</tbody>
    <tfoot><tr><td class="heat-corner"><span>${esc(L.probability)} ↑</span><span>${esc(L.impact)} →</span></td>${foot}</tr></tfoot>
  </table>`;
}

/** Level colours (print, on the frame's dark canvas), level pills and the heat map. */
export function levelStyles() {
  return `.lvl-low { --lvl: #3fb27f; } .lvl-moderate { --lvl: #e2c044; } .lvl-high { --lvl: #f0883e; } .lvl-critical { --lvl: #e5484d; }
.level { display: inline-flex; align-items: center; gap: 1.4mm; padding: 0.3mm 2mm; border-radius: 99px; font-size: 7.5pt; font-weight: 500; white-space: nowrap; color: color-mix(in srgb, var(--lvl) 65%, white); background: color-mix(in srgb, var(--lvl) 16%, transparent); border: 1px solid color-mix(in srgb, var(--lvl) 45%, transparent); }
.level::before { content: ''; width: 1.6mm; height: 1.6mm; border-radius: 99px; background: var(--lvl); }
table.heat { border-collapse: separate; border-spacing: 1mm; table-layout: fixed; margin: -1mm; }
.heat td.cell { background: color-mix(in srgb, var(--lvl) 22%, var(--panel)); border: 1px solid color-mix(in srgb, var(--lvl) 42%, transparent); border-radius: 1.6mm; vertical-align: top; padding: 1mm 1.6mm; overflow: hidden; }
.cell-level { display: block; font-size: 6.5pt; letter-spacing: 0.03em; color: color-mix(in srgb, var(--lvl) 60%, white); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cell-codes { display: block; font-size: 7.5pt; line-height: 1.3; margin-top: 0.4mm; color: var(--text); overflow: hidden; }
.heat th { font-weight: 500; color: var(--muted); font-size: 7pt; text-align: left; vertical-align: middle; line-height: 1.25; overflow: hidden; }
.heat tfoot th { vertical-align: top; padding-top: 0.6mm; }
.heat th .mono { color: var(--text); }
.heat-corner { font-size: 6.5pt; color: var(--subtle); vertical-align: top; }
.heat-corner span { display: block; white-space: nowrap; }
.heat-md th.heat-p, .heat-md .heat-corner { width: 24mm; }
.heat-md td.cell { width: 21mm; height: 11.5mm; }
.heat-md tfoot th { height: 7mm; }
.heat-sm th.heat-p, .heat-sm .heat-corner { width: 22mm; }
.heat-sm td.cell { width: 18.5mm; height: 13.5mm; }
.heat-sm tfoot th { height: 7mm; }
`;
}

// ─── Building the document's data ───────────────────────────────────────────

/** What the client may see: reviewed (out of draft) and client-visible. */
const forClient = <T extends Pick<SnapshotRisk, 'clientVisible' | 'status'>>(risks: readonly T[]) => risks.filter((r) => r.clientVisible && r.status !== 'DRAFT');

/** "Réunion de lancement" / "COPIL du 12/01/2027": the label of the document and of its snapshot. */
export const riskDocLabel = (mode: RiskDocMode, date: string, lang: Language) => (mode === 'kickoff' ? RISK_LABELS[lang].kickoff : copilLabel(date, lang));

/** The snapshot key a document is stored under. */
export const riskDocKey = (mode: RiskDocMode, date: string) => (mode === 'kickoff' ? 'KICKOFF' : `COPIL:${date}`);

/** "atlas-clinic-cartographie-des-risques-copil-2027-01-12.pdf" / "atlas-clinic-risk-map-kickoff.pdf". */
export const riskDocFileName = (projectName: string, mode: RiskDocMode, date: string, lang: Language) =>
  `${fileSlug(projectName)}-${lang === 'fr' ? 'cartographie-des-risques' : 'risk-map'}-${mode === 'kickoff' ? (lang === 'fr' ? 'lancement' : 'kickoff') : `copil-${date}`}.pdf`;

export type RiskDocInput = {
  language: Language;
  mode: RiskDocMode;
  date: string;
  project: RiskDocData['project'];
  /** The register now (any status: drafts and internal risks are left out here). */
  risks: readonly RiskDocRisk[];
  /** Every stored snapshot of the project. */
  snapshots: readonly { kind: SnapshotKind; key: string; date: string; risks: readonly SnapshotRisk[] }[];
  generatedAt: string;
};

/**
 * The document's data, frozen with its snapshot. A COPIL document compares
 * the client's risks against the previous COPIL (else the kickoff baseline),
 * never against the sprint snapshots in between, and charts every snapshot up
 * to its date (its own replaced by the register now).
 */
export function buildRiskDoc(input: RiskDocInput): RiskDocData {
  const current = forClient(input.risks);
  const shown = current.filter((r) => r.status !== 'CLOSED').sort((a, b) => compareCodes(a.code, b.code));
  const base = { language: input.language, mode: input.mode, project: input.project, date: input.date, risks: shown, generatedAt: input.generatedAt };
  if (input.mode === 'kickoff') return { ...base, copil: null };

  const key = riskDocKey(input.mode, input.date);
  const others = input.snapshots.filter((s) => s.key !== key);
  const previous = previousSnapshot(others, input.date, 'COPIL');
  const comparison = previous ? compareSnapshots(forClient(previous.risks), current, input.date) : null;
  const titles = new Map(current.map((r) => [r.code, r.title]));
  const closed = comparison ? Object.keys(comparison.trend).filter((code) => comparison.trend[code] === 'CLOSED').sort(compareCodes) : [];
  const figures = (risks: readonly SnapshotRisk[]) => {
    const visible = forClient(risks);
    return { levelCounts: levelCounts(visible), occurred: visible.filter((r) => r.status === 'OCCURRED').length };
  };
  const evolution: RiskDocEvolution[] = [
    ...sortSnapshots(others.filter((s) => s.date <= input.date)).map((s) => ({ label: snapshotLabel(s, input.language), date: s.date, ...figures(s.risks) })),
    { label: riskDocLabel(input.mode, input.date, input.language), date: input.date, ...figures(current) },
  ].slice(-EVOLUTION_BARS);

  return {
    ...base,
    copil: {
      since: previous ? { label: snapshotLabel(previous, input.language), date: previous.date } : null,
      trend: comparison?.trend ?? {},
      closed: closed.map((code) => ({ code, title: titles.get(code) ?? '' })),
      actionsDone: comparison?.actionsDone ?? [],
      actionsLate: comparison?.actionsLate ?? [],
      evolution,
    },
  };
}

/** The register annex, by code: fixed rows per page. */
export function paginateRegister<T extends { code: string }>(risks: readonly T[], perPage = REGISTER_ROWS): T[][] {
  const sorted = [...risks].sort((a, b) => compareCodes(a.code, b.code));
  const pages: T[][] = [];
  for (let i = 0; i < sorted.length; i += perPage) pages.push(sorted.slice(i, i + perPage));
  return pages;
}

// ─── Pages ──────────────────────────────────────────────────────────────────

type Doc = {
  data: RiskDocData;
  /** Reviewed, client-visible, not closed. */
  risks: RiskDocRisk[];
  /** Open and being mitigated, by criticality. */
  live: RiskDocRisk[];
  clientRisks: RiskDocRisk[];
  decisions: { code: string; text: string; due: string | null }[];
};

const more = (n: number, lang: Language) => (n > 0 ? `<li class="more dim">${esc(REPORT_LABELS[lang].andMore(n))}</li>` : '');
const levelOfRisk = (r: Pick<SnapshotRisk, 'probability' | 'impact'>) => levelOf(r.probability, r.impact);
const mainAction = (r: RiskDocRisk) => (r.actions.find((a) => !a.done) ?? r.actions[0])?.text ?? null;
const dueText = (due: string | null, w: Words) => (due ? `${w.L.due} ${formatRiskDate(due, w.lang)}` : '');
const trendTag = (code: string, doc: Doc, w: Words) => {
  const t = doc.data.copil?.trend[code];
  return t && t !== 'STABLE' ? `<span class="trend trend-${t.toLowerCase()}">${esc(TREND_LABELS[w.lang][t])}</span>` : '';
};

function cover(doc: Doc, assets: RiskDocAssets, w: Words) {
  const { data } = doc;
  const R = REPORT_LABELS[w.lang];
  const subtitle =
    data.mode === 'kickoff'
      ? `${w.L.kickoff} · ${formatRiskDate(data.date, w.lang)}`
      : `${w.L.copil} (${w.lang === 'fr' ? copilLabel(data.date, 'fr') : formatRiskDate(data.date, 'en')})`;
  const kpi = (value: number, label: string) => `<div class="kpi"><div class="kpi-value">${value}</div><div class="kpi-label">${esc(label)}</div></div>`;
  const high = doc.live.filter((r) => LEVEL_RANK[levelOfRisk(r)] >= LEVEL_RANK.HIGH).length;
  return `<header class="cover-top">
    ${brand({ projectName: data.project.name, logo: assets.logo }, 'lg')}
    <span class="pill mono">${esc(w.L.riskMap.toUpperCase())}</span>
  </header>
  <div class="cover-main">
    <div>
      <div class="eyebrow mono">${esc((data.mode === 'kickoff' ? w.L.kickoff : w.L.copil).toUpperCase())}</div>
      <h1>${esc(w.L.riskMap)}</h1>
      <div class="subtitle">${esc(data.project.name)}</div>
      <div class="muted">${esc(subtitle)}</div>
    </div>
    <div class="kpis">
      ${kpi(doc.live.length, w.D.openRisks)}
      ${kpi(high, w.D.highOrCritical)}
      ${kpi(doc.clientRisks.length + doc.decisions.length, w.D.clientActions)}
      ${kpi(doc.risks.filter((r) => r.status === 'OCCURRED').length, w.D.occurredCount)}
    </div>
  </div>
  <div class="cover-bottom">
    ${data.project.client ? `<span>${esc(R.preparedFor)} <strong>${esc(data.project.client)}</strong></span><span class="sep"></span>` : ''}
    <span>${esc(R.generated)} ${esc(formatRiskDate(data.generatedAt, w.lang))}</span>
  </div>`;
}

function scalesPage(w: Words) {
  const dims = ['delay', 'effort', 'scope', 'legal'] as const;
  const impactRows = RISK_SCALE.map(
    (i) => `<tr><th scope="row"><span class="score mono">${i}</span>${esc(IMPACT_ANCHORS[w.lang][i].label)}</th>${dims.map((d) => `<td>${esc(IMPACT_ANCHORS[w.lang][i][d])}</td>`).join('')}</tr>`,
  ).join('');
  const probabilityRows = RISK_SCALE.map(
    (p) => `<tr><th scope="row"><span class="score mono">${p}</span>${esc(PROBABILITY_ANCHORS[w.lang][p].label)}</th><td class="mono">${esc(PROBABILITY_ANCHORS[w.lang][p].range)}</td></tr>`,
  ).join('');
  const grid = [...RISK_SCALE]
    .reverse()
    .map((p) => `<tr><th scope="row" class="mono">${p}</th>${RISK_SCALE.map((i) => `<td class="${levelClass(LEVEL_GRID[p][i])}">${esc(LEVEL_LABELS[w.lang][LEVEL_GRID[p][i]])}</td>`).join('')}</tr>`)
    .join('');
  return `<header class="page-head">
    <div class="eyebrow mono">${esc(w.L.scales.toUpperCase())}</div>
    <h2>${esc(w.L.scales)}</h2>
  </header>
  <div class="scales">
    <div class="card">
      <div class="block-label">${esc(w.L.impact)} · <span class="normal">${esc(w.D.impactWorst)}</span></div>
      <table class="grid-table impact-table">
        <thead><tr><th></th>${dims.map((d) => `<th>${esc(IMPACT_DIMENSIONS[w.lang][d])}</th>`).join('')}</tr></thead>
        <tbody>${impactRows}</tbody>
      </table>
    </div>
    <div class="scales-bottom">
      <div class="card">
        <div class="block-label">${esc(w.L.probability)}</div>
        <table class="grid-table probability-table"><tbody>${probabilityRows}</tbody></table>
      </div>
      <div class="card">
        <div class="block-label">${esc(w.D.levelGrid)}</div>
        <table class="level-grid">
          <caption class="dim">${esc(w.L.probability)} ↑ · ${esc(w.L.impact)} →</caption>
          <tbody>${grid}</tbody>
          <tfoot><tr><td></td>${RISK_SCALE.map((i) => `<th class="mono">${i}</th>`).join('')}</tr></tfoot>
        </table>
      </div>
    </div>
  </div>`;
}

function heatPage(doc: Doc, w: Words) {
  const top = doc.live.slice(0, TOP_RISKS);
  const occurred = occurredRisks(doc.risks);
  const rows = top
    .map((r) => {
      const action = mainAction(r);
      return `<tr>
        <td class="mono code">${esc(r.code)}</td>
        <td><div class="row-title">${esc(r.title)}</div>${action ? `<div class="row-sub">${esc(action)}</div>` : ''}</td>
        <td>${levelPill(levelOfRisk(r), w.lang)}${trendTag(r.code, doc, w)}</td>
        <td class="owner">${esc(formatOwner(r.owner, r.ownerName, w.lang))}</td>
      </tr>`;
    })
    .join('');
  return `<header class="page-head">
    <div class="eyebrow mono">${esc(w.L.criticality.toUpperCase())}</div>
    <h2>${esc(w.L.top)}</h2>
  </header>
  <div class="heat-grid">
    <div class="heat-stack">
      <div><div class="block-label">${esc(w.L.current)}</div>${heatMapTable(heatMap(doc.risks, 'current'), w.lang, 'md', w.L.current)}</div>
      <div><div class="block-label">${esc(w.L.residual)}</div>${heatMapTable(heatMap(doc.risks, 'residual'), w.lang, 'md', w.L.residual)}</div>
      ${occurred.length ? `<div class="occurred-line"><span class="block-label">${esc(w.L.occurred)}</span> ${occurred.map((r) => `<span class="mono">${esc(r.code)}</span> ${esc(r.title)}`).join(' · ')}</div>` : ''}
    </div>
    <div class="card">
      ${
        top.length
          ? `<table class="list-table top-table">
        <thead><tr><th>${esc(w.L.code)}</th><th>${esc(w.D.risk)} · ${esc(w.L.action)}</th><th>${esc(w.L.level)}</th><th>${esc(w.L.owner)}</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>${doc.live.length > TOP_RISKS ? `<ul class="plain-list">${more(doc.live.length - TOP_RISKS, w.lang)}</ul>` : ''}`
          : `<p class="muted">${esc(w.D.noRisk)}</p>`
      }
    </div>
  </div>`;
}

function clientPage(doc: Doc, w: Words) {
  const risks = doc.clientRisks
    .slice(0, LIST_ROWS)
    .map((r) => {
      const action = mainAction(r);
      return `<li><span class="mono code">${esc(r.code)}</span><span class="li-body"><span class="row-title">${esc(r.title)}</span>${action ? `<span class="row-sub">${esc(action)}</span>` : ''}</span>${levelPill(levelOfRisk(r), w.lang)}</li>`;
    })
    .join('');
  const decisions = doc.decisions
    .slice(0, LIST_ROWS)
    .map((d) => `<li><span class="mono code">${esc(d.code)}</span><span class="li-body"><span class="row-title">${esc(d.text)}</span>${d.due ? `<span class="row-sub">${esc(dueText(d.due, w))}</span>` : ''}</span></li>`)
    .join('');
  return `<header class="page-head">
    <div class="eyebrow mono">${esc(w.D.clientActions.toUpperCase())}</div>
    <h2>${esc(w.L.needFromYou)}</h2>
  </header>
  <div class="two-cols">
    <div class="card">
      <div class="block-label">${esc(w.D.clientRisks)}</div>
      ${risks ? `<ul class="rows">${risks}${more(doc.clientRisks.length - LIST_ROWS, w.lang)}</ul>` : `<p class="muted">${esc(w.D.noClientRisk)}</p>`}
    </div>
    <div class="card">
      <div class="block-label">${esc(w.D.decisions)}</div>
      ${decisions ? `<ul class="rows">${decisions}${more(doc.decisions.length - LIST_ROWS, w.lang)}</ul>` : `<p class="muted">${esc(w.D.noDecision)}</p>`}
    </div>
  </div>`;
}

function evolutionChart(points: readonly RiskDocEvolution[], w: Words) {
  const order: RiskLevel[] = ['LOW', 'MODERATE', 'HIGH', 'CRITICAL'];
  const total = (p: RiskDocEvolution) => order.reduce((n, l) => n + p.levelCounts[l], 0);
  const max = Math.max(1, ...points.map(total));
  const bars = points
    .map((p) => {
      const segments = order
        .filter((l) => p.levelCounts[l] > 0)
        .map((l) => `<span class="seg ${levelClass(l)}" style="height:${((p.levelCounts[l] / max) * 100).toFixed(2)}%"></span>`)
        .join('');
      return `<div class="bar-col"><div class="bar-total mono">${total(p)}</div><div class="bar-track">${segments}</div><div class="bar-label">${esc(p.label)}</div></div>`;
    })
    .join('');
  const legend = [...order].reverse().map((l) => `<span><i class="swatch ${levelClass(l)}"></i>${esc(LEVEL_LABELS[w.lang][l])}</span>`).join('');
  const last = points.at(-1);
  return `<div class="chart">
    <div class="bars">${bars}</div>
    <div class="chart-side">
      <div class="legend-col">${legend}</div>
      <div class="stat"><div class="stat-value mono">${last?.occurred ?? 0}</div><div class="muted small">${esc(w.L.occurred)}</div></div>
    </div>
  </div>`;
}

function evolutionPage(doc: Doc, w: Words) {
  const copil = doc.data.copil!;
  const byCode = new Map(doc.risks.map((r) => [r.code, r]));
  const codesOf = (t: RiskTrend) =>
    Object.keys(copil.trend)
      .filter((code) => copil.trend[code] === t && byCode.has(code))
      .sort(compareCodes)
      .map((code) => ({ code, title: byCode.get(code)!.title }));
  const blocks: { label: string; rows: { code: string; title: string }[] }[] = [
    { label: TREND_LABELS[w.lang].NEW, rows: codesOf('NEW') },
    { label: TREND_LABELS[w.lang].UP, rows: codesOf('UP') },
    { label: TREND_LABELS[w.lang].DOWN, rows: codesOf('DOWN') },
    { label: TREND_LABELS[w.lang].CLOSED, rows: copil.closed },
    { label: w.L.occurred, rows: occurredRisks(doc.risks).map((r) => ({ code: r.code, title: r.title })) },
  ];
  const moves = blocks
    .map(
      (b) => `<div class="move"><div class="move-label">${esc(b.label)} <span class="dim mono">${b.rows.length}</span></div>${
        b.rows.length
          ? `<ul class="plain-list">${b.rows
              .slice(0, 3)
              .map((r) => `<li><span class="mono code">${esc(r.code)}</span> ${esc(r.title)}</li>`)
              .join('')}${more(b.rows.length - 3, w.lang)}</ul>`
          : `<div class="dim small">${esc(w.D.noMove)}</div>`
      }</div>`,
    )
    .join('');
  const chart = copil.evolution.length >= 2;
  return `<header class="page-head">
    <div class="eyebrow mono">${esc(w.L.evolution.toUpperCase())}</div>
    <h2>${esc(copil.since ? w.D.since(copil.since.label) : w.D.firstCopil)}</h2>
  </header>
  <div class="${chart ? 'evolution-grid' : 'evolution-grid single'}">
    ${chart ? `<div class="card"><div class="block-label">${esc(w.L.evolution)}</div>${evolutionChart(copil.evolution, w)}</div>` : ''}
    <div class="card"><div class="block-label">${esc(w.D.moves)}</div><div class="moves">${moves}</div></div>
  </div>`;
}

function actionsPage(doc: Doc, w: Words) {
  const copil = doc.data.copil!;
  // Only actions of risks the client sees (or saw close since).
  const visible = new Set([...doc.risks.map((r) => r.code), ...copil.closed.map((r) => r.code)]);
  const list = (moves: ActionMove[], empty: string) => {
    const rows = moves.filter((m) => visible.has(m.code));
    return rows.length
      ? `<ul class="rows">${rows
          .slice(0, LIST_ROWS)
          .map(
            (m) =>
              `<li><span class="mono code">${esc(m.code)}</span><span class="li-body"><span class="row-title">${esc(m.text)}</span><span class="row-sub">${esc([ACTION_KIND_LABELS[w.lang][m.kind], dueText(m.dueDate, w)].filter(Boolean).join(' · '))}</span></span></li>`,
          )
          .join('')}${more(rows.length - LIST_ROWS, w.lang)}</ul>`
      : `<p class="muted">${esc(empty)}</p>`;
  };
  return `<header class="page-head">
    <div class="eyebrow mono">${esc(w.L.copil.toUpperCase())}</div>
    <h2>${esc(w.L.actionsSince)}</h2>
  </header>
  <div class="two-cols">
    <div class="card"><div class="block-label">${esc(w.D.actionsDone)}</div>${list(copil.actionsDone, w.D.noneDone)}</div>
    <div class="card card-warn"><div class="block-label">${esc(w.D.actionsLate)}</div>${list(copil.actionsLate, w.D.noneLate)}</div>
  </div>`;
}

function registerPage(doc: Doc, risks: RiskDocRisk[], first: boolean, w: Words) {
  const actionLine = (a: { text: string; kind: ActionKind; dueDate: string | null; done: boolean }) =>
    `<li class="${a.done ? 'done' : ''}">${esc(a.text)} <span class="dim">· ${esc([ACTION_KIND_LABELS[w.lang][a.kind], a.done ? w.L.done : dueText(a.dueDate, w)].filter(Boolean).join(' · '))}</span></li>`;
  const rows = risks
    .map((r) => {
      const why = [r.cause, r.consequence].filter((t) => t.trim()).join(' → ');
      return `<tr>
        <td class="mono code">${esc(r.code)}</td>
        <td><div class="row-title">${esc(r.title)}</div>${why ? `<div class="row-why">${esc(why)}</div>` : ''}</td>
        <td>${esc(CATEGORY_LABELS[w.lang][r.category])}<div class="dim small">${esc(STRATEGY_LABELS[w.lang][r.strategy])}</div></td>
        <td class="mono">${r.probability} · ${r.impact}</td>
        <td>${levelPill(levelOfRisk(r), w.lang)}<div class="dim small">${esc(STATUS_LABELS[w.lang][r.status])}</div>${trendTag(r.code, doc, w)}</td>
        <td class="owner">${esc(formatOwner(r.owner, r.ownerName, w.lang))}</td>
        <td>${r.actions.length ? `<ul class="actions">${r.actions.slice(0, 2).map(actionLine).join('')}${r.actions.length > 2 ? `<li class="dim">+${r.actions.length - 2}</li>` : ''}</ul>` : ''}</td>
        <td class="small">${r.reviewedAt ? esc(formatRiskDate(r.reviewedAt, w.lang)) : `<span class="dim">${esc(w.D.notReviewed)}</span>`}</td>
      </tr>`;
    })
    .join('');
  return `<header class="page-head">
    <div class="eyebrow mono">${esc(w.D.annex.toUpperCase())}</div>
    ${first ? `<h2>${esc(w.L.register)}</h2>` : `<h2 class="h2-small">${esc(w.L.register)} <span class="dim">(${esc(w.D.continued)})</span></h2>`}
  </header>
  <table class="list-table register">
    <thead><tr><th>${esc(w.L.code)}</th><th>${esc(w.D.risk)}</th><th>${esc(w.L.category)}</th><th>${esc(w.D.score)}</th><th>${esc(w.L.level)}</th><th>${esc(w.L.owner)}</th><th>${esc(w.L.actions)}</th><th>${esc(w.L.lastReview)}</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>`;
}

export function renderRiskMapHtml(data: RiskDocData, assets: RiskDocAssets): string {
  const w: Words = { L: RISK_LABELS[data.language], D: DOC_LABELS[data.language], lang: data.language };
  // The renderer filters again: drafts, internal and closed risks never reach the client.
  const risks = forClient(data.risks).filter((r) => r.status !== 'CLOSED');
  const live = sortRisks(risks.filter((r) => isLiveRisk(r.status)));
  const byCode = [...live].sort((a, b) => compareCodes(a.code, b.code));
  const doc: Doc = {
    data,
    risks,
    live,
    clientRisks: live.filter((r) => r.owner === CLIENT_OWNER),
    decisions: byCode.flatMap((r) => r.actions.filter((a) => a.kind === 'DECISION' && !a.done).map((a) => ({ code: r.code, text: a.text, due: a.dueDate }))),
  };
  const register = paginateRegister(risks);
  const bodies: { html: string; cls: string }[] = [
    { html: cover(doc, assets, w), cls: 'cover' },
    { html: scalesPage(w), cls: 'scales-page' },
    { html: heatPage(doc, w), cls: 'heat-page' },
    { html: clientPage(doc, w), cls: 'client-page' },
    ...(data.copil
      ? [
          { html: evolutionPage(doc, w), cls: 'evolution-page' },
          { html: actionsPage(doc, w), cls: 'actions-page' },
        ]
      : []),
    ...register.map((page, i) => ({ html: registerPage(doc, page, i === 0, w), cls: 'register-page' })),
  ];
  const label = riskDocLabel(data.mode, data.date, data.language);
  const frame = { projectName: data.project.name, accent: data.project.accent, logo: assets.logo, footerLabel: `${w.L.riskMap} · ${label}` };
  const pages = bodies.map((b, i) => framePage(frame, b.html, i + 1, bodies.length, b.cls)).join('\n');
  return frameDocument({ language: data.language, title: `${data.project.name} · ${w.L.riskMap} · ${label}`, styles: `${frameStyles(data.project.accent, assets.fonts)}${levelStyles()}${styles()}`, pages });
}

function styles() {
  return `.cover-top { display: flex; justify-content: space-between; align-items: center; }
.cover-main { flex: 1; display: grid; grid-template-columns: 1.3fr 1fr; gap: 14mm; align-items: center; }
.subtitle { font-size: 14pt; font-weight: 500; margin-bottom: 1.5mm; }
.kpis { display: grid; grid-template-columns: 1fr 1fr; gap: 4mm; }
.kpi { padding: 5mm 5.5mm; border: 1px solid var(--line); border-radius: 4mm; background: color-mix(in srgb, var(--panel) 85%, transparent); }
.kpi-value { font-size: 26pt; font-weight: 600; letter-spacing: -0.03em; line-height: 1.1; }
.kpi-label { color: var(--muted); font-size: 8.5pt; margin-top: 1mm; }
.cover-bottom { display: flex; gap: 3mm; align-items: center; color: var(--muted); font-size: 9pt; }
.cover-bottom strong { color: var(--text); font-weight: 500; }
.page-head { margin-bottom: 6mm; }
.card { border: 1px solid var(--line); background: var(--panel); border-radius: 4mm; padding: 4.5mm 5mm; min-width: 0; overflow: hidden; }
.card-warn { border-color: color-mix(in srgb, var(--warn) 30%, transparent); background: color-mix(in srgb, var(--warn) 6%, var(--panel)); }
.card-warn .block-label { color: var(--warn); }
.block-label { font-size: 7.5pt; letter-spacing: 0.14em; text-transform: uppercase; color: var(--subtle); margin: 0 0 2.5mm; }
.block-label .normal { text-transform: none; letter-spacing: 0; }
.code { color: var(--muted); white-space: nowrap; }
.row-title { font-weight: 500; font-size: 9pt; line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.row-sub { display: block; color: var(--muted); font-size: 8pt; line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.trend { display: block; margin-top: 0.8mm; font-size: 7pt; color: var(--muted); }
.trend-new, .trend-up { color: var(--warn); }
.trend-down, .trend-closed { color: #3fb27f; }
.trend-occurred { color: #e5484d; }
.scales { display: grid; gap: 4mm; grid-template-rows: auto 1fr; flex: 1; min-height: 0; }
.scales-bottom { display: grid; grid-template-columns: 1fr 1.2fr; gap: 4mm; }
table.grid-table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 8.5pt; }
.grid-table th, .grid-table td { text-align: left; padding: 1.8mm 2.5mm 1.8mm 0; border-bottom: 1px solid var(--line); vertical-align: top; line-height: 1.35; }
.grid-table thead th { font-weight: 500; color: var(--subtle); font-size: 7.5pt; }
.grid-table tbody th { font-weight: 600; width: 34mm; white-space: nowrap; }
.grid-table tr:last-child th, .grid-table tr:last-child td { border-bottom: 0; }
.score { display: inline-block; width: 5mm; color: var(--accent-text); }
table.level-grid { border-collapse: separate; border-spacing: 1mm; table-layout: fixed; width: 100%; font-size: 8pt; margin: -1mm; }
.level-grid td[class^="lvl-"] { height: 9mm; text-align: center; border-radius: 1.4mm; color: color-mix(in srgb, var(--lvl) 60%, white); background: color-mix(in srgb, var(--lvl) 22%, var(--panel)); border: 1px solid color-mix(in srgb, var(--lvl) 42%, transparent); }
.level-grid th { width: 8mm; font-weight: 500; color: var(--muted); }
.level-grid caption { caption-side: bottom; text-align: left; padding: 2mm 0 0 1mm; font-size: 7pt; }
.level-grid tfoot th { width: auto; }
.heat-grid { display: grid; grid-template-columns: 112mm minmax(0, 1fr); gap: 8mm; flex: 1; min-height: 0; align-items: start; }
.heat-stack { display: grid; gap: 5mm; }
.occurred-line { font-size: 8.5pt; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.occurred-line .block-label { display: inline; margin-right: 2mm; }
table.list-table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 8.5pt; }
.list-table th { text-align: left; font-weight: 500; color: var(--subtle); font-size: 7pt; letter-spacing: 0.08em; text-transform: uppercase; padding: 0 2.5mm 2mm 0; border-bottom: 1px solid var(--line); }
.list-table td { padding: 1.8mm 2.5mm 1.8mm 0; border-bottom: 1px solid var(--line); vertical-align: top; overflow: hidden; }
.list-table tr:last-child td { border-bottom: 0; }
.top-table th:nth-child(1) { width: 12mm; }
.top-table th:nth-child(3) { width: 25mm; }
.top-table th:nth-child(4) { width: 34mm; }
.top-table td { height: 12.5mm; }
.owner { font-size: 8pt; color: var(--muted); line-height: 1.3; }
.two-cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 6mm; flex: 1; min-height: 0; align-items: start; }
ul.rows { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 2mm; }
ul.rows li { display: flex; gap: 3mm; align-items: center; padding-bottom: 2mm; border-bottom: 1px solid var(--line); min-height: 9mm; }
ul.rows li:last-child { border-bottom: 0; padding-bottom: 0; }
.li-body { flex: 1; min-width: 0; display: flex; flex-direction: column; }
ul.rows li.more { min-height: 0; }
ul.plain-list { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 1mm; font-size: 8.5pt; }
ul.plain-list li { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.evolution-grid { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); gap: 6mm; flex: 1; min-height: 0; align-items: start; }
.evolution-grid.single { grid-template-columns: minmax(0, 1fr); }
.chart { display: grid; grid-template-columns: 1fr 34mm; gap: 5mm; }
.bars { display: flex; gap: 3mm; align-items: flex-end; height: 100mm; }
.bar-col { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: center; height: 100%; }
.bar-total { font-size: 8pt; color: var(--muted); margin-bottom: 1mm; }
.bar-track { flex: 1; width: 70%; display: flex; flex-direction: column-reverse; justify-content: flex-start; }
.seg { display: block; width: 100%; background: var(--lvl); }
.seg:first-child { border-radius: 0 0 1mm 1mm; }
.seg:last-child { border-top-left-radius: 1mm; border-top-right-radius: 1mm; }
.bar-label { height: 9mm; margin-top: 1.5mm; font-size: 7pt; color: var(--muted); text-align: center; line-height: 1.25; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.chart-side { display: flex; flex-direction: column; justify-content: space-between; }
.legend-col { display: grid; gap: 1.8mm; font-size: 8pt; color: var(--muted); }
.legend-col span { display: flex; align-items: center; gap: 2mm; }
.swatch { width: 3mm; height: 3mm; border-radius: 0.8mm; background: var(--lvl); display: inline-block; }
.stat-value { font-size: 22pt; color: #e5484d; line-height: 1.1; }
.moves { display: grid; grid-template-columns: minmax(0, 1fr); gap: 3.5mm; }
.move-label { font-weight: 600; font-size: 9pt; margin-bottom: 1mm; }
.register th:nth-child(1) { width: 13mm; }
.register th:nth-child(3) { width: 26mm; }
.register th:nth-child(4) { width: 12mm; }
.register th:nth-child(5) { width: 28mm; }
.register th:nth-child(6) { width: 32mm; }
.register th:nth-child(7) { width: 58mm; }
.register th:nth-child(8) { width: 20mm; }
.register td { height: 16mm; font-size: 8pt; }
.row-why { color: var(--muted); font-size: 7.5pt; line-height: 1.3; margin-top: 0.5mm; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
ul.actions { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.8mm; font-size: 7.5pt; line-height: 1.3; }
ul.actions li { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
ul.actions li.done { color: var(--muted); }
`;
}
