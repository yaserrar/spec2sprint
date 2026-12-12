import type { Coverage } from '~/lib/coverage';
import type { TestResult, TestStatus } from '~/schemas/tests';
import type { TestDesign, Traceability, TraceabilityRow } from '~/types';
import { criteriaWithoutCase } from './test-cases';

/**
 * Traceability (test-plan spec §3.3): requirement → item → test cases, on
 * top of `computeCoverage`. "Written" is about test design (a reviewed case
 * for every criterion of every covering item); execution is counted apart
 * from the cases' last results.
 */
export type TraceRequirement = { id: string; code: string; type: string };

export type TraceItem = {
  id: string;
  status: string; // ACTIVE | DESCOPED
  isTemplate: boolean;
  /** Created from a mitigation action: never drafted, so not expected to have cases. */
  isMitigation: boolean;
  criteriaCount: number;
};

export type TraceCase = {
  id: string;
  itemId: string;
  status: TestStatus;
  criterionIndex: number | null;
  requirementCodes: string[];
  result: TestResult;
};

export function computeTraceability(
  requirements: TraceRequirement[],
  items: TraceItem[],
  cases: TraceCase[],
  coverage: Coverage,
): Traceability {
  const active = items.filter((item) => item.status !== 'DESCOPED');
  const activeById = new Map(active.map((item) => [item.id, item]));
  const reviewed = cases.filter((c) => c.status === 'REVIEWED' && activeById.has(c.itemId));
  const byItem = new Map<string, TraceCase[]>();
  for (const c of reviewed) byItem.set(c.itemId, [...(byItem.get(c.itemId) ?? []), c]);
  const casesOf = (itemId: string) => byItem.get(itemId) ?? [];
  const uncovered = new Map(
    active.map((item) => [item.id, criteriaWithoutCase(item.criteriaCount, casesOf(item.id))]),
  );
  const testable = (item: TraceItem) => !item.isTemplate && !item.isMitigation;
  const byId = new Map(requirements.map((r) => [r.id, r]));

  const rows: TraceabilityRow[] = coverage.rows.map((row) => {
    const requirement = byId.get(row.requirementId);
    const covering = row.itemIds
      .map((id) => activeById.get(id))
      .filter((item): item is TraceItem => !!item && testable(item));
    const counting =
      requirement && row.status === 'COVERED' ? countingCases(requirement, covering, reviewed, casesOf) : [];
    const design: TestDesign =
      !requirement || row.status !== 'COVERED'
        ? 'N/A'
        : !counting.length
          ? 'NONE'
          : covering.every((item) => !uncovered.get(item.id)?.length) &&
              (requirement.type !== 'NON_FUNCTIONAL' ||
                counting.some((c) => c.requirementCodes.includes(requirement.code)))
            ? 'WRITTEN'
            : 'PARTIAL';
    return {
      requirementId: row.requirementId,
      design,
      caseIds: counting.map((c) => c.id),
      passed: counting.filter((c) => c.result === 'PASSED').length,
      failed: counting.filter((c) => c.result === 'FAILED').length,
      blocked: counting.filter((c) => c.result === 'BLOCKED').length,
      notRun: counting.filter((c) => c.result === 'NOT_RUN').length,
    };
  });

  const designCount = (design: TestDesign) => rows.filter((row) => row.design === design).length;
  return {
    rows,
    items: Object.fromEntries(
      active.map((item) => [item.id, { uncoveredCriteria: uncovered.get(item.id) ?? [] }]),
    ),
    counts: {
      written: designCount('WRITTEN'),
      partial: designCount('PARTIAL'),
      none: designCount('NONE'),
      covered: coverage.counts.COVERED,
      reviewedCases: reviewed.length,
      runCases: reviewed.filter((c) => c.result !== 'NOT_RUN').length,
      passedCases: reviewed.filter((c) => c.result === 'PASSED').length,
      itemsWithoutCase: active.filter(
        (item) => testable(item) && item.criteriaCount > 0 && !casesOf(item.id).length,
      ).length,
    },
  };
}

/** The reviewed cases of its covering items that cite no requirement, plus every reviewed case citing its code. */
function countingCases(
  requirement: TraceRequirement,
  covering: TraceItem[],
  reviewed: TraceCase[],
  casesOf: (itemId: string) => TraceCase[],
): TraceCase[] {
  const ids = new Set(
    covering.flatMap((item) => casesOf(item.id).filter((c) => !c.requirementCodes.length)).map((c) => c.id),
  );
  for (const c of reviewed) if (c.requirementCodes.includes(requirement.code)) ids.add(c.id);
  return reviewed.filter((c) => ids.has(c.id));
}
