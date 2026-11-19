import { describe, expect, it } from 'vitest';
import { addDays, workingDaysBetween } from './dates';
import { criticalPath, orderItems, planSprints, roleCapacity, type Plan, type PlanInput, type PlanItem } from './planner';
import { whatIf } from './what-if';

let seq = 0;
const item = (over: Partial<PlanItem> & { id: string }): PlanItem => ({
  title: over.id,
  points: 3,
  role: 'backend',
  priority: 'SHOULD',
  epicOrder: 0,
  position: seq++,
  dependsOn: [],
  ...over,
});

const config = { sprintWeeks: 1, startDate: '2027-01-04', focusFactor: 1, nonWorkingDays: [] as string[] }; // a Monday
const team = [
  { role: 'backend', people: 1, velocity: 10 },
  { role: 'frontend', people: 1, velocity: 10 },
];
const ok = (input: PlanInput): Plan => {
  const plan = planSprints(input);
  if (!plan.ok) throw new Error(plan.errors.map((e) => e.message).join('\n'));
  return plan;
};

describe('planSprints: fixtures', () => {
  it('fills sprints by capacity and dates them', () => {
    const plan = ok({
      items: [item({ id: 'a', points: 8 }), item({ id: 'b', points: 5 }), item({ id: 'c', points: 5, role: 'frontend' })],
      roles: team,
      config,
    });
    expect(plan.sprints.map((s) => s.itemIds)).toEqual([['a', 'c'], ['b']]);
    expect(plan.sprints[0]).toMatchObject({ start: '2027-01-04', end: '2027-01-10', workingDays: 5 });
    expect(plan.sprints[0]!.load.backend).toEqual({ used: 8, capacity: 10 });
    expect(plan.endDate).toBe('2027-01-15'); // the Friday of sprint 2
    expect(plan.totalPoints).toBe(18);
    expect(plan.teamVelocity).toBe(20);
  });

  it('never schedules an item in the same sprint as, or before, what it waits for', () => {
    const plan = ok({
      items: [item({ id: 'api', points: 2 }), item({ id: 'ui', points: 2, role: 'frontend', dependsOn: ['api'] })],
      roles: team,
      config,
    });
    expect(plan.placement).toEqual({ api: 0, ui: 1 });
  });

  it('orders by priority, then epic, then bigger items first', () => {
    const order = orderItems([
      item({ id: 'could', priority: 'COULD', points: 8 }),
      item({ id: 'must-small', priority: 'MUST', points: 1 }),
      item({ id: 'must-big', priority: 'MUST', points: 5 }),
      item({ id: 'must-later-epic', priority: 'MUST', points: 13, epicOrder: 1 }),
    ]);
    expect('order' in order && order.order.map((i) => i.id)).toEqual(['must-big', 'must-small', 'must-later-epic', 'could']);
  });

  it('gives a dependency the priority of the most urgent item waiting on it', () => {
    const order = orderItems([
      item({ id: 'nice', priority: 'SHOULD' }),
      item({ id: 'ledger', priority: 'COULD' }),
      item({ id: 'payments', priority: 'MUST', dependsOn: ['ledger'] }),
    ]);
    expect('order' in order && order.order.map((i) => i.id)).toEqual(['ledger', 'payments', 'nice']);
  });

  it('lowers capacity for days off and applies the focus factor', () => {
    const plan = ok({
      items: [item({ id: 'a', points: 6 }), item({ id: 'b', points: 6 })],
      roles: [{ role: 'backend', people: 2, velocity: 5 }],
      config: { ...config, focusFactor: 0.8, nonWorkingDays: ['2027-01-05', '2027-01-06'] },
    });
    // 2 people × 5 points × 0.8 = 8 per full sprint; 3 working days of 5 → 4.
    expect(plan.capacityPerSprint.backend).toBe(8);
    expect(plan.sprints[0]!.load.backend!.capacity).toBe(4);
    expect(plan.placement).toEqual({ a: 1, b: 2 });
  });

  it('keeps items moved by hand where they were put, and warns', () => {
    const plan = ok({
      items: [item({ id: 'api', points: 9 }), item({ id: 'ui', role: 'frontend', dependsOn: ['api'], pinnedSprint: 0 }), item({ id: 'x', points: 9, pinnedSprint: 0 })],
      roles: team,
      config,
    });
    expect(plan.placement.ui).toBe(0);
    expect(plan.placement.x).toBe(0);
    expect(plan.placement.api).toBe(1);
    expect(plan.warnings.map((w) => w.kind)).toContain('PIN_BEFORE_DEPENDENCY');
  });

  it('warns about overloads, idle roles and long chains', () => {
    const overloaded = ok({ items: [item({ id: 'a', points: 8, pinnedSprint: 0 }), item({ id: 'b', points: 8, pinnedSprint: 0 })], roles: team, config });
    expect(overloaded.warnings[0]).toMatchObject({ kind: 'OVERLOADED', sprint: 0, role: 'backend', used: 16, capacity: 10 });

    const chain = ['a', 'b', 'c', 'd'].map((id, n, all) => item({ id, points: 2, dependsOn: n ? [all[n - 1]!] : [] }));
    const plan = ok({ items: [...chain, item({ id: 'f', role: 'frontend', points: 1 })], roles: team, config });
    expect(plan.criticalPath).toEqual(['a', 'b', 'c', 'd']);
    expect(plan.warnings.map((w) => w.kind)).toEqual(expect.arrayContaining(['LONG_CHAIN', 'IDLE_ROLE']));
  });

  it('reports the deadline', () => {
    const items = [item({ id: 'a', points: 10 }), item({ id: 'b', points: 10 })];
    expect(ok({ items, roles: team, config: { ...config, deadline: '2027-01-15' } }).deadline).toEqual({ date: '2027-01-15', met: true, daysLate: 0 });
    expect(ok({ items, roles: team, config: { ...config, deadline: '2027-01-08' } }).deadline).toMatchObject({ met: false, daysLate: 5 });
  });
});

