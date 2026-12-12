import { describe, expect, it } from 'vitest';
import { planSprints, type PlanWarning } from '../planner/planner';
import {
  computeRiskSignals,
  planFacts,
  scopeGrowth,
  signalStates,
  type ItemFact,
  type PlanFacts,
  type RegisterRisk,
  type RiskFacts,
  type RiskSignal,
} from './signals';

const item = (id: string, over: Partial<ItemFact> = {}): ItemFact => ({
  id,
  title: `Item ${id}`,
  points: 5,
  role: 'backend',
  priority: 'SHOULD',
  status: 'ACTIVE',
  needsReview: false,
  unresolvedDeps: 0,
  isMitigation: false,
  ...over,
});

/** Ends Friday 8 Jan 2027; two-week sprints (10 working days). */
const plan = (over: Partial<PlanFacts> = {}): PlanFacts => ({
  endDate: '2027-01-08',
  deadline: null,
  sprintCount: 5,
  sprintDays: 10,
  nonWorkingDays: [],
  warnings: [],
  load: {},
  ...over,
});

const facts = (over: Partial<RiskFacts> = {}): RiskFacts => ({
  plan: null,
  team: [],
  items: [item('i1')],
  uncoveredCodes: [],
  testPlan: null,
  specVersions: [],
  ...over,
});

const run = (f: RiskFacts, language: 'fr' | 'en' = 'en') => computeRiskSignals(f, language);
const find = (f: RiskFacts, key: string, language: 'fr' | 'en' = 'en') =>
  run(f, language).signals.find((s) => s.key === key);

describe('DEADLINE', () => {
  const met = (date: string) => plan({ deadline: { date, met: true, daysLate: 0 } });

  it.each([
    [1, 1],
    [2, 1],
    [3, 2],
    [10, 2],
    [11, 3],
    [20, 3],
    [21, 4],
  ])('a deadline missed by %i working days → P4, impact %i', (daysLate, impact) => {
    const s = find(
      facts({ plan: plan({ deadline: { date: '2027-01-04', met: false, daysLate } }) }),
      'DEADLINE',
    )!;
    expect(s).toMatchObject({
      probability: 4,
      impact,
      category: 'SCHEDULE',
      owner: 'project-lead',
      strategy: 'AVOID',
      clientVisible: true,
    });
    expect(s.action?.kind).toBe('DECISION');
  });

  it('says plainly that a missed deadline is the current plan, not a guess', () => {
    const f = facts({ plan: plan({ deadline: { date: '2026-06-30', met: false, daysLate: 6 } }) });
    expect(find(f, 'DEADLINE', 'fr')!.cause).toBe(
      "Le plan actuel, et non une estimation, se termine 6 jours ouvrés après l'échéance du 30/06/2026.",
    );
    expect(find(f, 'DEADLINE', 'fr')!.consequence).toBe(
      'Décision à prendre : renfort, réduction du périmètre ou nouvelle date.',
    );
    expect(find(f, 'DEADLINE')!.cause).toBe(
      'The current plan, not a guess, ends 6 working days after the 30 Jun 2026 deadline.',
    );
  });

  it('slack under one sprint → P3 I3 with a buffer; exactly one sprint → P2 I3', () => {
    const nine = find(facts({ plan: met('2027-01-21') }), 'DEADLINE')!; // 11–21 Jan: 9 working days
    expect(nine).toMatchObject({ probability: 3, impact: 3, strategy: 'REDUCE', action: { kind: 'BUFFER' } });
    const ten = find(facts({ plan: met('2027-01-22') }), 'DEADLINE')!; // 10 working days
    expect(ten).toMatchObject({ probability: 2, impact: 3, strategy: 'ACCEPT' });
  });

  it('slack under two sprints fires, two sprints or more does not', () => {
    expect(find(facts({ plan: met('2027-02-04') }), 'DEADLINE')).toMatchObject({ probability: 2 }); // 19 days
    expect(find(facts({ plan: met('2027-02-05') }), 'DEADLINE')).toBeUndefined(); // 20 days
  });

  it('counts slack in working days, skipping days off', () => {
    const f = facts({ plan: { ...met('2027-02-05'), nonWorkingDays: ['2027-01-15'] } });
    expect(find(f, 'DEADLINE')).toMatchObject({ probability: 2 });
  });

  it('is not checked without a plan or a deadline, and says so', () => {
    expect(run(facts()).inputs.map((i) => i.key)).toContain('plan');
    const noDeadline = run(facts({ plan: plan() }));
    expect(noDeadline.signals.find((s) => s.key === 'DEADLINE')).toBeUndefined();
    expect(noDeadline.inputs).toContainEqual({
      key: 'deadline',
      message: 'No deadline: deadline risk not checked',
    });
  });
});

