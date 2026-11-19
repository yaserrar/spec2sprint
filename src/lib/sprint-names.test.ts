import { describe, expect, it } from 'vitest';
import { matchNames, overlap } from './sprint-names';

describe('sprint names', () => {
  const sprints = [
    { index: 0, itemIds: ['a', 'b', 'c', 'd'] },
    { index: 1, itemIds: ['e', 'f'] },
  ];

  it('measures how many items two sprints share', () => {
    expect(overlap(['a', 'b'], ['a', 'b'])).toBe(1);
    expect(overlap(['a', 'b', 'c'], ['a', 'b', 'd'])).toBe(0.5);
    expect(overlap(['a'], ['b'])).toBe(0);
  });

  it('keeps a name while its sprint holds mostly the same items', () => {
    const { names, stale } = matchNames({ '0': { name: 'Accounts', goal: 'Sign up works', itemIds: ['a', 'b', 'c'] } }, sprints);
    expect(names).toEqual({ 0: { name: 'Accounts', goal: 'Sign up works' } });
    expect(stale).toBe(0);
  });

  it('hides names written for other items, older names and sprints that are gone', () => {
    const { names, stale } = matchNames(
      {
        '0': { name: 'Payments', goal: 'Buy tokens', itemIds: ['x', 'y', 'a'] },
        '1': { name: 'Old name', goal: 'Saved before names kept their items' },
        '5': { name: 'Gone', goal: 'The plan is shorter now', itemIds: ['z'] },
      },
      sprints,
    );
    expect(names).toEqual({});
    expect(stale).toBe(3);
  });
});
