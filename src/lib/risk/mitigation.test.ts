import { describe, expect, it } from 'vitest';
import type { PlanConfig } from '../planner/planner';
import { bufferPoints, bufferRepin, isBacklogAction, mitigationItem, type MitigationInput } from './mitigation';

const config: PlanConfig = { sprintWeeks: 2, startDate: '2027-01-04', focusFactor: 1, nonWorkingDays: [] };

const input = (over: Partial<MitigationInput> = {}): MitigationInput => ({
  risk: { code: 'R-04', title: 'Payment sandbox not available', owner: 'backend', shared: true },
  action: { text: 'Call the payment sandbox', kind: 'SPIKE' },
  roles: ['frontend', 'backend'],
  team: [
    { role: 'frontend', people: 1, velocity: 4 },
    { role: 'backend', people: 1, velocity: 10 },
  ],
  config,
  lastSprintIndex: 5,
  ...over,
});

describe('mitigationItem', () => {
  it('prefills a spike: 3 points, MUST task, owner’s role, unpinned', () => {
    expect(mitigationItem(input())).toEqual({
      title: 'Spike: Call the payment sandbox',
      description: 'Mitigates R-04: Payment sandbox not available',
      type: 'TASK',
      priority: 'MUST',
      role: 'backend',
      points: 3,
      pinnedSprint: null,
    });
  });

  it('leaves the title of an internal or draft risk out of the description, which goes to Jira', () => {
    const risk = { code: 'R-03', title: 'Only one person knows the backend', owner: 'backend', shared: false };
    expect(mitigationItem(input({ risk })).description).toBe('Mitigates R-03');
  });

  it('prefills a task with the action text and 2 points', () => {
    const item = mitigationItem(input({ action: { text: 'Write the runbook', kind: 'TASK' } }));
    expect(item).toMatchObject({ title: 'Write the runbook', points: 2, pinnedSprint: null });
  });

  it('takes the first role when the owner is not a team role', () => {
    expect(
      mitigationItem(input({ risk: { code: 'R-01', title: 'Late content', owner: 'client', shared: true } })).role,
    ).toBe('frontend');
    expect(
      mitigationItem(input({ risk: { code: 'R-01', title: 'Deadline', owner: 'project-lead', shared: true } })).role,
    ).toBe('frontend');
  });

  it('sizes a buffer to the largest points value that fits the role’s capacity, pinned to the last sprint', () => {
    const buffer = mitigationItem(input({ action: { text: 'Reserve a buffer', kind: 'BUFFER' } }));
    expect(buffer).toMatchObject({
      title: 'Buffer: Payment sandbox not available',
      points: 8,
      pinnedSprint: 5,
    }); // capacity 10
    const small = mitigationItem(
      input({
        risk: { code: 'R-02', title: 'UI slips', owner: 'frontend', shared: true },
        action: { text: 'Buffer', kind: 'BUFFER' },
      }),
    );
    expect(small).toMatchObject({ role: 'frontend', points: 3 }); // capacity 4
    const big = mitigationItem(
      input({
        action: { text: 'Buffer', kind: 'BUFFER' },
        team: [{ role: 'backend', people: 3, velocity: 10 }],
      }),
    );
    expect(big.points).toBe(13); // capacity 30
  });

  it('leaves a buffer unpinned without a plan', () => {
    expect(
      mitigationItem(input({ action: { text: 'Buffer', kind: 'BUFFER' }, lastSprintIndex: null }))
        .pinnedSprint,
    ).toBeNull();
  });

  it("sizes a buffer like a spike when the team or the settings aren't set", () => {
    expect(mitigationItem(input({ action: { text: 'Buffer', kind: 'BUFFER' }, config: null })).points).toBe(
      3,
    );
    expect(mitigationItem(input({ action: { text: 'Buffer', kind: 'BUFFER' }, team: [] })).points).toBe(3);
  });

  it('clips long titles to 200 characters', () => {
    const item = mitigationItem(input({ action: { text: 'x'.repeat(400), kind: 'SPIKE' } }));
    expect(item.title).toHaveLength(200);
    expect(item.title.endsWith('…')).toBe(true);
  });
});

describe('bufferPoints and isBacklogAction', () => {
  it('picks the largest Fibonacci value at or below the capacity, 1 at least', () => {
    expect([30, 13, 12, 10, 8, 5, 4, 3, 2, 1, 0].map(bufferPoints)).toEqual([
      13, 13, 8, 8, 8, 5, 3, 3, 2, 1, 1,
    ]);
  });

  it('only spikes, buffers and tasks become items', () => {
    expect((['SPIKE', 'BUFFER', 'TASK', 'DECISION', 'CONTRACT'] as const).map(isBacklogAction)).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
  });
});

describe('bufferRepin', () => {
  it('leaves a buffer already in the last sprint', () => {
    expect(bufferRepin(9, 10)).toBeNull();
  });

  it('moves a buffer that pushed items into a new sprint to that last sprint', () => {
    expect(bufferRepin(9, 11)).toBe(10);
  });

  it('does nothing without a sprint', () => {
    expect(bufferRepin(undefined, 0)).toBeNull();
  });
});
