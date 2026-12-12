import { describe, expect, it } from 'vitest';
import { computeCoverage, coverageCsv, csvField, type CoverageRequirement } from './coverage';
import { diffRequirements, similarity, wordDiff, type DiffRequirement } from './spec-diff';

const req = (id: string, over: Partial<CoverageRequirement> = {}): CoverageRequirement => ({
  id,
  code: id.toUpperCase(),
  title: `Requirement ${id}`,
  type: 'FEATURE',
  module: 'Core',
  status: 'REVIEWED',
  outOfScopeReason: null,
  ...over,
});

describe('computeCoverage', () => {
  it('marks covered, uncovered and out-of-scope requirements, and orphan items', () => {
    const coverage = computeCoverage(
      [req('a'), req('b'), req('c', { status: 'OUT_OF_SCOPE', outOfScopeReason: 'Phase 2' }), req('d', { type: 'OUT_OF_SCOPE' })],
      [
        { id: 'i1', title: 'One', status: 'ACTIVE', requirementIds: ['a'] },
        { id: 'i2', title: 'Old', status: 'DESCOPED', requirementIds: ['b'] },
        { id: 'i3', title: 'Setup', status: 'ACTIVE', requirementIds: [] },
      ],
    );
    expect(coverage.rows.map((r) => r.status)).toEqual(['COVERED', 'UNCOVERED', 'OUT_OF_SCOPE', 'OUT_OF_SCOPE']);
    expect(coverage.counts).toEqual({ COVERED: 1, UNCOVERED: 1, OUT_OF_SCOPE: 2 });
    expect(coverage.ratio).toBe(0.5);
    expect(coverage.orphanItemIds).toEqual(['i3']);
  });

  it('exports a CSV that spreadsheets open safely', () => {
    const reqs = [req('a', { title: 'Pay, then "confirm"' })];
    const coverage = computeCoverage(reqs, [{ id: 'i1', title: '=SUM(A1)', status: 'ACTIVE', requirementIds: ['a'] }]);
    const csv = coverageCsv(reqs, [{ id: 'i1', title: '=SUM(A1)' }], coverage, new Map([['a', [3, 4]]]), new Map());
    expect(csv.split('\r\n')[1]).toBe(`A,FEATURE,Core,"Pay, then ""confirm""",3 4,Covered,'=SUM(A1),,0,0,0,None`);
    expect(csvField(null)).toBe('');
  });

  it('adds the test columns after the existing ones', () => {
    const reqs = [req('a'), req('b', { status: 'OUT_OF_SCOPE', outOfScopeReason: 'Later' })];
    const coverage = computeCoverage(reqs, [{ id: 'i1', title: 'Book', status: 'ACTIVE', requirementIds: ['a'] }]);
    const tests = new Map([['a', { cases: 5, reviewed: 3, passed: 2, design: 'PARTIAL' as const }]]);
    const [header, a, b] = coverageCsv(reqs, [{ id: 'i1', title: 'Book' }], coverage, new Map(), tests).split('\r\n');
    expect(header).toBe('Code,Type,Module,Requirement,Pages,Status,Covered by,Reason out of scope,Test cases,Reviewed,Passed,Test design');
    expect(a).toBe('A,FEATURE,Core,Requirement a,,Covered,Book,,5,3,2,Partial');
    expect(b).toBe('B,FEATURE,Core,Requirement b,,Out of scope,,Later,0,0,0,N/A');
  });
});

const r = (id: string, code: string, text: string, title = text.split(' ').slice(0, 4).join(' ')): DiffRequirement => ({
  id,
  code,
  title,
  text,
  type: 'FEATURE',
  module: 'Core',
});

describe('diffRequirements', () => {
  it('matches by code first, then by text, and classifies every requirement', () => {
    const v1 = [
      r('1', 'F-10', 'Tokens are reserved when a question is sent'),
      r('2', 'F-11', 'Experts can withdraw their balance every month'),
      r('3', 'REQ-001', 'The admin can export all invoices as a PDF file'),
      r('4', 'F-12', 'Users can rate an answer from one to five stars'),
    ];
    const v2 = [
      r('a', 'F-10', 'Tokens are reserved when a question is sent'),
      r('b', 'F-11', 'Experts can withdraw their balance every week'),
      r('c', 'REQ-007', 'The admin can export all invoices as a PDF or CSV file'),
      r('d', 'F-20', 'Users can chat with an expert by video'),
    ];
    const changes = diffRequirements(v1, v2);
    expect(changes.map((c) => [c.kind, c.beforeId, c.afterId, c.matchedBy])).toEqual([
      ['UNCHANGED', '1', 'a', 'CODE'],
      ['CHANGED', '2', 'b', 'CODE'],
      ['CHANGED', '3', 'c', 'TEXT'],
      ['REMOVED', '4', null, null],
      ['ADDED', null, 'd', null],
    ]);
  });

  it('treats case and punctuation changes as unchanged', () => {
    expect(diffRequirements([r('1', 'F-1', 'Pay by card.')], [r('a', 'F-1', 'pay by Card')])[0]!.kind).toBe('UNCHANGED');
  });

  it('measures similarity on meaningful words', () => {
    expect(similarity('The user can pay', 'user can pay')).toBe(1);
    expect(similarity('pay by card', 'watch a video')).toBe(0);
  });
});

describe('wordDiff', () => {
  it('shows removed and added words', () => {
    expect(wordDiff('withdraw every month', 'withdraw every week')).toEqual([
      { type: 'same', text: 'withdraw every ' },
      { type: 'del', text: 'month' },
      { type: 'add', text: 'week' },
    ]);
  });
});
