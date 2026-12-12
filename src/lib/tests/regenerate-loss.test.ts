import { describe, expect, it } from 'vitest';
import { hasLoss, lossGrew, lossMessage } from './regenerate-loss';

const none = { reviewedCases: 0, manualCases: 0, casesWithResult: 0, linkedActions: 0 };

describe('regenerate loss', () => {
  it('asks nothing when only draft AI cases would go', () => {
    expect(hasLoss(none)).toBe(false);
    expect(lossMessage(none)).toBeNull();
  });

  it('asks as soon as one count is above zero', () => {
    for (const key of Object.keys(none) as (keyof typeof none)[]) {
      expect(hasLoss({ ...none, [key]: 1 })).toBe(true);
    }
  });

  it('names every count, in one sentence', () => {
    expect(lossMessage({ reviewedCases: 12, manualCases: 0, casesWithResult: 3, linkedActions: 2 })).toBe(
      '12 reviewed test cases, 3 results and 2 mitigation items will be deleted.',
    );
    expect(lossMessage({ ...none, manualCases: 1 })).toBe('1 test case written by hand will be deleted.');
    expect(lossMessage({ ...none, reviewedCases: 1, linkedActions: 1 })).toBe('1 reviewed test case and 1 mitigation item will be deleted.');
  });

  it('sees work added since the regenerate was asked for, and nothing else', () => {
    const confirmed = { ...none, reviewedCases: 12, casesWithResult: 3 };
    expect(lossGrew(none, none)).toBe(false);
    expect(lossGrew(confirmed, confirmed)).toBe(false);
    expect(lossGrew(confirmed, { ...confirmed, reviewedCases: 4 })).toBe(false);
    expect(lossGrew(none, { ...none, reviewedCases: 20 })).toBe(true);
    expect(lossGrew(confirmed, { ...confirmed, linkedActions: 1 })).toBe(true);
  });
});
