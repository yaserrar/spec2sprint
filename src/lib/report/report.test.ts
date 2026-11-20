import { describe, expect, it } from 'vitest';
import { accentOf, formatDay, paginateDelivered, type ReportData, type ReportItem } from './report-data';
import { esc, renderReportHtml, safeUrl } from './report-html';

const item = (epic: string, n: number, over: Partial<ReportItem> = {}): ReportItem => ({
  title: `${epic} ${n}`,
  type: 'STORY',
  points: 3,
  epic,
  codes: ['F-01'],
  description: 'Does a thing.',
  jiraKey: null,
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

  it('uses the project name when there is no logo, and the language for labels and dates', () => {
    expect(renderReportHtml(data(), assets)).toContain('class="monogram">A<');
    expect(renderReportHtml(data({ language: 'en' }), assets)).toContain('WHAT WAS DELIVERED');
    expect(formatDay('2026-12-07', 'fr')).toBe('7 déc. 2026');
    expect(accentOf('#ABCDEF')).toBe('#abcdef');
    expect(accentOf('red')).toBe('#3f74f2');
  });
});
