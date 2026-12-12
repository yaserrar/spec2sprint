import { describe, expect, it } from 'vitest';
import type { SnapshotKind } from '~/schemas/risks';
import type { SnapshotRisk } from '~/types';
import { buildRiskDoc, paginateRegister, REGISTER_ROWS, renderRiskMapHtml, riskDocFileName, riskDocKey, riskDocLabel, type RiskDocInput, type RiskDocRisk } from './risk-html';

const assets = { fonts: { inter400: 'AA', inter500: 'AA', inter600: 'AA', inter700: 'AA', mono400: 'AA', mono500: 'AA' }, logo: null };

const risk = (code: string, over: Partial<RiskDocRisk> = {}): RiskDocRisk => ({
  code,
  title: `Risk ${code}`,
  category: 'INTEGRATION',
  cause: 'The payment sandbox is undocumented',
  consequence: 'go-live may slip',
  probability: 3,
  impact: 3,
  residualProbability: 2,
  residualImpact: 2,
  status: 'OPEN',
  strategy: 'REDUCE',
  owner: 'backend',
  ownerName: '',
  clientVisible: true,
  reviewedAt: '2026-12-01T09:00:00.000Z',
  actions: [{ text: `Spike for ${code}`, kind: 'SPIKE', dueDate: '2026-12-20', done: false }],
  ...over,
});

const snapshot = (kind: SnapshotKind, date: string, risks: SnapshotRisk[], sprintIndex = 0) => ({ kind, key: kind === 'COPIL' ? `COPIL:${date}` : kind === 'SPRINT' ? `SPRINT:${sprintIndex}` : 'KICKOFF', date, risks });

const input = (over: Partial<RiskDocInput> = {}): RiskDocInput => ({
  language: 'fr',
  mode: 'kickoff',
  date: '2026-12-12',
  project: { name: 'Atlas Clinic', client: 'Clinique Atlas', accent: '#e4572e' },
  risks: [risk('R-01', { probability: 4, impact: 4 }), risk('R-02', { owner: 'client', actions: [{ text: 'Send the API keys', kind: 'TASK', dueDate: null, done: false }] }), risk('R-03', { actions: [{ text: 'Pick the SMS provider', kind: 'DECISION', dueDate: '2027-01-05', done: false }] })],
  snapshots: [],
  generatedAt: '2026-12-12T10:00:00.000Z',
  ...over,
});

