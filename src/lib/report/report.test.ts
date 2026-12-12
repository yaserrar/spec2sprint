import { describe, expect, it } from 'vitest';
import type { SnapshotRisk } from '~/types';
import { accentOf, formatDay, paginateDelivered, type ReportData, type ReportItem, type StoredReportData } from './report-data';
import { esc, renderReportHtml, safeUrl, TESTS_PAGE } from './report-html';
import { autoIncludeRisks, reportRisks } from './report-risks';

const item = (epic: string, n: number, over: Partial<ReportItem> = {}): ReportItem => ({
  title: `${epic} ${n}`,
  type: 'STORY',
  points: 3,
  epic,
  codes: ['F-01'],
  description: 'Does a thing.',
  jiraKey: null,
  tests: null,
  ...over,
});
const assets = { fonts: { inter400: 'AA', inter500: 'AA', inter600: 'AA', inter700: 'AA', mono400: 'AA', mono500: 'AA' }, logo: null, qr: { demo: '<svg></svg>', staging: null } };
const data = (over: Partial<ReportData> = {}): ReportData => ({
  language: 'fr',
  project: { name: 'Askipay', client: 'Fateh', accent: '#3f74f2' },
  sprint: { number: 3, total: 9, name: 'Tokens', goal: 'Les tokens sont réservés.', start: '2026-12-07', end: '2026-12-13' },
  summary: { headline: 'Le cœur du produit fonctionne', summary: 'Réservation puis débit.', highlights: ['Réserver des tokens'] },
  delivered: [item('Tokens', 1), item('Tokens', 2, { type: 'TASK' })],
  carried: [],
  next: null,
  stats: { deliveredPoints: 6, deliveredItems: 2, plannedItems: 2, projectPoints: 100, projectDonePoints: 30 },
  access: { demoUrl: null, stagingUrl: null, accounts: [], links: [] },
  notes: '',
  knownIssues: '',
  source: 'manual',
  generatedAt: '2026-12-13T18:00:00.000Z',
  tested: null,
  exit: null,
  dod: null,
  risks: null,
  ...over,
});
const pages = (html: string) => html.match(/<section class="page/g)?.length ?? 0;

describe('report pages', () => {
  it('splits the delivered work into pages, continuing an epic that doesn’t fit', () => {
    const items = [...Array.from({ length: 6 }, (_, i) => item('A', i)), ...Array.from({ length: 9 }, (_, i) => item('B', i))];
    const result = paginateDelivered(items, { available: 100, epicTitle: 10, row: 28, cardGap: 3, groupGap: 4 });
    expect(result.map((page) => page.map((g) => `${g.epic}${g.continued ? '+' : ''}:${g.items.length}`))).toEqual([['A:6'], ['B:6'], ['B+:3']]);
    // Two small epics share a page.
    expect(paginateDelivered([item('A', 1), item('B', 1), item('C', 1)]).length).toBe(1);
  });

  it('draws a cover, a summary, the delivered work and what’s next; the access page only with something in it', () => {
    expect(pages(renderReportHtml(data(), assets))).toBe(4);
    const html = renderReportHtml(data({ access: { demoUrl: 'https://loom.com/share/x', stagingUrl: null, accounts: [{ label: 'Expert', login: 'a@b.c', password: 'P@ss', note: '' }], links: [] } }), assets);
    expect(pages(html)).toBe(5);
    expect(html).toContain('P@ss');
    expect(html).toContain('loom.com/share/x');
  });

  it('escapes every text and keeps links to http(s)', () => {
    const html = renderReportHtml(data({ notes: '<script>alert(1)</script>', access: { demoUrl: 'javascript:alert(1)', stagingUrl: null, accounts: [], links: [{ label: 'x', url: 'javascript:alert(2)' }] } }), assets);
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('javascript:');
    expect(esc(`<a href="x">'`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;');
    expect(safeUrl('https://ok.dev/a')).toBe('https://ok.dev/a');
    expect(safeUrl('ftp://nope')).toBeNull();
  });

  // test-plan spec §4: the page frame moved to frame.ts; these files must stay byte-identical.
  it('renders byte-identical HTML (golden files)', async () => {
    await expect(renderReportHtml(data(), assets)).toMatchFileSnapshot('./__snapshots__/report-basic.golden.html');
    const full = data({
      language: 'en',
      project: { name: 'Atlas Clinic', client: null, accent: '#e4572e' },
      sprint: { number: 2, total: 6, name: '', goal: '', start: '2026-12-14', end: '2026-12-25' },
      summary: null,
      delivered: [item('Booking', 1, { codes: ['F-10', 'F-11', 'F-12', 'F-13', 'F-14', 'F-15'], jiraKey: 'SCRUM-31' }), item('Booking', 2, { type: 'TASK', description: '' }), item('Payments', 1, { codes: [] })],
      carried: [item('Payments', 2)],
      next: { number: 3, name: 'Payments', goal: 'Patients pay online.', start: '2026-12-28', end: '2027-01-08', items: Array.from({ length: 11 }, (_, i) => item('Payments', i + 3)) },
      access: {
        demoUrl: 'https://loom.com/share/demo',
        stagingUrl: 'https://staging.atlas.dev/',
        accounts: [{ label: 'Doctor', login: 'doc@atlas.dev', password: 'S3cret!', note: 'Full rights' }],
        links: [{ label: '', url: 'https://docs.atlas.dev' }],
      },
      notes: 'First paragraph.\n\nSecond <b>paragraph</b>.',
      knownIssues: 'Slow search on big agendas.',
      source: 'jira',
    });
    await expect(renderReportHtml(full, { ...assets, logo: 'data:image/png;base64,AAAA', qr: { demo: '<svg id="d"></svg>', staging: '<svg id="s"></svg>' } })).toMatchFileSnapshot('./__snapshots__/report-full.golden.html');
  });

  it('uses the project name when there is no logo, and the language for labels and dates', () => {
    expect(renderReportHtml(data(), assets)).toContain('class="monogram">A<');
    expect(renderReportHtml(data({ language: 'en' }), assets)).toContain('WHAT WAS DELIVERED');
    expect(formatDay('2026-12-07', 'fr')).toBe('7 déc. 2026');
    expect(accentOf('#ABCDEF')).toBe('#abcdef');
    expect(accentOf('red')).toBe('#3f74f2');
  });
});

// ─── Tests and risks (test-plan spec §3.5, §3.8) ────────────────────────────

const risk = (code: string, over: Partial<SnapshotRisk> = {}): SnapshotRisk => ({
  code,
  title: `Risk ${code}`,
  category: 'TECHNICAL',
  probability: 3,
  impact: 3,
  residualProbability: null,
  residualImpact: null,
  status: 'OPEN',
  owner: 'project-lead',
  ownerName: '',
  clientVisible: true,
  reviewedAt: '2026-12-01T10:00:00.000Z',
  actions: [],
  ...over,
});

const failedCase = (n: number) => ({ code: `TC-${String(n).padStart(3, '0')}`, title: `Case ${n}`, result: n % 2 ? ('FAILED' as const) : ('BLOCKED' as const), defectKey: n % 3 ? `SCRUM-${n}` : null });

const tested = (failed: number): ReportData['tested'] => ({ total: 20, passed: 20 - failed, failed: Math.ceil(failed / 2), blocked: Math.floor(failed / 2), notRun: 0, failedCases: Array.from({ length: failed }, (_, i) => failedCase(i + 1)) });

const exit: NonNullable<ReportData['exit']> = [
  { key: 'HIGH_RUN', met: true, count: 0 },
  { key: 'NO_HIGH_FAILED', met: false, count: 1 },
  { key: 'BLOCKED_MAX', met: false, count: 5 },
  { key: 'MUST_WRITTEN', met: true, count: 0 },
];

const pageOf = (html: string, cls: string) => {
  const start = html.indexOf(`<section class="page ${cls}">`);
  return start < 0 ? null : html.slice(start, html.indexOf('</section>', start));
};

describe('the tested line, the item badge and the tests page', () => {
  const withTests = () =>
    data({
      delivered: [item('Tokens', 1, { tests: { passed: 4, total: 4 } }), item('Tokens', 2, { type: 'TASK', tests: { passed: 1, total: 3 } }), item('Tokens', 3)],
      tested: tested(10),
      exit,
      dod: Array.from({ length: 17 }, (_, i) => `Done rule ${i + 1}`),
    });

  it('adds a third mini-stat only when something was tested', () => {
    const html = renderReportHtml(withTests(), assets);
    expect(html).toContain('<div class="mini-stats mini-stats-3">');
    expect(html).toContain('>10/20</div><div class="muted small">Tests réussis<');
    const plain = renderReportHtml(data(), assets);
    expect(plain).toContain('<div class="mini-stats">');
    expect(plain).not.toContain('Tests réussis');
  });

  it('puts the badge inside .item-top, and none on an item without reviewed cases', () => {
    const html = renderReportHtml(withTests(), assets);
    const tops = html.match(/<div class="item-top">.*?<\/div>/g) ?? [];
    expect(tops).toHaveLength(3);
    expect(tops[0]).toContain('<span class="chip chip-tests tests-ok mono">Tests 4/4</span>');
    expect(tops[1]).toContain('tests-short mono">Tests 1/3</span>');
    expect(tops[2]).not.toContain('chip-tests');
  });

  it('draws the tests page after the delivered pages with every block at its maximum', () => {
    const html = renderReportHtml(withTests(), assets);
    expect(pages(html)).toBe(5);
    expect(html.indexOf('<section class="page tests-page">')).toBeGreaterThan(html.indexOf('CE QUI A ÉTÉ LIVRÉ'));
    expect(html.indexOf('<section class="page tests-page">')).toBeLessThan(html.indexOf('ET ENSUITE'));
    const page = pageOf(html, 'tests-page')!;
    expect(page).toContain('Tests réussis 10/20');
    expect(page.match(/<li class="(met|not-met)">/g)).toHaveLength(4);
    expect(page).toContain('Aucun cas de priorité haute en échec');
    expect(page).toContain('Non atteint <span class="mono">· 5</span>');
    // 8 failed or blocked rows, then "and 2 more", with their defect keys.
    expect(page.match(/class="chip result-/g)).toHaveLength(TESTS_PAGE.failedRows);
    expect(page).toContain('et 2 autres');
    expect(page).toContain('SCRUM-1<');
    expect(page).not.toContain('TC-009');
    // The Definition of Done: at most 15 entries.
    expect(page.match(/<li><span class="check"><\/span>/g)).toHaveLength(TESTS_PAGE.dodEntries);
    expect(page).toContain('Done rule 15');
    expect(page).not.toContain('Done rule 16');
  });

  it('says so when nothing failed, and leaves the page out without tests', () => {
    const html = renderReportHtml(data({ tested: tested(0), exit, dod: ['Code reviewed'] }), assets);
    expect(pageOf(html, 'tests-page')).toContain('Aucun test en échec ni bloqué.');
    expect(renderReportHtml(data({ language: 'en', tested: tested(0), exit, dod: [] }), assets)).toContain('No failed or blocked test.');
    expect(pageOf(renderReportHtml(data(), assets), 'tests-page')).toBeNull();
  });

  it('escapes test titles, defect keys and the Definition of Done', () => {
    const html = renderReportHtml(
      data({ tested: { total: 1, passed: 0, failed: 1, blocked: 0, notRun: 0, failedCases: [{ code: 'TC-001', title: '<img src=x onerror=alert(1)>', result: 'FAILED', defectKey: '<b>' }] }, exit, dod: ['<script>x</script>'] }),
      assets,
    );
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<script>x');
    expect(html).not.toContain('<b>');
  });
});

describe('the risk page', () => {
  const page = (over: Partial<ReportData> = {}) => {
    const risks = reportRisks({
      include: null,
      risks: [
        risk('R-01', { probability: 4, impact: 4, owner: 'backend', ownerName: 'Karim B.', actions: [{ text: 'Pair on payments', kind: 'TASK', dueDate: null, done: false }] }),
        risk('R-02', { owner: 'client', actions: [{ text: 'Send the API access', kind: 'TASK', dueDate: '2026-12-20', done: false }] }),
        risk('R-03', { status: 'OCCURRED', title: 'Sandbox down' }),
      ],
      previous: { label: 'Réunion de lancement', risks: [risk('R-02', { probability: 2 })] },
      date: '2026-12-13',
      language: 'fr',
    });
    return data({ risks, ...over });
  };

  it('comes after the summary, with the heat map, moves, main risks, decisions and occurred risks', () => {
    const html = renderReportHtml(page(), assets);
    expect(pages(html)).toBe(5);
    const body = pageOf(html, 'risks-page')!;
    expect(html.indexOf('<section class="page risks-page">')).toBeGreaterThan(html.indexOf('EN RÉSUMÉ'));
    expect(html.indexOf('<section class="page risks-page">')).toBeLessThan(html.indexOf('CE QUI A ÉTÉ LIVRÉ'));
    expect(body.match(/<td class="cell lvl-/g)).toHaveLength(16);
    expect(body).toContain('Depuis : Réunion de lancement');
    expect(body).toMatch(/Nouveau<\/span><span class="mono move-codes">R-01</);
    expect(body).toMatch(/En hausse<\/span><span class="mono move-codes">R-02</);
    expect(body).toContain('Développeur back-end (Karim B.) · Pair on payments');
    expect(body).toContain('Send the API access');
    expect(body).toContain('20 déc. 2026');
    expect(body).toContain('Risques avérés');
    expect(body).toContain('Sandbox down');
    expect(body).toContain('<span class="level lvl-critical">Critique</span>');
  });

  it('is absent when the report has none', () => {
    expect(pageOf(renderReportHtml(data(), assets), 'risks-page')).toBeNull();
  });

  it('escapes every risk text', () => {
    const html = renderReportHtml(page({ risks: { ...page().risks!, top: [{ code: 'R-01', title: '<svg onload=x>', level: 'HIGH', owner: '"><i>', action: '<u>' }] } }), assets);
    expect(html).not.toContain('<svg onload');
    expect(html).not.toContain('"><i>');
    expect(html).not.toContain('<u>');
  });
});

describe('reportRisks', () => {
  const base = { previous: null, date: '2026-12-13', language: 'en' as const };

  it('is automatic: on only with an open, reviewed, client-visible High or Critical risk', () => {
    expect(autoIncludeRisks([risk('R-01', { probability: 3, impact: 3 })])).toBe(true);
    expect(autoIncludeRisks([risk('R-01', { probability: 2, impact: 2 })])).toBe(false);
    expect(autoIncludeRisks([risk('R-01', { status: 'DRAFT' })])).toBe(false);
    expect(autoIncludeRisks([risk('R-01', { clientVisible: false })])).toBe(false);
    expect(autoIncludeRisks([risk('R-01', { status: 'CLOSED' })])).toBe(false);
    expect(reportRisks({ ...base, include: null, risks: [risk('R-01', { probability: 1, impact: 1 })] })).toBeNull();
    expect(reportRisks({ ...base, include: true, risks: [risk('R-01', { probability: 1, impact: 1 })] })).not.toBeNull();
    expect(reportRisks({ ...base, include: false, risks: [risk('R-01')] })).toBeNull();
  });

  it('is null when forced on but nothing qualifies', () => {
    expect(reportRisks({ ...base, include: true, risks: [risk('R-01', { status: 'CLOSED' }), risk('R-02', { status: 'DRAFT' }), risk('R-03', { clientVisible: false })] })).toBeNull();
  });

  it('never shows drafts or internal risks', () => {
    const result = reportRisks({ ...base, include: true, risks: [risk('R-01'), risk('R-02', { status: 'DRAFT' }), risk('R-03', { clientVisible: false })] })!;
    expect(result.cells.flatMap((c) => c.codes)).toEqual(['R-01']);
    expect(result.top.map((r) => r.code)).toEqual(['R-01']);
  });

  it('keeps 5 of each list: main risks by criticality, decisions by due date, occurred risks', () => {
    const risks = [
      ...Array.from({ length: 7 }, (_, i) => risk(`R-0${i + 1}`, { probability: ((i % 4) + 1) as 1 | 2 | 3 | 4, impact: 4, actions: [{ text: `Decide ${i + 1}`, kind: 'DECISION', dueDate: i === 6 ? '2026-12-01' : null, done: false }] })),
      risk('R-10', { owner: 'client', actions: [{ text: 'Done already', kind: 'TASK', dueDate: null, done: true }, { text: 'Send content', kind: 'TASK', dueDate: '2026-12-05', done: false }] }),
      ...Array.from({ length: 6 }, (_, i) => risk(`R-2${i}`, { status: 'OCCURRED' })),
    ];
    const result = reportRisks({ ...base, include: null, risks })!;
    expect(result.top.map((r) => r.code)).toEqual(['R-04', 'R-03', 'R-07', 'R-10', 'R-02']);
    expect(result.top[0]).toEqual({ code: 'R-04', title: 'Risk R-04', level: 'CRITICAL', owner: 'Project lead', action: 'Decide 4' });
    expect(result.clientDecisions.map((d) => d.text)).toEqual(['Decide 7', 'Send content', 'Decide 1', 'Decide 2', 'Decide 3']);
    expect(result.occurred).toHaveLength(5);
    expect(result.since).toBeNull();
    expect(result.moves).toEqual({ new: [], closed: [], up: [], down: [] });
  });

  it('measures moves against the previous snapshot, the client’s risks only', () => {
    const result = reportRisks({
      ...base,
      include: true,
      risks: [risk('R-01', { probability: 4, impact: 4 }), risk('R-02', { status: 'CLOSED' }), risk('R-03', { probability: 1 }), risk('R-04'), risk('R-05', { clientVisible: false })],
      previous: { label: 'Sprint 1', risks: [risk('R-01'), risk('R-02'), risk('R-03'), risk('R-05', { clientVisible: false })] },
    })!;
    expect(result.since).toBe('Sprint 1');
    expect(result.moves).toEqual({ new: ['R-04'], closed: ['R-02'], up: ['R-01'], down: ['R-03'] });
  });
});

describe('old snapshots', () => {
  it('render without the test and risk fields, exactly as before', () => {
    const d = data();
    // A snapshot frozen before the test plan: no tested, exit, dod, risks, nor item tests.
    const old: StoredReportData = {
      language: d.language,
      project: d.project,
      sprint: d.sprint,
      summary: d.summary,
      delivered: d.delivered.map((i) => ({ title: i.title, type: i.type, points: i.points, epic: i.epic, codes: i.codes, description: i.description, jiraKey: i.jiraKey })),
      carried: [],
      next: null,
      stats: d.stats,
      access: d.access,
      notes: d.notes,
      knownIssues: d.knownIssues,
      source: d.source,
      generatedAt: d.generatedAt,
    };
    expect(renderReportHtml(old, assets)).toBe(renderReportHtml(data(), assets));
  });

  it('render a report with tests and risks the same way every time (golden file)', async () => {
    const full = data({
      language: 'en',
      delivered: [item('Booking', 1, { tests: { passed: 3, total: 3 }, jiraKey: 'SCRUM-31' }), item('Booking', 2, { tests: { passed: 1, total: 2 } })],
      tested: tested(3),
      exit,
      dod: ['Code reviewed and merged', 'Deployed to staging'],
      risks: reportRisks({
        include: null,
        risks: [risk('R-01', { probability: 4, impact: 3, owner: 'client', actions: [{ text: 'Validate the wording', kind: 'DECISION', dueDate: '2026-12-18', done: false }] }), risk('R-02', { status: 'OCCURRED' })],
        previous: { label: 'Kickoff meeting', risks: [] },
        date: '2026-12-13',
        language: 'en',
      }),
    });
    await expect(renderReportHtml(full, assets)).toMatchFileSnapshot('./__snapshots__/report-tests-risks.golden.html');
  });
});