describe('BUS_FACTOR', () => {
  /** 100 active points: `share` of them on backend. */
  const withShare = (
    share: number,
    team: RiskFacts['team'] = [
      { role: 'backend', people: 1, alsoDoes: [] },
      { role: 'frontend', people: 2, alsoDoes: [] },
    ],
  ) =>
    facts({
      team,
      items: [item('b', { points: share }), item('f', { role: 'frontend', points: 100 - share })],
    });

  it('fires from 15 % of the points for a one-person role, impact 4 from 40 %', () => {
    expect(find(withShare(14), 'BUS_FACTOR:backend')).toBeUndefined();
    expect(find(withShare(15), 'BUS_FACTOR:backend')).toMatchObject({ probability: 2, impact: 3 });
    expect(find(withShare(39), 'BUS_FACTOR:backend')).toMatchObject({ impact: 3 });
    expect(find(withShare(40), 'BUS_FACTOR:backend')).toMatchObject({
      impact: 4,
      category: 'TEAM',
      owner: 'project-lead',
      strategy: 'REDUCE',
      clientVisible: false,
      action: { kind: 'TASK' },
    });
  });

  it('does not fire when another role covers it, or with two people', () => {
    const covered = withShare(50, [
      { role: 'backend', people: 1, alsoDoes: [] },
      { role: 'frontend', people: 2, alsoDoes: ['backend'] },
    ]);
    expect(find(covered, 'BUS_FACTOR:backend')).toBeUndefined();
    expect(
      find(withShare(50, [{ role: 'backend', people: 2, alsoDoes: [] }]), 'BUS_FACTOR:backend'),
    ).toBeUndefined();
  });

  it('ignores descoped items in the share', () => {
    const f = facts({
      team: [
        { role: 'backend', people: 1, alsoDoes: [] },
        { role: 'frontend', people: 2, alsoDoes: [] },
      ],
      items: [
        item('b', { points: 10 }),
        item('old', { points: 80, status: 'DESCOPED' }),
        item('f', { role: 'frontend', points: 90 }),
      ],
    });
    expect(find(f, 'BUS_FACTOR:backend')).toBeUndefined();
  });

  it('writes the text in French and English', () => {
    const f = withShare(42);
    expect(find(f, 'BUS_FACTOR:backend', 'fr')!.cause).toBe(
      'Une seule personne tient le rôle Développeur back-end et porte 42 % des points.',
    );
    expect(find(f, 'BUS_FACTOR:backend', 'fr')!.consequence).toBe('Une absence bloquerait la livraison.');
    expect(find(f, 'BUS_FACTOR:backend')!.cause).toBe(
      'One person holds the Backend developer role and 42% of the points.',
    );
    expect(find(f, 'BUS_FACTOR:backend')!.evidence).toBe(
      'Backend developer: 1 person, 42% of the points (42 of 100)',
    );
  });

  it('is not checked without a team', () => {
    expect(run(facts({ items: [item('b', { points: 50 })] })).inputs.map((i) => i.key)).toContain('team');
  });
});

describe('CRITICAL_PATH', () => {
  const chain: PlanWarning = { kind: 'LONG_CHAIN', itemIds: ['a', 'b', 'c'], message: '' };
  const items = [item('a', { role: 'mobile' }), item('b'), item('c')];

  it("fires on the planner's LONG_CHAIN warning, owned by the first item's role", () => {
    const s = find(
      facts({
        plan: plan({ warnings: [chain] }),
        items,
        team: [{ role: 'mobile', people: 1, alsoDoes: [] }],
      }),
      'CRITICAL_PATH',
    )!;
    expect(s).toMatchObject({
      probability: 3,
      impact: 3,
      owner: 'mobile',
      strategy: 'REDUCE',
      clientVisible: true,
      relatedItemIds: ['a', 'b', 'c'],
    });
    expect(s.action).toEqual({ kind: 'SPIKE', text: 'Spike on “Item a”, and remove avoidable dependencies' });
    expect(s.evidence).toBe('Item a → Item b → Item c');
  });

  it('falls back to the project lead when the role is not in the team', () => {
    expect(find(facts({ plan: plan({ warnings: [chain] }), items }), 'CRITICAL_PATH')!.owner).toBe(
      'project-lead',
    );
  });

  it('does not fire without the warning', () => {
    expect(find(facts({ plan: plan(), items }), 'CRITICAL_PATH')).toBeUndefined();
  });
});

