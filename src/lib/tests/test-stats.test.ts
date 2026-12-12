import { describe, expect, it } from 'vitest';
import {
  itemTestStats,
  planCounts,
  sprintTestStats,
  type CountCase,
  type CountItem,
  type StatsCase,
} from './test-stats';

const sc = (itemId: string, code: string, over: Partial<StatsCase> = {}): StatsCase => ({
  itemId,
  code,
  title: `Case ${code}`,
  status: 'REVIEWED',
  result: 'PASSED',
  defectKey: null,
  ...over,
});

describe('sprintTestStats', () => {
  it('counts the reviewed cases of the delivered items', () => {
    const cases = [
      sc('a', 'TC-001'),
      sc('a', 'TC-1000', { result: 'BLOCKED' }),
      sc('a', 'TC-010', { result: 'FAILED', defectKey: 'SCRUM-88' }),
      sc('b', 'TC-004', { result: 'NOT_RUN' }),
      sc('b', 'TC-005', { status: 'DRAFT', result: 'NOT_RUN' }),
      sc('carried', 'TC-006', { result: 'FAILED' }),
    ];
    expect(sprintTestStats(['a', 'b'], cases)).toEqual({
      total: 4,
      passed: 1,
      failed: 1,
      blocked: 1,
      notRun: 1,
      failedCases: [
        { code: 'TC-010', title: 'Case TC-010', result: 'FAILED', defectKey: 'SCRUM-88' },
        { code: 'TC-1000', title: 'Case TC-1000', result: 'BLOCKED', defectKey: null },
      ],
    });
  });

  it('is null for an empty sprint, or when only drafts were written', () => {
    expect(sprintTestStats([], [sc('a', 'TC-001')])).toBeNull();
    expect(sprintTestStats(['a'], [])).toBeNull();
    expect(sprintTestStats(['a'], [sc('a', 'TC-001', { status: 'DRAFT', result: 'NOT_RUN' })])).toBeNull();
  });
});

describe('itemTestStats', () => {
  it("gives an item's reviewed cases passed / total", () => {
    expect(
      itemTestStats([
        { status: 'REVIEWED', result: 'PASSED' },
        { status: 'REVIEWED', result: 'FAILED' },
        { status: 'DRAFT', result: 'NOT_RUN' },
      ]),
    ).toEqual({ passed: 1, total: 2 });
    expect(itemTestStats([{ status: 'DRAFT', result: 'NOT_RUN' }])).toBeNull();
  });
});

describe('planCounts', () => {
  const item = (id: string, over: Partial<CountItem> = {}): CountItem => ({
    id,
    status: 'ACTIVE',
    isTemplate: false,
    isMitigation: false,
    criteriaCount: 2,
    ...over,
  });
  const cc = (itemId: string, over: Partial<CountCase> = {}): CountCase => ({
    itemId,
    status: 'REVIEWED',
    result: 'NOT_RUN',
    criterionIndex: 0,
    seen: false,
    needsReview: false,
    ...over,
  });

  it('counts the cases of active items and the criteria without a case', () => {
    const items = [
      item('a'),
      item('empty', { criteriaCount: 3 }),
      item('none', { criteriaCount: 0 }),
      item('tpl', { isTemplate: true }),
      item('spike', { isMitigation: true }),
      item('old', { status: 'DESCOPED' }),
    ];
    const cases = [
      cc('a', { result: 'PASSED', seen: true }),
      cc('a', { status: 'DRAFT', criterionIndex: null, needsReview: true }),
      cc('tpl', { result: 'FAILED' }),
      cc('old', { result: 'BLOCKED', seen: true }),
    ];
    expect(planCounts(items, cases)).toEqual({
      cases: 3,
      reviewed: 2,
      seen: 1,
      needsReview: 1,
      itemsWithoutCase: 1,
      criteriaWithoutCase: 4,
      run: 2,
      passed: 1,
      failed: 1,
      blocked: 0,
    });
  });
});
