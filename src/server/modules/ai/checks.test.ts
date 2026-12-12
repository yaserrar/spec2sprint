import { describe, expect, it } from 'vitest';
import { riskDraftSchema, testCaseDraftSchema, type DraftRisk, type DraftTestCase } from '~/lib/ai-schemas';
import { clampScore } from '~/lib/risk/risk-matrix';
import { clipCases } from '~/lib/tests/test-cases';
import { checkRisks, checkTestCases } from './checks';
import type { ProjectContext, RisksInput, TestCasesInput } from './types';

/**
 * The checks of test-plan spec §6.2 against recorded responses: answers
 * shaped as Claude returns them (parsed by the step's schema), no network.
 */

const project: ProjectContext = {
  name: 'Atlas Clinic',
  clientName: null,
  context: '',
  roles: ['backend', 'mobile'],
};

const casesInput: TestCasesInput = {
  project,
  epic: 'Appointments',
  checkedCodes: [],
  items: [
    {
      ref: 'I1',
      type: 'STORY',
      title: 'Book a slot',
      description: '',
      role: 'mobile',
      acceptanceCriteria: [
        'Slots can be booked from 2 hours to 60 days in advance',
        'A slot already taken is refused',
      ],
      requirements: [
        { code: 'F-11', type: 'FEATURE', text: 'A patient picks a free slot and confirms.' },
        { code: 'NFR-1', type: 'NON_FUNCTIONAL', text: 'Calendars load in under 2 seconds.' },
      ],
    },
    {
      ref: 'I2',
      type: 'TASK',
      title: 'Slot locking',
      description: '',
      role: 'backend',
      acceptanceCriteria: ['Two confirmations of one slot: the second is refused with 409'],
      requirements: [
        { code: 'RG-11.1', type: 'BUSINESS_RULE', text: 'A slot can be booked by only one patient.' },
      ],
    },
  ],
};

const tc = (overrides: Partial<DraftTestCase>): DraftTestCase => ({
  criterion: 1,
  kind: 'MAIN',
  level: 'API',
  mode: 'AUTOMATED',
  requirementCodes: [],
  title: 'Books a free slot',
  preconditions: 'A patient is signed in',
  steps: ['Pick a free slot tomorrow at 10:00', 'Confirm'],
  expected: 'The booking is stored and the confirmation screen shows the slot',
  testData: '',
  ...overrides,
});

/** A valid answer, as recorded. */
const RECORDED_CASES = {
  items: [
    {
      ref: 'I1',
      cases: [
        tc({ criterion: 1, title: 'Books a slot 2 hours ahead', level: 'E2E' }),
        tc({
          criterion: 1,
          kind: 'EDGE',
          title: 'Refuses a slot 1 hour ahead',
          expected: 'Status 422 with "Too late to book this slot"',
          testData: '1 h 59 min (over), 2 h (limit)',
        }),
        tc({
          criterion: 2,
          title: 'Refuses a taken slot',
          expected: 'The slot shows "No longer free" and no booking is stored',
        }),
        tc({
          criterion: null,
          kind: 'PERMISSION',
          title: 'Anonymous user cannot book',
          expected: 'Status 401 and no booking is stored',
        }),
        tc({
          criterion: null,
          kind: 'NON_FUNCTIONAL',
          requirementCodes: ['NFR-1'],
          title: 'Calendar loads fast',
          expected: 'The calendar renders in under 2 seconds on 4G',
        }),
      ],
    },
    {
      ref: 'I2',
      cases: [
        tc({
          criterion: 1,
          level: 'UNIT',
          title: 'Second confirmation refused',
          expected: 'The second call returns 409 and one booking exists',
        }),
      ],
    },
  ],
};

/** The recorded answer with one item's cases replaced. */
const withCases = (ref: string, cases: DraftTestCase[]) =>
  testCaseDraftSchema.parse({ items: RECORDED_CASES.items.map((i) => (i.ref === ref ? { ref, cases } : i)) });