describe('BIG_ITEMS', () => {
  it('fires on 13-point items, impact 3 when one is MUST, owned by the biggest one’s role', () => {
    const team = [{ role: 'frontend', people: 2, alsoDoes: [] }];
    const should = find(
      facts({ team, items: [item('a', { points: 8 }), item('b', { points: 13, role: 'frontend' })] }),
      'BIG_ITEMS',
    )!;
    expect(should).toMatchObject({
      probability: 3,
      impact: 2,
      owner: 'frontend',
      category: 'TECHNICAL',
      clientVisible: false,
      relatedItemIds: ['b'],
    });
    const must = find(
      facts({
        team,
        items: [item('b', { points: 13, role: 'frontend' }), item('c', { points: 13, priority: 'MUST' })],
      }),
      'BIG_ITEMS',
    )!;
    expect(must).toMatchObject({ impact: 3, owner: 'project-lead', relatedItemIds: ['c', 'b'] });
  });

  it('leaves out descoped items and mitigation buffers', () => {
    const f = facts({
      items: [item('a', { points: 13, status: 'DESCOPED' }), item('b', { points: 13, isMitigation: true })],
    });
    expect(find(f, 'BIG_ITEMS')).toBeUndefined();
  });
});

describe('UNCOVERED, NO_TEST_CASES, SPEC_REVIEW, UNRESOLVED_DEPS', () => {
  it('UNCOVERED is client-owned and visible, citing the codes', () => {
    const s = find(facts({ uncoveredCodes: ['F-10', 'F-2'] }), 'UNCOVERED')!;
    expect(s).toMatchObject({
      probability: 3,
      impact: 3,
      owner: 'client',
      strategy: 'AVOID',
      clientVisible: true,
      relatedCodes: ['F-2', 'F-10'],
    });
    expect(s.action?.kind).toBe('DECISION');
  });

  it('NO_TEST_CASES is internal, owned by qa when the team has it', () => {
    const f = facts({ testPlan: { untestedCodes: ['F-1'] } });
    expect(find(f, 'NO_TEST_CASES')).toMatchObject({
      probability: 3,
      impact: 2,
      category: 'QUALITY',
      owner: 'project-lead',
      clientVisible: false,
    });
    expect(find({ ...f, team: [{ role: 'qa', people: 1, alsoDoes: [] }] }, 'NO_TEST_CASES')!.owner).toBe(
      'qa',
    );
  });

  it('NO_TEST_CASES needs a test plan, and says so when there is none', () => {
    expect(run(facts()).inputs.map((i) => i.key)).toContain('tests');
    expect(find(facts({ testPlan: { untestedCodes: [] } }), 'NO_TEST_CASES')).toBeUndefined();
  });

  it('SPEC_REVIEW and UNRESOLVED_DEPS list their items', () => {
    const f = facts({
      items: [item('a', { needsReview: true }), item('b', { unresolvedDeps: 2 }), item('c')],
    });
    expect(find(f, 'SPEC_REVIEW')).toMatchObject({
      probability: 3,
      impact: 2,
      relatedItemIds: ['a'],
      clientVisible: false,
    });
    expect(find(f, 'UNRESOLVED_DEPS')).toMatchObject({
      probability: 2,
      impact: 2,
      relatedItemIds: ['b'],
      clientVisible: false,
    });
  });
});

describe('SCOPE_GROWTH', () => {
  const version = (net: number, version = 2) => ({
    version,
    appliedDelta: { pointsAdded: net + 2, pointsRemoved: 2, net, pointsBefore: 100 },
  });

  it('fires from a net 10 % growth, P4 from 25 %', () => {
    expect(find(facts({ specVersions: [version(9)] }), 'SCOPE_GROWTH')).toBeUndefined();
    expect(find(facts({ specVersions: [version(10)] }), 'SCOPE_GROWTH')).toMatchObject({
      probability: 3,
      impact: 3,
      strategy: 'TRANSFER',
      clientVisible: true,
      action: { kind: 'CONTRACT' },
    });
    expect(find(facts({ specVersions: [version(24)] }), 'SCOPE_GROWTH')!.probability).toBe(3);
    expect(find(facts({ specVersions: [version(25)] }), 'SCOPE_GROWTH')!.probability).toBe(4);
  });

  it('adds the versions up against the first applied version’s points', () => {
    const f = facts({
      specVersions: [
        version(6),
        { version: 3, appliedDelta: { pointsAdded: 4, pointsRemoved: 0, net: 4, pointsBefore: 106 } },
      ],
    });
    expect(find(f, 'SCOPE_GROWTH')!.evidence).toBe('v2: +8 / −2 · v3: +4 / −0');
  });

  it('skips a version applied before this feature and lists it', () => {
    const result = run(facts({ specVersions: [{ version: 2, appliedDelta: null }] }));
    expect(result.signals.find((s) => s.key === 'SCOPE_GROWTH')).toBeUndefined();
    expect(result.inputs).toContainEqual({
      key: 'scope:v2',
      message: 'Scope growth not checked for v2: applied before this feature',
    });
  });
});