const render = (over: Partial<RiskDocInput> = {}) => renderRiskMapHtml(buildRiskDoc(input(over)), assets);
const pages = (html: string) => html.match(/<section class="page/g)?.length ?? 0;
const pageOf = (html: string, cls: string) => {
  const start = html.indexOf(`<section class="page ${cls}">`);
  return start < 0 ? null : html.slice(start, html.indexOf('</section>', start));
};

describe('the risk map client document', () => {
  it('escapes every value', () => {
    const hostile = '<img src=x onerror=alert(1)>';
    const html = render({
      project: { name: hostile, client: hostile, accent: '#e4572e' },
      risks: [risk('R-01', { title: hostile, cause: hostile, consequence: hostile, ownerName: hostile, owner: 'client', actions: [{ text: hostile, kind: 'DECISION', dueDate: null, done: false }] })],
    });
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('never draws drafts, internal or closed risks', () => {
    const html = render({
      risks: [risk('R-01'), risk('R-02', { status: 'DRAFT', title: 'Secret draft' }), risk('R-03', { clientVisible: false, title: 'Internal bus factor' }), risk('R-04', { status: 'CLOSED', title: 'Closed long ago' })],
    });
    expect(html).toContain('Risk R-01');
    expect(html).not.toContain('Secret draft');
    expect(html).not.toContain('Internal bus factor');
    expect(html).not.toContain('Closed long ago');
    // The renderer filters again, even when given data it shouldn't get.
    const data = buildRiskDoc(input());
    const leaked = renderRiskMapHtml({ ...data, risks: [...data.risks, risk('R-09', { status: 'DRAFT', title: 'Leaked draft' }), risk('R-10', { clientVisible: false, title: 'Leaked internal' })] }, assets);
    expect(leaked).not.toContain('Leaked draft');
    expect(leaked).not.toContain('Leaked internal');
  });

  it('prints the rating scales: probability and impact anchors and the level grid', () => {
    const scales = pageOf(render(), 'scales-page')!;
    expect(scales).toContain('Échelles de cotation');
    for (const word of ['Peu probable', 'Très probable', '10–40 %', 'Mineur', 'Grave', '≤ 2 semaines (10 jours)', 'Infraction réglementaire, données client exposées']) expect(scales).toContain(word);
    expect(scales.match(/<td class="lvl-/g)).toHaveLength(16);
    // P1 × I4 is High, not Low.
    expect(scales).toMatch(/<th scope="row" class="mono">1<\/th><td class="lvl-low">Faible<\/td><td class="lvl-low">Faible<\/td><td class="lvl-low">Faible<\/td><td class="lvl-high">Élevé<\/td>/);
    const en = pageOf(render({ language: 'en' }), 'scales-page')!;
    expect(en).toContain('Rating scales');
    expect(en).toContain('Severe');
  });

  it('draws both heat maps and the main risks with porteur and action', () => {
    const heat = pageOf(render({ risks: [risk('R-01', { ownerName: 'Karim B.' }), risk('R-02', { status: 'OCCURRED', title: 'Sandbox down' })] }), 'heat-page')!;
    expect(heat.match(/<table class="heat heat-md"/g)).toHaveLength(2);
    expect(heat).toContain('Criticité actuelle');
    expect(heat).toContain('Criticité visée après actions');
    expect(heat).toContain('Développeur back-end (Karim B.)');
    expect(heat).toContain('Spike for R-01');
    expect(heat).toContain('Risques avérés');
    expect(heat).toContain('Sandbox down');
  });

  it('lists only client-owned risks and decisions on the client page', () => {
    const client = pageOf(render(), 'client-page')!;
    expect(client).toContain('Actions attendues côté client');
    expect(client).toContain('R-02');
    expect(client).toContain('Send the API keys');
    expect(client).toContain('Pick the SMS provider');
    expect(client).toContain('échéance 05/01/2027');
    expect(client).not.toContain('Risk R-01');
    expect(client).not.toContain('Spike for R-01');
    const empty = pageOf(render({ language: 'en', risks: [risk('R-01')] }), 'client-page')!;
    expect(empty).toContain('No open risk is owned by the client.');
    expect(empty).toContain('No decision pending.');
  });

  it('paginates the register by code, a fixed number of rows per page', () => {
    const many = Array.from({ length: REGISTER_ROWS * 2 + 1 }, (_, i) => risk(`R-${String(i + 1).padStart(2, '0')}`)).reverse();
    expect(paginateRegister(many).map((p) => p.length)).toEqual([REGISTER_ROWS, REGISTER_ROWS, 1]);
    expect(paginateRegister(many)[0]![0]!.code).toBe('R-01');
    const html = render({ risks: many });
    expect(html.match(/<section class="page register-page">/g)).toHaveLength(3);
    expect(html).toContain('Registre des risques <span class="dim">(suite)</span>');
    expect(html).toContain('Dernière revue');
    expect(html).toContain('01/12/2026');
    // Kickoff: cover, scales, heat map, client page, then the register.
    expect(pages(html)).toBe(7);
  });

  it('labels the footer and the cover by mode', () => {
    const kickoff = render();
    expect(kickoff).toContain('Cartographie des risques · Réunion de lancement');
    expect(kickoff).toContain('Préparé pour <strong>Clinique Atlas</strong>');
    const copil = render({ mode: 'copil', date: '2027-01-12' });
    expect(copil).toContain('Cartographie des risques · COPIL du 12/01/2027');
    expect(copil).toContain('Comité de pilotage (COPIL du 12/01/2027)');
    expect(render({ mode: 'copil', date: '2027-01-12', language: 'en' })).toContain('Steering committee (12 Jan 2027)');
    expect(riskDocLabel('copil', '2027-01-12', 'en')).toBe('Steering committee, 12 Jan 2027');
    expect(riskDocKey('copil', '2027-01-12')).toBe('COPIL:2027-01-12');
    expect(riskDocKey('kickoff', '2027-01-12')).toBe('KICKOFF');
    expect(riskDocFileName('Atlas Clinic', 'copil', '2027-01-12', 'fr')).toBe('atlas-clinic-cartographie-des-risques-copil-2027-01-12.pdf');
    expect(riskDocFileName('Atlas Clinic', 'kickoff', '2027-01-12', 'en')).toBe('atlas-clinic-risk-map-kickoff.pdf');
  });
});

describe('kickoff vs COPIL', () => {
  const kickoff = snapshot('KICKOFF', '2026-11-30', [risk('R-01'), risk('R-02', { owner: 'client' }), risk('R-04')]);
  const sprint = snapshot('SPRINT', '2026-12-20', [risk('R-01', { probability: 4, impact: 4 }), risk('R-02'), risk('R-04')]);
  const firstCopil = snapshot('COPIL', '2027-01-05', [risk('R-01', { probability: 1, impact: 1 }), risk('R-02'), risk('R-04')]);
  const now = [
    risk('R-01', { probability: 2, impact: 2, actions: [{ text: 'Spike for R-01', kind: 'SPIKE', dueDate: '2026-12-20', done: true }] }),
    risk('R-02', { actions: [{ text: 'Late one', kind: 'TASK', dueDate: '2027-01-02', done: false }] }),
    risk('R-03'),
    risk('R-04', { status: 'CLOSED', title: 'Closed since' }),
    risk('R-05', { status: 'OCCURRED', title: 'It happened' }),
  ];

  it('kickoff has no evolution or actions-since pages', () => {
    const html = render({ risks: now, snapshots: [kickoff] });
    expect(pageOf(html, 'evolution-page')).toBeNull();
    expect(pageOf(html, 'actions-page')).toBeNull();
    expect(buildRiskDoc(input({ risks: now })).copil).toBeNull();
  });

  it('a COPIL compares against the previous COPIL, not the sprint snapshots in between', () => {
    const doc = buildRiskDoc(input({ mode: 'copil', date: '2027-01-12', risks: now, snapshots: [kickoff, sprint, firstCopil] }));
    expect(doc.copil!.since).toEqual({ label: 'COPIL du 05/01/2027', date: '2027-01-05' });
    // R-01 went from P1 I1 (the COPIL) to P2 I2: up; against the sprint (P4 I4) it would be down.
    expect(doc.copil!.trend['R-01']).toBe('UP');
    expect(doc.copil!.trend['R-03']).toBe('NEW');
    expect(doc.copil!.closed).toEqual([{ code: 'R-04', title: 'Closed since' }]);
    expect(doc.copil!.actionsDone.map((a) => a.text)).toEqual(['Spike for R-01']);
    expect(doc.copil!.actionsLate.map((a) => a.text)).toEqual(['Late one', 'Spike for R-03']);
    expect(doc.copil!.evolution.map((e) => e.label)).toEqual(['Réunion de lancement', 'Sprint 1', 'COPIL du 05/01/2027', 'COPIL du 12/01/2027']);
    // Closed risks leave the register, but show in "closed since".
    expect(doc.risks.map((r) => r.code)).toEqual(['R-01', 'R-02', 'R-03', 'R-05']);
  });

  it('names every snapshot in the document’s language, whatever language it was stored in', () => {
    const doc = buildRiskDoc(input({ language: 'en', mode: 'copil', date: '2027-01-12', risks: now, snapshots: [kickoff, sprint, firstCopil] }));
    expect(doc.copil!.since).toEqual({ label: 'Steering committee, 5 Jan 2027', date: '2027-01-05' });
    expect(doc.copil!.evolution.map((e) => e.label)).toEqual(['Kickoff meeting', 'Sprint 1', 'Steering committee, 5 Jan 2027', 'Steering committee, 12 Jan 2027']);
  });

  it('the first COPIL compares against the kickoff, and replaces its own snapshot when generated again', () => {
    const doc = buildRiskDoc(input({ mode: 'copil', date: '2027-01-05', risks: now, snapshots: [kickoff, sprint, firstCopil] }));
    expect(doc.copil!.since?.label).toBe('Réunion de lancement');
    expect(doc.copil!.evolution.map((e) => e.label)).toEqual(['Réunion de lancement', 'Sprint 1', 'COPIL du 05/01/2027']);
    const alone = buildRiskDoc(input({ mode: 'copil', date: '2027-01-05', risks: now }));
    expect(alone.copil!.since).toBeNull();
    expect(alone.copil!.trend).toEqual({});
  });

  it('draws the evolution chart from 2 snapshots, the moves and the actions since', () => {
    const html = render({ mode: 'copil', date: '2027-01-12', risks: now, snapshots: [kickoff, sprint, firstCopil] });
    const evolution = pageOf(html, 'evolution-page')!;
    expect(evolution).toContain('Depuis : COPIL du 05/01/2027');
    expect(evolution.match(/<div class="bar-col">/g)).toHaveLength(4);
    expect(evolution).toContain('Closed since');
    expect(evolution).toContain('It happened');
    const actions = pageOf(html, 'actions-page')!;
    expect(actions).toContain('Actions réalisées / en retard depuis le dernier COPIL');
    expect(actions).toContain('Spike for R-01');
    expect(actions).toContain('Late one');
    expect(actions).toContain('Étude technique (spike)');
    // In the register, the trend against the last COPIL.
    expect(pageOf(html, 'register-page')).toContain('<span class="trend trend-up">En hausse</span>');
    // Without an earlier snapshot there is no chart, and the page says why.
    const first = pageOf(render({ mode: 'copil', date: '2027-01-12', risks: now }), 'evolution-page')!;
    expect(first).not.toContain('bar-col');
    expect(first).toContain('Premier comité : pas encore d’évolution à comparer.');
  });

  it('leaves internal risks out of the trend, the chart and the actions', () => {
    const internal = risk('R-08', { clientVisible: false, title: 'Bus factor', actions: [{ text: 'Write a runbook', kind: 'TASK', dueDate: '2027-01-01', done: false }] });
    const doc = buildRiskDoc(input({ mode: 'copil', date: '2027-01-12', risks: [...now, internal], snapshots: [kickoff, firstCopil] }));
    expect(doc.copil!.trend['R-08']).toBeUndefined();
    expect(doc.copil!.evolution.at(-1)!.levelCounts).toEqual({ LOW: 0, MODERATE: 1, HIGH: 2, CRITICAL: 0 });
    const html = renderRiskMapHtml(doc, assets);
    expect(html).not.toContain('Write a runbook');
    expect(html).not.toContain('Bus factor');
  });
});
