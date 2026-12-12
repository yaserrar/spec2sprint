import type { Priority } from '~/lib/ai-schemas';
import { plural } from '~/lib/format';
import type { TestPriority, TestResult, TestStatus } from '~/schemas/tests';
import type { ExitCriterionDto, ExitKey } from '~/types';
import { criteriaWithoutCase } from './test-cases';

/**
 * Recette exit criteria (test-plan spec §3.2), per sprint, over the reviewed
 * cases of the sprint's active items. The thresholds are constants.
 */
export const MAX_BLOCKED = 2;

export const EXIT_KEYS: readonly ExitKey[] = ['HIGH_RUN', 'NO_HIGH_FAILED', 'BLOCKED_MAX', 'MUST_WRITTEN'];

export type ExitItem = {
  id: string;
  priority: Priority;
  status: 'ACTIVE' | 'DESCOPED';
  isTemplate: boolean;
  /** Created from a mitigation action: never drafted, so not expected to have cases. */
  isMitigation: boolean;
  criteriaCount: number;
};

export type ExitCase = {
  itemId: string;
  status: TestStatus;
  priority: TestPriority;
  result: TestResult;
  criterionIndex: number | null;
};

/**
 * `items`: the sprint's items in the current plan. `count` is what keeps a
 * criterion from being met (HIGH cases not run, HIGH cases failed, blocked
 * cases, MUST items with a criterion without a reviewed case); for
 * `BLOCKED_MAX` it's the number of blocked cases either way.
 */
export function exitCriteria(input: { items: ExitItem[]; cases: ExitCase[] }): ExitCriterionDto[] {
  const active = input.items.filter((item) => item.status === 'ACTIVE');
  const activeIds = new Set(active.map((item) => item.id));
  const reviewed = input.cases.filter((c) => c.status === 'REVIEWED' && activeIds.has(c.itemId));
  const high = reviewed.filter((c) => c.priority === 'HIGH');
  const notRun = high.filter((c) => c.result === 'NOT_RUN').length;
  const failed = high.filter((c) => c.result === 'FAILED').length;
  const blocked = reviewed.filter((c) => c.result === 'BLOCKED').length;
  const mustMissing = active.filter(
    (item) =>
      item.priority === 'MUST' &&
      !item.isTemplate &&
      !item.isMitigation &&
      criteriaWithoutCase(
        item.criteriaCount,
        reviewed.filter((c) => c.itemId === item.id),
      ).length > 0,
  ).length;
  return [
    { key: 'HIGH_RUN', met: notRun === 0, count: notRun },
    { key: 'NO_HIGH_FAILED', met: failed === 0, count: failed },
    { key: 'BLOCKED_MAX', met: blocked <= MAX_BLOCKED, count: blocked },
    { key: 'MUST_WRITTEN', met: mustMissing === 0, count: mustMissing },
  ];
}

/**
 * Why a criterion isn't met: "3 HIGH cases not run". Null when it is. The
 * criteria's own labels, in both languages, are `TEST_LABELS[lang].exit` (test-csv.ts).
 */
export function exitDetail(criterion: ExitCriterionDto): string | null {
  if (criterion.met) return null;
  const n = criterion.count;
  switch (criterion.key) {
    case 'HIGH_RUN':
      return `${plural(n, 'HIGH case')} not run`;
    case 'NO_HIGH_FAILED':
      return `${plural(n, 'HIGH case')} failed`;
    case 'BLOCKED_MAX':
      return `${plural(n, 'case')} blocked`;
    case 'MUST_WRITTEN':
      return `${plural(n, 'MUST item')} ${n === 1 ? 'has' : 'have'} criteria without a case`;
  }
}