describe('scopeGrowth', () => {
  const delta = (net: number, pointsBefore: number) => ({ pointsAdded: net, pointsRemoved: 0, net, pointsBefore });

  it('sums the net growth against the first version that stored its delta', () => {
    expect(scopeGrowth([{ appliedDelta: null }, { appliedDelta: delta(6, 100) }, { appliedDelta: delta(4, 106) }])).toEqual({ net: 10, base: 100, ratio: 0.1 });
  });

  it('is null without a delta or with no points before', () => {
    expect(scopeGrowth([])).toBeNull();
    expect(scopeGrowth([{ appliedDelta: null }])).toBeNull();
    expect(scopeGrowth([{ appliedDelta: delta(5, 0) }])).toBeNull();
  });
});

describe('OVERLOAD', () => {
  const team = [{ role: 'backend', people: 2, alsoDoes: [] }];

  it('fires on an OVERLOADED warning or at 95 % of capacity across the plan', () => {
    const warning: PlanWarning = {
      kind: 'OVERLOADED',
      sprint: 1,
      role: 'backend',
      used: 30,
      capacity: 20,
      message: '',
    };
    const s = find(
      facts({ team, plan: plan({ warnings: [warning], load: { backend: { used: 50, capacity: 100 } } }) }),
      'OVERLOAD:backend',
    )!;
    expect(s).toMatchObject({ probability: 3, impact: 2, category: 'TEAM', clientVisible: false });
    expect(s.cause).toBe('The Backend developer role is over capacity in sprint 2.');
    expect(
      find(
        facts({ team, plan: plan({ load: { backend: { used: 95, capacity: 100 } } }) }),
        'OVERLOAD:backend',
      ),
    ).toBeDefined();
    expect(
      find(
        facts({ team, plan: plan({ load: { backend: { used: 94, capacity: 100 } } }) }),
        'OVERLOAD:backend',
      ),
    ).toBeUndefined();
  });
});

describe('computeRiskSignals', () => {
  const busy: RiskFacts = facts({
    plan: plan({
      deadline: { date: '2027-01-04', met: false, daysLate: 4 },
      warnings: [{ kind: 'LONG_CHAIN', itemIds: ['a', 'b', 'c'], message: '' }],
    }),
    team: [
      { role: 'backend', people: 1, alsoDoes: [] },
      { role: 'qa', people: 1, alsoDoes: [] },
    ],
    items: [
      item('a', { points: 13 }),
      item('b', { needsReview: true }),
      item('c', { unresolvedDeps: 1, role: 'qa' }),
    ],
    uncoveredCodes: ['F-1'],
    testPlan: { untestedCodes: ['F-2'] },
    specVersions: [
      { version: 2, appliedDelta: { pointsAdded: 5, pointsRemoved: 0, net: 5, pointsBefore: 20 } },
    ],
  });

  it('returns the rules in table order with stable keys', () => {
    expect(run(busy).signals.map((s) => s.key)).toEqual([
      'DEADLINE',
      'BUS_FACTOR:backend',
      'BUS_FACTOR:qa',
      'CRITICAL_PATH',
      'BIG_ITEMS',
      'UNCOVERED',
      'NO_TEST_CASES',
      'SCOPE_GROWTH',
      'SPEC_REVIEW',
      'UNRESOLVED_DEPS',
    ]);
  });

  it('gives the same output for the same facts', () => {
    expect(run(busy, 'fr')).toEqual(run(structuredClone(busy), 'fr'));
  });

  it('computes levels from the grid and writes every text in both languages', () => {
    for (const language of ['fr', 'en'] as const) {
      for (const s of run(busy, language).signals) {
        expect(s.title && s.cause && s.consequence && s.evidence && s.action?.text).toBeTruthy();
      }
    }
    expect(run(busy).signals.find((s) => s.key === 'DEADLINE')!.level).toBe('HIGH'); // P4 × I2, from the grid
    expect(run(busy, 'fr').signals.map((s) => s.title)).not.toEqual(
      run(busy, 'en').signals.map((s) => s.title),
    );
  });
});