describe('checkTestCases', () => {
  it('accepts a valid recorded answer', () => {
    expect(checkTestCases(testCaseDraftSchema.parse(RECORDED_CASES), casesInput)).toBeNull();
  });

  it('refuses an unknown or repeated ref, and an item with no case', () => {
    const unknown = testCaseDraftSchema.parse({
      items: [...RECORDED_CASES.items, { ref: 'I9', cases: [tc({})] }],
    });
    expect(checkTestCases(unknown, casesInput)).toMatch(/refs don't exist: I9/);
    const repeated = testCaseDraftSchema.parse({ items: [...RECORDED_CASES.items, RECORDED_CASES.items[1]] });
    expect(checkTestCases(repeated, casesInput)).toMatch(/repeated: I2/);
    const missing = testCaseDraftSchema.parse({ items: [RECORDED_CASES.items[0]] });
    expect(checkTestCases(missing, casesInput)).toMatch(/none for I2/);
  });

  it('refuses a bad criterion number, and a criterion without exactly one MAIN', () => {
    expect(checkTestCases(withCases('I2', [tc({ criterion: 2 })]), casesInput)).toMatch(
      /I2: criterion must be from 1 to 1/,
    );
    expect(checkTestCases(withCases('I2', [tc({ criterion: 0 })]), casesInput)).toMatch(
      /criterion must be from 1 to 1/,
    );
    const twoMains = withCases('I2', [tc({ criterion: 1 }), tc({ criterion: 1, title: 'Another main' })]);
    expect(checkTestCases(twoMains, casesInput)).toMatch(/criterion 1 needs exactly one MAIN case \(has 2\)/);
    const noMain = withCases('I2', [tc({ kind: 'EDGE' })]);
    expect(checkTestCases(noMain, casesInput)).toMatch(/has 0/);
    const nullMain = withCases('I2', [tc({}), tc({ criterion: null, title: 'Item-wide main' })]);
    expect(checkTestCases(nullMain, casesInput)).toMatch(/criterion can't be null/);
  });

  it('refuses requirement codes on a MAIN case, and codes the item does not cover', () => {
    const onMain = withCases('I2', [tc({ requirementCodes: ['RG-11.1'] })]);
    expect(checkTestCases(onMain, casesInput)).toMatch(/only NON_FUNCTIONAL cases cite requirementCodes/);
    const foreign = withCases('I2', [
      tc({}),
      tc({ criterion: null, kind: 'NON_FUNCTIONAL', requirementCodes: ['NFR-1'] }),
    ]);
    expect(checkTestCases(foreign, casesInput)).toMatch(/I2: cites codes it doesn't cover \(NFR-1\)/);
  });

  it('refuses three E2E cases, bad step counts and vague expected results (en, fr)', () => {
    const e2e = withCases('I1', [
      tc({ criterion: 1, level: 'E2E' }),
      tc({ criterion: 2, level: 'E2E' }),
      tc({ criterion: null, kind: 'PERMISSION', level: 'E2E' }),
    ]);
    expect(checkTestCases(e2e, casesInput)).toMatch(/at most 2 E2E cases \(has 3\)/);
    expect(checkTestCases(withCases('I2', [tc({ steps: [] })]), casesInput)).toMatch(/1 to 8 steps/);
    expect(
      checkTestCases(
        withCases('I2', [tc({ steps: Array.from({ length: 9 }, (_, n) => `Step ${n + 1}`) })]),
        casesInput,
      ),
    ).toMatch(/1 to 8 steps/);
    for (const expected of [
      'The booking works correctly',
      'Everything happens as expected',
      'La réservation fonctionne correctement',
      'Le créneau est pris comme prévu',
      'Saved',
    ]) {
      expect(checkTestCases(withCases('I2', [tc({ expected })]), casesInput)).toMatch(
        /expected results must be observable/,
      );
    }
  });

  it('accepts too many extras on a 12-criteria item: they are clipped later, never a MAIN', () => {
    const criteria = Array.from({ length: 12 }, (_, n) => `Rule ${n + 1} holds for the booking`);
    const input: TestCasesInput = {
      ...casesInput,
      items: [{ ...casesInput.items[1]!, ref: 'I1', acceptanceCriteria: criteria, requirements: [] }],
    };
    const cases = [
      ...criteria.flatMap((_, n) => [
        tc({ criterion: n + 1, title: `Main ${n + 1}` }),
        tc({ criterion: n + 1, kind: 'ERROR', title: `Error ${n + 1}` }),
      ]),
      tc({ criterion: null, kind: 'PERMISSION' }),
      tc({ criterion: null, kind: 'PERMISSION' }),
      tc({ criterion: null, kind: 'PERMISSION' }),
    ];
    const draft = testCaseDraftSchema.parse({ items: [{ ref: 'I1', cases }] });
    expect(checkTestCases(draft, input)).toBeNull();
    const kept = clipCases(draft.items[0]!.cases);
    expect(kept.filter((c) => c.kind === 'MAIN')).toHaveLength(12);
    expect(kept).toHaveLength(12 + 3 + 2);
  });
});

const risksInput: RisksInput = {
  project,
  language: 'en',
  requirements: [
    {
      code: 'F-20',
      type: 'FEATURE',
      module: 'Payments',
      title: 'Deposit',
      text: 'A 10 EUR deposit paid by card when booking.',
    },
    {
      code: 'NFR-2',
      type: 'NON_FUNCTIONAL',
      module: 'Quality',
      title: 'Health data',
      text: 'Health data are hosted by a certified host.',
    },
    {
      code: 'F-50',
      type: 'FEATURE',
      module: 'Content',
      title: 'Help pages',
      text: 'Help texts to be defined with the client.',
    },
  ],
  epics: [{ title: 'Payments', items: [{ title: 'Pay the deposit', points: 5 }] }],
  plan: null,
  team: [],
  signals: [{ key: 'BUS_FACTOR:backend', category: 'TEAM', title: 'Backend depends on one person' }],
};

const risk = (overrides: Partial<DraftRisk>): DraftRisk => ({
  category: 'INTEGRATION',
  title: 'Payment provider sandbox not available',
  cause: 'Because the payment sandbox is undocumented',
  consequence: 'the integration may slip by two weeks.',
  probability: 3,
  impact: 3,
  strategy: 'REDUCE',
  owner: 'backend',
  indicator: 'No sandbox credentials by sprint 2',
  contingency: 'Launch with payment at the practice',
  actions: [{ text: 'Prototype one payment in the sandbox', kind: 'SPIKE' }],
  relatedCodes: ['F-20'],
  ...overrides,
});

/** A valid answer, as recorded. */
const RECORDED_RISKS = {
  risks: [
    risk({}),
    risk({
      category: 'REGULATORY',
      title: 'Health data hosted without HDS certification',
      probability: 2,
      impact: 4,
      owner: 'project-lead',
      strategy: 'AVOID',
      relatedCodes: ['NFR-2'],
    }),
    risk({
      category: 'CLIENT',
      title: 'Help texts delivered late',
      owner: 'client',
      relatedCodes: [],
      actions: [{ text: 'Agree on a delivery date', kind: 'DECISION' }],
    }),
  ],
};

const risks = (...list: DraftRisk[]) => riskDraftSchema.parse({ risks: list });

describe('checkRisks', () => {
  it('accepts a valid recorded answer, and an empty one', () => {
    expect(checkRisks(riskDraftSchema.parse(RECORDED_RISKS), risksInput)).toBeNull();
    expect(checkRisks(risks(), risksInput)).toBeNull();
  });

  it('refuses an unknown code', () => {
    expect(checkRisks(risks(risk({ relatedCodes: ['F-99'] })), risksInput)).toMatch(
      /codes don't exist: F-99/,
    );
  });

  it('refuses an uncited regulatory risk', () => {
    expect(checkRisks(risks(risk({ category: 'REGULATORY', relatedCodes: [] })), risksInput)).toMatch(
      /must cite at least one requirement code/,
    );
  });

  it('refuses an unknown owner', () => {
    expect(checkRisks(risks(risk({ owner: 'architect' })), risksInput)).toMatch(
      /owner must be one of backend, mobile, project-lead, client/,
    );
  });

  it('refuses more than 12 risks and two risks with the same title', () => {
    const many = Array.from({ length: 13 }, (_, n) =>
      risk({ title: `Distinct risk number ${n} ${'x'.repeat(n + 1)}` }),
    );
    expect(checkRisks(risks(...many), risksInput)).toMatch(/at most 12 risks \(got 13\)/);
    const twice = risks(risk({}), risk({ title: 'Payment provider sandbox not available yet' }));
    expect(checkRisks(twice, risksInput)).toMatch(/are the same risk/);
  });

  it('refuses a duplicate of a computed signal (same category, similar title)', () => {
    const repeat = risks(
      risk({ category: 'TEAM', title: 'Backend depends on a single person', relatedCodes: [] }),
    );
    expect(checkRisks(repeat, risksInput)).toMatch(/repeats a risk code already found/);
    const otherCategory = risks(
      risk({ category: 'TECHNICAL', title: 'Backend depends on a single person', relatedCodes: [] }),
    );
    expect(checkRisks(otherCategory, risksInput)).toBeNull();
  });

  it('never refuses a probability of 5: the job clamps it', () => {
    const answer = risks(risk({ probability: 5, impact: 0 }));
    expect(checkRisks(answer, risksInput)).toBeNull();
    expect([clampScore(answer.risks[0]!.probability), clampScore(answer.risks[0]!.impact)]).toEqual([4, 1]);
  });
});
