import { describe, expect, it } from 'vitest';
import type { ExitCriterionDto } from '~/types';
import { exitCriteria, exitDetail, MAX_BLOCKED, type ExitCase, type ExitItem } from './exit-criteria';

const item = (id: string, over: Partial<ExitItem> = {}): ExitItem => ({
  id,
  priority: 'SHOULD',
  status: 'ACTIVE',
  isTemplate: false,
  isMitigation: false,
  criteriaCount: 1,
  ...over,
});

const tc = (itemId: string, over: Partial<ExitCase> = {}): ExitCase => ({
  itemId,
  status: 'REVIEWED',
  priority: 'MEDIUM',
  result: 'PASSED',
  criterionIndex: 0,
  ...over,
});

const byKey = (list: ExitCriterionDto[]) =>
  Object.fromEntries(list.map((c) => [c.key, { met: c.met, count: c.count }]));

describe('exitCriteria', () => {
  it('meets every criterion on an empty sprint', () => {
    expect(exitCriteria({ items: [], cases: [] })).toEqual([
      { key: 'HIGH_RUN', met: true, count: 0 },
      { key: 'NO_HIGH_FAILED', met: true, count: 0 },
      { key: 'BLOCKED_MAX', met: true, count: 0 },
      { key: 'MUST_WRITTEN', met: true, count: 0 },
    ]);
  });

  it('HIGH_RUN: every HIGH case has a result', () => {
    const items = [item('a')];
    expect(
      byKey(
        exitCriteria({
          items,
          cases: [tc('a', { priority: 'HIGH' }), tc('a', { priority: 'LOW', result: 'NOT_RUN' })],
        }),
      ).HIGH_RUN,
    ).toEqual({ met: true, count: 0 });
    const notRun = exitCriteria({
      items,
      cases: [
        tc('a', { priority: 'HIGH', result: 'NOT_RUN' }),
        tc('a', { priority: 'HIGH', result: 'NOT_RUN' }),
        tc('a', { priority: 'HIGH' }),
      ],
    });
    expect(byKey(notRun).HIGH_RUN).toEqual({ met: false, count: 2 });
  });

  it('NO_HIGH_FAILED: one failed HIGH case is enough to fail it', () => {
    const items = [item('a')];
    expect(
      byKey(exitCriteria({ items, cases: [tc('a', { priority: 'MEDIUM', result: 'FAILED' })] }))
        .NO_HIGH_FAILED,
    ).toEqual({ met: true, count: 0 });
    expect(
      byKey(exitCriteria({ items, cases: [tc('a', { priority: 'HIGH', result: 'FAILED' })] })).NO_HIGH_FAILED,
    ).toEqual({ met: false, count: 1 });
  });

  it(`BLOCKED_MAX: ${MAX_BLOCKED} blocked cases pass, 3 don't`, () => {
    const items = [item('a')];
    const blocked = (n: number) => Array.from({ length: n }, () => tc('a', { result: 'BLOCKED' }));
    expect(byKey(exitCriteria({ items, cases: blocked(2) })).BLOCKED_MAX).toEqual({ met: true, count: 2 });
    expect(byKey(exitCriteria({ items, cases: blocked(3) })).BLOCKED_MAX).toEqual({ met: false, count: 3 });
  });

  it('MUST_WRITTEN: every criterion of a MUST item has a reviewed case', () => {
    const items = [
      item('must', { priority: 'MUST', criteriaCount: 2 }),
      item('full', { priority: 'MUST', criteriaCount: 1 }),
      item('should', { criteriaCount: 3 }),
    ];
    const cases = [
      tc('must', { criterionIndex: 0 }),
      tc('must', { criterionIndex: 1, status: 'DRAFT' }),
      tc('full'),
    ];
    expect(byKey(exitCriteria({ items, cases })).MUST_WRITTEN).toEqual({ met: false, count: 1 });
    expect(
      byKey(exitCriteria({ items, cases: [...cases, tc('must', { criterionIndex: 1 })] })).MUST_WRITTEN,
    ).toEqual({ met: true, count: 0 });
  });

  it('leaves template and mitigation items out of MUST_WRITTEN', () => {
    const items = [
      item('setup', { priority: 'MUST', isTemplate: true }),
      item('spike', { priority: 'MUST', isMitigation: true }),
    ];
    expect(byKey(exitCriteria({ items, cases: [] })).MUST_WRITTEN).toEqual({ met: true, count: 0 });
  });

  it('ignores drafts and descoped items', () => {
    const items = [item('a', { priority: 'MUST' }), item('gone', { priority: 'MUST', status: 'DESCOPED' })];
    const cases = [
      tc('a', { priority: 'HIGH' }),
      tc('a', { status: 'DRAFT', priority: 'HIGH', result: 'NOT_RUN' }),
      tc('a', { status: 'DRAFT', result: 'BLOCKED' }),
      tc('gone', { priority: 'HIGH', result: 'FAILED' }),
      ...Array.from({ length: 3 }, () => tc('gone', { result: 'BLOCKED' })),
    ];
    expect(exitCriteria({ items, cases }).every((c) => c.met)).toBe(true);
  });

  it('cases of items outside the sprint do not count', () => {
    expect(
      byKey(
        exitCriteria({ items: [item('a')], cases: [tc('other', { priority: 'HIGH', result: 'FAILED' })] }),
      ).NO_HIGH_FAILED.met,
    ).toBe(true);
  });
});

describe('exitDetail', () => {
  it('says why a criterion is not met', () => {
    expect(exitDetail({ key: 'HIGH_RUN', met: false, count: 3 })).toBe('3 HIGH cases not run');
    expect(exitDetail({ key: 'NO_HIGH_FAILED', met: false, count: 1 })).toBe('1 HIGH case failed');
    expect(exitDetail({ key: 'BLOCKED_MAX', met: false, count: 4 })).toBe('4 cases blocked');
    expect(exitDetail({ key: 'MUST_WRITTEN', met: false, count: 2 })).toBe(
      '2 MUST items have criteria without a case',
    );
    expect(exitDetail({ key: 'MUST_WRITTEN', met: false, count: 1 })).toBe(
      '1 MUST item has criteria without a case',
    );
    expect(exitDetail({ key: 'BLOCKED_MAX', met: true, count: 2 })).toBeNull();
  });
});