describe('planSprints: roles that help others', () => {
  const helping = [
    { role: 'backend', people: 1, velocity: 10 },
    { role: 'mobile', people: 1, velocity: 10 },
    { role: 'developer', people: 1, velocity: 10, alsoDoes: ['backend', 'mobile'] },
  ];

  it('gives an item to its own role first, and to a helper only when its role is full', () => {
    const plan = ok({
      items: [item({ id: 'a', points: 8 }), item({ id: 'b', points: 5 }), item({ id: 'c', points: 2 }), item({ id: 'm', points: 3, role: 'mobile' })],
      roles: helping,
      config,
    });
    expect(plan.sprints).toHaveLength(1);
    expect(plan.sprints[0]!.load).toMatchObject({ backend: { used: 10, capacity: 10 }, developer: { used: 5, capacity: 10 }, mobile: { used: 3, capacity: 10 } });
    expect(plan.helpedBy).toEqual({ b: 'developer' });
  });

  it('halves the plan when a full-stack role takes the overflow', () => {
    const items = Array.from({ length: 8 }, (_, n) => item({ id: `b${n}`, points: 5 }));
    const alone = ok({ items, roles: [{ role: 'backend', people: 1, velocity: 10 }, { role: 'developer', people: 1, velocity: 10 }], config });
    const helped = ok({ items, roles: helping, config });
    expect(alone.sprints).toHaveLength(4);
    expect(helped.sprints).toHaveLength(2);
  });

  it('plans items of a role nobody has, when someone helps with it', () => {
    const plan = ok({ items: [item({ id: 'f', role: 'frontend' })], roles: [{ role: 'developer', people: 1, velocity: 10, alsoDoes: ['frontend'] }], config });
    expect(plan.helpedBy).toEqual({ f: 'developer' });
  });

  it('measures “too big” against the largest role that can do the item', () => {
    const roles = [
      { role: 'backend', people: 1, velocity: 5 },
      { role: 'developer', people: 2, velocity: 5, alsoDoes: ['backend'] },
    ];
    expect(ok({ items: [item({ id: 'big', points: 8 })], roles, config }).helpedBy).toEqual({ big: 'developer' });
    const result = planSprints({ items: [item({ id: 'huge', points: 13 })], roles, config });
    expect(result.ok ? [] : result.errors.map((e) => e.kind)).toEqual(['TOO_BIG']);
  });
});

