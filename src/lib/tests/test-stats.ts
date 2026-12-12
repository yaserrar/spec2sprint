import type { TestResult, TestStatus } from '~/schemas/tests';
import type { TestPlanDto } from '~/types';
import { compareCodes } from '~/lib/format';
import { criteriaWithoutCase } from './test-cases';

/**
 * Test figures (test-plan spec §3.5): what a sprint report shows of the
 * delivered work, an item's "Tests 4/4" badge, and the test plan's tiles.
 * Only reviewed cases take a result, so only they are counted as tested.
 */
export type StatsCase = {
  itemId: string;
  code: string;
  title: string;
  status: TestStatus;
  result: TestResult;
  defectKey: string | null;
};

export type FailedCase = {
  code: string;
  title: string;
  result: 'FAILED' | 'BLOCKED';
  defectKey: string | null;
};

/** The report's `tested` block, frozen in its snapshot. */
export type TestedStats = {
  total: number;
  passed: number;
  failed: number;
  blocked: number;
  notRun: number;
  failedCases: FailedCase[];
};

/** Over the reviewed cases of the delivered items; null when there are none. Failed and blocked cases in code order. */
export function sprintTestStats(deliveredItemIds: string[], cases: StatsCase[]): TestedStats | null {
  const delivered = new Set(deliveredItemIds);
  const reviewed = cases.filter((c) => c.status === 'REVIEWED' && delivered.has(c.itemId));
  if (!reviewed.length) return null;
  const count = (result: TestResult) => reviewed.filter((c) => c.result === result).length;
  return {
    total: reviewed.length,
    passed: count('PASSED'),
    failed: count('FAILED'),
    blocked: count('BLOCKED'),
    notRun: count('NOT_RUN'),
    failedCases: reviewed
      .filter(
        (c): c is StatsCase & { result: 'FAILED' | 'BLOCKED' } =>
          c.result === 'FAILED' || c.result === 'BLOCKED',
      )
      .sort((a, b) => compareCodes(a.code, b.code))
      .map((c) => ({ code: c.code, title: c.title, result: c.result, defectKey: c.defectKey })),
  };
}

/** An item card's badge: reviewed cases passed / reviewed; null when the item has none. */
export function itemTestStats(
  cases: { status: TestStatus; result: TestResult }[],
): { passed: number; total: number } | null {
  const reviewed = cases.filter((c) => c.status === 'REVIEWED');
  return reviewed.length
    ? { passed: reviewed.filter((c) => c.result === 'PASSED').length, total: reviewed.length }
    : null;
}

export type CountItem = {
  id: string;
  status: 'ACTIVE' | 'DESCOPED';
  isTemplate: boolean;
  /** Created from a mitigation action: never drafted, so not expected to have cases. */
  isMitigation: boolean;
  criteriaCount: number;
};

export type CountCase = {
  itemId: string;
  status: TestStatus;
  result: TestResult;
  criterionIndex: number | null;
  seen: boolean;
  needsReview: boolean;
};

/**
 * The test plan's tiles, over the cases of active items. "Without a case"
 * counts drafts as cases (drafting is what fills them), and only items that
 * get drafted: active, not templates, not mitigation work, with criteria.
 */
export function planCounts(items: CountItem[], cases: CountCase[]): TestPlanDto['counts'] {
  const active = items.filter((item) => item.status === 'ACTIVE');
  const activeIds = new Set(active.map((item) => item.id));
  const live = cases.filter((c) => activeIds.has(c.itemId));
  const testable = active.filter((item) => !item.isTemplate && !item.isMitigation && item.criteriaCount > 0);
  const casesOf = (itemId: string) => live.filter((c) => c.itemId === itemId);
  return {
    cases: live.length,
    reviewed: live.filter((c) => c.status === 'REVIEWED').length,
    seen: live.filter((c) => c.seen).length,
    needsReview: live.filter((c) => c.needsReview).length,
    itemsWithoutCase: testable.filter((item) => !casesOf(item.id).length).length,
    criteriaWithoutCase: testable.reduce(
      (sum, item) => sum + criteriaWithoutCase(item.criteriaCount, casesOf(item.id)).length,
      0,
    ),
    run: live.filter((c) => c.result !== 'NOT_RUN').length,
    passed: live.filter((c) => c.result === 'PASSED').length,
    failed: live.filter((c) => c.result === 'FAILED').length,
    blocked: live.filter((c) => c.result === 'BLOCKED').length,
  };
}