describe('planFacts', () => {
  it('sums each role’s load over the sprints and keeps the deadline and warnings', () => {
    const config = {
      sprintWeeks: 1,
      startDate: '2027-01-04',
      focusFactor: 1,
      nonWorkingDays: [],
      deadline: '2027-01-08',
    };
    const result = planSprints({
      items: [
        {
          id: 'a',
          title: 'A',
          points: 5,
          role: 'backend',
          priority: 'MUST',
          epicOrder: 0,
          position: 0,
          dependsOn: [],
        },
        {
          id: 'b',
          title: 'B',
          points: 5,
          role: 'backend',
          priority: 'MUST',
          epicOrder: 0,
          position: 1,
          dependsOn: [],
        },
      ],
      roles: [{ role: 'backend', people: 1, velocity: 5 }],
      config,
    });
    if (!result.ok) throw new Error('plan failed');
    const f = planFacts(result, config);
    expect(f).toMatchObject({
      sprintCount: 2,
      sprintDays: 5,
      endDate: '2027-01-15',
      load: { backend: { used: 10, capacity: 10 } },
    });
    expect(f.deadline).toEqual({ date: '2027-01-08', met: false, daysLate: 5 });
  });
});

describe('signalStates', () => {
  const signals = run(
    facts({
      uncoveredCodes: ['F-1'],
      items: [item('a', { needsReview: true }), item('b', { unresolvedDeps: 1 })],
    }),
  ).signals;
  const byKey = (key: string) => signals.find((s) => s.key === key)!;
  const register = (
    code: string,
    signalKey: string | null,
    over: Partial<RegisterRisk> = {},
  ): RegisterRisk => ({
    id: `id-${code}`,
    code,
    title: `Risk ${code}`,
    status: 'OPEN',
    signalKey,
    probability: 3,
    impact: 3,
    userScored: false,
    ...over,
  });

  it('marks NEW, TRACKED, RETURNED, DISMISSED and GONE', () => {
    const states = signalStates(
      signals,
      [
        register('R-01', 'UNCOVERED'),
        register('R-02', 'SPEC_REVIEW', { status: 'CLOSED' }),
        register('R-04', 'BUS_FACTOR:backend', { status: 'MITIGATING' }),
        register('R-03', 'DEADLINE'),
        register('R-05', 'OVERLOAD:qa', { status: 'CLOSED' }),
        register('R-06', null),
      ],
      ['UNRESOLVED_DEPS'],
    );
    expect(states.map((s) => [s.key, s.state, s.risk?.code ?? null])).toEqual([
      ['UNCOVERED', 'TRACKED', 'R-01'],
      ['SPEC_REVIEW', 'RETURNED', 'R-02'],
      ['UNRESOLVED_DEPS', 'DISMISSED', null],
      ['DEADLINE', 'GONE', 'R-03'],
      ['BUS_FACTOR:backend', 'GONE', 'R-04'],
    ]);
    expect(states.find((s) => s.state === 'GONE')!.finding).toBeNull();
    expect(states.find((s) => s.key === 'UNCOVERED')!.finding).toBe(byKey('UNCOVERED'));
  });

  it('is NEW when no risk carries the key', () => {
    expect(signalStates(signals, [], []).map((s) => s.state)).toEqual(['NEW', 'NEW', 'NEW']);
  });

  it('suggests code’s scores on a tracked risk until the user scores it by hand', () => {
    const spec: RiskSignal = byKey('SPEC_REVIEW'); // P3 I2
    expect(signalStates([spec], [register('R-01', 'SPEC_REVIEW')], [])[0]!.suggestion).toEqual({
      probability: 3,
      impact: 2,
    });
    expect(
      signalStates([spec], [register('R-01', 'SPEC_REVIEW', { impact: 2 })], [])[0]!.suggestion,
    ).toBeNull();
    expect(
      signalStates([spec], [register('R-01', 'SPEC_REVIEW', { userScored: true })], [])[0]!.suggestion,
    ).toBeNull();
  });

  it('keeps a tracked risk tracked even when its key is dismissed', () => {
    expect(signalStates([byKey('UNCOVERED')], [register('R-01', 'UNCOVERED')], ['UNCOVERED'])[0]!.state).toBe(
      'TRACKED',
    );
  });
});
