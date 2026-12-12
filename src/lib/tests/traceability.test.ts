import { describe, expect, it } from 'vitest';
import { computeCoverage, type CoverageRequirement } from '~/lib/coverage';
import { computeTraceability, type TraceCase, type TraceItem } from './traceability';

const req = (id: string, code: string, over: Partial<CoverageRequirement> = {}): CoverageRequirement => ({
  id,
  code,
  title: code,
  type: 'FEATURE',
  module: 'Core',
  status: 'REVIEWED',
  outOfScopeReason: null,
  ...over,
});

type Fixture = TraceItem & { requirementIds: string[] };

const item = (id: string, requirementIds: string[], over: Partial<Fixture> = {}): Fixture => ({
  id,
  status: 'ACTIVE',
  isTemplate: false,
  isMitigation: false,
  criteriaCount: 1,
  requirementIds,
  ...over,
});

let seq = 0;
const tc = (itemId: string, over: Partial<TraceCase> = {}): TraceCase => ({
  id: `c${++seq}`,
  itemId,
  status: 'REVIEWED',
  criterionIndex: 0,
  requirementCodes: [],
  result: 'NOT_RUN',
  ...over,
});

function trace(requirements: CoverageRequirement[], items: Fixture[], cases: TraceCase[]) {
  const coverage = computeCoverage(
    requirements,
    items.map((i) => ({ id: i.id, title: i.id, status: i.status, requirementIds: i.requirementIds })),
  );
  return computeTraceability(requirements, items, cases, coverage);
}

const designOf = (t: ReturnType<typeof trace>, requirementId: string) =>
  t.rows.find((r) => r.requirementId === requirementId)?.design;

describe('computeTraceability', () => {
  it('needs a reviewed case for every criterion of every covering item to be WRITTEN', () => {
    const reqs = [req('r1', 'F-1'), req('r2', 'F-2')];
    const items = [item('five', ['r1'], { criteriaCount: 5 }), item('one', ['r2'])];
    const t = trace(reqs, items, [tc('five'), tc('one')]);
    expect(designOf(t, 'r1')).toBe('PARTIAL');
    expect(designOf(t, 'r2')).toBe('WRITTEN');
    expect(t.items.five?.uncoveredCriteria).toEqual([1, 2, 3, 4]);
    expect(t.items.one?.uncoveredCriteria).toEqual([]);
  });

  it('is PARTIAL when one of two covering items has no case', () => {
    const t = trace([req('r1', 'F-1')], [item('a', ['r1']), item('b', ['r1'])], [tc('a')]);
    expect(designOf(t, 'r1')).toBe('PARTIAL');
  });

  it('needs a case citing a NON_FUNCTIONAL requirement', () => {
    const reqs = [req('nfr', 'NFR-1', { type: 'NON_FUNCTIONAL' })];
    const items = [item('a', ['nfr'])];
    expect(designOf(trace(reqs, items, [tc('a')]), 'nfr')).toBe('PARTIAL');
    const cited = trace(reqs, items, [
      tc('a'),
      tc('a', { criterionIndex: null, requirementCodes: ['NFR-1'] }),
    ]);
    expect(designOf(cited, 'nfr')).toBe('WRITTEN');
  });

  it('counts a case citing a code for that requirement only', () => {
    const reqs = [req('r1', 'F-1'), req('nfr', 'NFR-1', { type: 'NON_FUNCTIONAL' })];
    const nf = tc('a', { criterionIndex: null, requirementCodes: ['NFR-1'] });
    const main = tc('a');
    const t = trace(reqs, [item('a', ['r1', 'nfr'])], [main, nf]);
    expect(t.rows.find((r) => r.requirementId === 'r1')?.caseIds).toEqual([main.id]);
    expect(t.rows.find((r) => r.requirementId === 'nfr')?.caseIds).toEqual([main.id, nf.id]);
  });

  it('is NONE when covered without a case, N/A when uncovered or out of scope', () => {
    const reqs = [
      req('r1', 'F-1'),
      req('r2', 'F-2'),
      req('r3', 'F-3', { status: 'OUT_OF_SCOPE', outOfScopeReason: 'Phase 2' }),
    ];
    const t = trace(reqs, [item('a', ['r1'])], []);
    expect(t.rows.map((r) => r.design)).toEqual(['NONE', 'N/A', 'N/A']);
    expect(t.counts).toMatchObject({ written: 0, partial: 0, none: 1, covered: 1 });
  });

  it('does not count drafts', () => {
    const t = trace(
      [req('r1', 'F-1')],
      [item('a', ['r1'])],
      [tc('a', { status: 'DRAFT', result: 'NOT_RUN' })],
    );
    expect(designOf(t, 'r1')).toBe('NONE');
    expect(t.items.a?.uncoveredCriteria).toEqual([0]);
    expect(t.counts.reviewedCases).toBe(0);
  });

  it('leaves descoped, template and mitigation items out', () => {
    const reqs = [req('r1', 'F-1'), req('r2', 'F-2')];
    const items = [
      item('a', ['r1']),
      item('tpl', ['r1'], { isTemplate: true, criteriaCount: 3 }),
      item('spike', ['r1'], { isMitigation: true, criteriaCount: 2 }),
      item('old', ['r2'], { status: 'DESCOPED' }),
    ];
    const t = trace(reqs, items, [tc('a'), tc('tpl'), tc('old', { result: 'PASSED' })]);
    expect(designOf(t, 'r1')).toBe('WRITTEN');
    expect(t.rows.find((r) => r.requirementId === 'r1')?.caseIds).toHaveLength(1);
    expect(designOf(t, 'r2')).toBe('N/A');
    expect(Object.keys(t.items).sort()).toEqual(['a', 'spike', 'tpl']);
    expect(t.counts.itemsWithoutCase).toBe(0);
    expect(t.counts.reviewedCases).toBe(2);
    expect(t.counts.passedCases).toBe(0);
  });

  it('counts the last results per row and over all reviewed cases', () => {
    const results = ['PASSED', 'PASSED', 'FAILED', 'BLOCKED', 'NOT_RUN'] as const;
    const cases = results.map((result, i) => tc('a', { criterionIndex: i, result }));
    const t = trace(
      [req('r1', 'F-1')],
      [
        item('a', ['r1'], { criteriaCount: 5 }),
        item('b', [], { criteriaCount: 2 }),
        item('c', [], { criteriaCount: 0 }),
      ],
      cases,
    );
    expect(t.rows[0]).toMatchObject({ design: 'WRITTEN', passed: 2, failed: 1, blocked: 1, notRun: 1 });
    expect(t.counts).toMatchObject({
      written: 1,
      covered: 1,
      reviewedCases: 5,
      runCases: 4,
      passedCases: 2,
      itemsWithoutCase: 1,
    });
    expect(t.items.b?.uncoveredCriteria).toEqual([0, 1]);
  });
});