describe('planSprints: validation', () => {
  it('refuses cycles, items without a role on the team, and items bigger than a sprint', () => {
    const result = planSprints({
      items: [
        item({ id: 'a', title: 'A', dependsOn: ['b'] }),
        item({ id: 'b', title: 'B', dependsOn: ['a'] }),
        item({ id: 'm', role: 'mobile' }),
        item({ id: 'huge', title: 'Huge', points: 13 }),
      ],
      roles: team,
      config,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.map((e) => e.kind)).toEqual(['NO_PEOPLE', 'TOO_BIG', 'CYCLE']);
    expect(result.errors.find((e) => e.kind === 'CYCLE')!.message).toContain('“A” → “B”');
  });

  it('ignores dependencies on items outside the plan', () => {
    expect(ok({ items: [item({ id: 'a', dependsOn: ['descoped'] })], roles: team, config }).placement).toEqual({ a: 0 });
  });
});

const withHelper = (input: PlanInput): PlanInput => ({
  ...input,
  roles: [...input.roles, { role: 'developer', people: 1, velocity: 10, alsoDoes: ['backend', 'frontend', 'mobile'] }],
});

/** A seeded pseudo-random backlog, so property tests are reproducible. */
function randomInput(seed: number): PlanInput {
  let s = seed;
  const rand = () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const roles = ['backend', 'frontend', 'mobile', 'qa'];
  const fib = [1, 2, 3, 5, 8];
  const items: PlanItem[] = [];
  for (let i = 0; i < 40; i++) {
    const deps = items.filter(() => rand() < 0.06).map((x) => x.id);
    items.push({
      id: `i${i}`,
      title: `Item ${i}`,
      points: fib[Math.floor(rand() * fib.length)]!,
      role: roles[Math.floor(rand() * roles.length)]!,
      priority: (['MUST', 'SHOULD', 'COULD'] as const)[Math.floor(rand() * 3)]!,
      epicOrder: Math.floor(rand() * 4),
      position: i,
      dependsOn: deps,
    });
  }
  return {
    items,
    roles: roles.map((role) => ({ role, people: 1 + Math.floor(rand() * 2), velocity: 10 })),
    config: { sprintWeeks: 2, startDate: '2027-03-01', focusFactor: 0.8, nonWorkingDays: ['2027-03-10'] },
  };
}

describe('planSprints: properties', () => {
  for (const seed of [1, 7, 42, 99, 2027, -3, -8]) {
    it(`holds every rule for backlog #${seed}`, () => {
      // Negative seeds: a full-stack role helps everyone.
      const input = seed < 0 ? withHelper(randomInput(-seed)) : randomInput(seed);
      const plan = ok(input);
      // Every item planned once.
      expect(Object.keys(plan.placement).sort()).toEqual(input.items.map((i) => i.id).sort());
      expect(plan.sprints.flatMap((s) => s.itemIds).length).toBe(input.items.length);
      // Never before (or with) a dependency.
      for (const i of input.items) for (const d of i.dependsOn) expect(plan.placement[i.id]!).toBeGreaterThan(plan.placement[d]!);
      // Never over capacity (nothing pinned).
      for (const s of plan.sprints) for (const load of Object.values(s.load)) expect(load.used).toBeLessThanOrEqual(load.capacity);
      // Same input, same plan, whatever the order of the items.
      expect(planSprints(input)).toEqual(plan);
      expect(planSprints({ ...input, items: [...input.items].reverse() })).toEqual(plan);
      // The chain needs at least its length in sprints.
      expect(plan.sprints.length).toBeGreaterThanOrEqual(criticalPath(input.items).length);
    });
  }
});

describe('whatIf', () => {
  const backlog = [
    item({ id: 'core', points: 8, priority: 'MUST' }),
    item({ id: 'pay', points: 8, priority: 'MUST' }),
    item({ id: 'export', points: 8, priority: 'COULD' }),
    item({ id: 'admin', points: 5, priority: 'SHOULD' }),
    item({ id: 'ui', points: 5, role: 'frontend', priority: 'MUST', dependsOn: ['core'] }),
  ];
  const input: PlanInput = { items: backlog, roles: team, config: { ...config, deadline: '2027-01-15' } };

  it('finds the extra people, the smallest cut and the current end date', () => {
    const plan = ok(input);
    expect(plan.endDate).toBe('2027-01-29'); // 4 sprints of backend work
    const result = whatIf(input)!;
    expect(result.met).toBe(false);
    expect(result.endDate).toBe('2027-01-29');
    expect(result.addCapacity).toEqual([{ role: 'backend', extraPeople: 1, endDate: '2027-01-15' }]);
    // Musts alone: core, then pay and the frontend item: two sprints.
    expect(result.cutScope).toEqual({ itemIds: ['export', 'admin'], points: 13, endDate: '2027-01-15' });

    const tight = whatIf({ ...input, config: { ...input.config, deadline: '2027-01-08' } })!;
    expect(tight.cutScope).toBeNull();
    expect(tight.cutScopeBlocked).toMatch(/Even without/);
  });

  it('cuts could before should, and only what is needed', () => {
    const roomy = { ...input, config: { ...input.config, deadline: '2027-01-22' } };
    const result = whatIf(roomy)!;
    expect(result.cutScope).toEqual({ itemIds: ['export'], points: 8, endDate: '2027-01-22' });
  });

  it('says nothing when the deadline is met, or not set', () => {
    expect(whatIf({ ...input, config: { ...input.config, deadline: '2027-03-01' } })).toMatchObject({ met: true, addCapacity: [], cutScope: null });
    expect(whatIf({ ...input, config: { ...config } })).toBeNull();
  });
});

describe('capacity and dates', () => {
  it('computes role capacity and working days', () => {
    expect(roleCapacity({ role: 'qa', people: 3, velocity: 8 }, { ...config, focusFactor: 0.8 })).toBe(19);
    expect(workingDaysBetween('2027-01-04', addDays('2027-01-04', 13), new Set())).toBe(10);
  });
});
