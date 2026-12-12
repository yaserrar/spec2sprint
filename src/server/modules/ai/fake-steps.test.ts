import { describe, expect, it } from 'vitest';
import { riskDraftSchema, testCaseDraftSchema, type RequirementType } from '~/lib/ai-schemas';
import { checkRisks, checkTestCases } from './checks';
import { fakeRisks, fakeTestCases } from './fake-drafts';
import type { ProjectContext, RisksInput, TestCasesInput } from './types';

/** The fake provider's test cases and risks (test-plan spec §6.3, §11.1). */

const project: ProjectContext = {
  name: 'Atlas Clinic',
  clientName: 'Atlas',
  context: '',
  roles: ['backend', 'frontend', 'mobile', 'qa'],
};

const TYPE_BY_PREFIX: Record<string, RequirementType> = {
  F: 'FEATURE',
  RG: 'BUSINESS_RULE',
  SCR: 'SCREEN',
  NFR: 'NON_FUNCTIONAL',
  OOS: 'OUT_OF_SCOPE',
};

/** The made-up sample spec (`scripts/make-sample-spec.mjs`, v1), as reviewed requirements. */
const SAMPLE: [string, string, string, string][] = [
  [
    'Accounts and login',
    'F-01',
    'Sign up with email',
    'A patient creates an account with first name, last name, email, phone number and a password of at least 10 characters.',
  ],
  [
    'Accounts and login',
    'RG-01.1',
    'Email confirmation',
    'The account is active only after the patient clicks the link sent by email. The link expires after 24 hours.',
  ],
  [
    'Accounts and login',
    'F-02',
    'Log in and log out',
    'A patient logs in with email and password and stays logged in for 30 days on the mobile app.',
  ],
  [
    'Accounts and login',
    'F-03',
    'Reset password',
    'A patient who forgot the password receives a reset link by email, valid for one hour.',
  ],
  [
    'Accounts and login',
    'F-04',
    'Family members',
    'A patient can add up to five family members (children, parents) and book for them.',
  ],
  [
    'Accounts and login',
    'SCR-01',
    'Login screen',
    'Email, password, a link to reset the password and a link to sign up.',
  ],
  [
    'Appointments',
    'F-10',
    'Search a doctor',
    'A patient searches doctors by specialty, practice and name, and sees the next available slot of each doctor.',
  ],
  [
    'Appointments',
    'F-11',
    'Book a slot',
    'A patient picks a free 20-minute slot, a reason for the visit and the person the appointment is for, then confirms.',
  ],
  [
    'Appointments',
    'RG-11.1',
    'No double booking',
    'A slot can be booked by only one patient. If two patients confirm the same slot, the second one is told it is no longer free.',
  ],
  ['Appointments', 'RG-11.2', 'Booking window', 'Slots can be booked from 2 hours to 60 days in advance.'],
  [
    'Appointments',
    'F-12',
    'Cancel or move an appointment',
    'A patient cancels or moves an appointment until 24 hours before it starts. Later, the practice must be called.',
  ],
  [
    'Appointments',
    'F-13',
    'My appointments',
    'A patient sees upcoming and past appointments, with the doctor, the practice address and a map link.',
  ],
  [
    'Appointments',
    'SCR-10',
    'Doctor profile',
    'Photo, specialty, languages spoken, practice address, fees and the calendar of free slots for the next 14 days.',
  ],
  [
    'Appointments',
    'SCR-11',
    'Booking confirmation',
    'Summary of the appointment with buttons to add it to the phone calendar and to cancel.',
  ],
  [
    'Payments',
    'F-20',
    'Deposit for new patients',
    'A first appointment with a doctor requires a 10 EUR deposit paid by card when booking. It is deducted from the consultation fee.',
  ],
  [
    'Payments',
    'RG-20.1',
    'Deposit refund',
    'The deposit is refunded automatically when the patient cancels more than 24 hours before the appointment, and kept otherwise.',
  ],
  ['Payments', 'F-21', 'Receipts', 'A patient downloads a PDF receipt for every payment from the app.'],
  [
    'Notifications',
    'F-30',
    'Appointment reminders',
    'The patient receives a push notification and an SMS 24 hours before the appointment, and a push notification 2 hours before.',
  ],
  [
    'Notifications',
    'F-31',
    'Changes by the practice',
    'When the practice moves or cancels an appointment, the patient is told at once by push and email.',
  ],
  [
    'Back office',
    'F-40',
    'Doctor calendars',
    'Front desk staff open and close slots for each doctor, by week, with recurring weekly patterns.',
  ],
  [
    'Back office',
    'F-41',
    'Book for a patient',
    'Front desk staff book, move or cancel an appointment on behalf of a patient who calls.',
  ],
  [
    'Back office',
    'F-42',
    'Daily list',
    'Each practice prints the list of the day’s appointments per doctor.',
  ],
  [
    'Back office',
    'RG-42.1',
    'Staff roles',
    'Front desk staff see the appointments of their practice only. Managers see all practices.',
  ],
  [
    'Quality requirements',
    'NFR-1',
    'Response time',
    'Search results and doctor calendars load in under 2 seconds on a 4G connection.',
  ],
  [
    'Quality requirements',
    'NFR-2',
    'Health data',
    'Personal and health data are hosted in the EU by a certified health data host and encrypted at rest.',
  ],
  [
    'Quality requirements',
    'NFR-3',
    'Platforms',
    'The mobile app supports iOS 16 and Android 11 and later. The website supports the last two versions of major browsers.',
  ],
  [
    'Not in this release',
    'OOS-1',
    'Video consultations',
    'Remote consultations by video are planned for a later release and are not part of this one.',
  ],
];

const requirements: RisksInput['requirements'] = SAMPLE.map(([module, code, title, text]) => ({
  code,
  type: TYPE_BY_PREFIX[code.split('-')[0]!]!,
  module,
  title,
  text,
}));
const req = (code: string) => {
  const r = requirements.find((x) => x.code === code)!;
  return { code: r.code, type: r.type, text: r.text };
};

const risksInput = (overrides: Partial<RisksInput> = {}): RisksInput => ({
  project,
  language: 'en',
  requirements,
  epics: [{ title: 'Appointments', items: [{ title: 'Book a slot', points: 5 }] }],
  plan: { endDate: '2027-03-12', deadline: '2027-03-19', sprints: 8 },
  team: [{ role: 'backend', people: 1 }],
  signals: [],
  ...overrides,
});

const testCasesInput: TestCasesInput = {
  project,
  epic: 'Appointments',
  checkedCodes: [],
  items: [
    {
      ref: 'I1',
      type: 'STORY',
      title: 'Search a doctor',
      description: 'Search by specialty, practice and name, on the search screen.',
      role: 'mobile',
      acceptanceCriteria: [
        'Results list doctors matching the specialty',
        'Each result shows the next available slot',
        'An empty search shows a message',
      ],
      requirements: [req('F-10'), req('NFR-1')],
    },
    {
      ref: 'I2',
      type: 'STORY',
      title: 'Book a slot',
      description: 'Pick a slot, a reason and the person, then confirm.',
      role: 'backend',
      acceptanceCriteria: [
        'A slot can be booked from 2 hours to 60 days in advance',
        'A slot already taken is refused with an error',
        'The booking is stored with its reason',
        'Book a slot works as described in F-11',
      ],
      requirements: [req('F-11'), req('RG-11.1'), req('RG-11.2'), req('NFR-1')],
    },
    {
      ref: 'I3',
      type: 'TASK',
      title: 'Recette of the booking journey',
      description: 'Manual acceptance run.',
      role: 'qa',
      acceptanceCriteria: [
        'Booking works on iOS',
        'Booking works on Android',
        'Cancelling works on both',
        'Moving works on both',
      ],
      requirements: [req('F-11'), req('NFR-3')],
    },
  ],
};

describe('fakeTestCases', () => {
  it('is deterministic and matches the schema', () => {
    const a = fakeTestCases(testCasesInput);
    expect(fakeTestCases(structuredClone(testCasesInput))).toEqual(a);
    expect(testCaseDraftSchema.parse(a)).toEqual(a);
  });

  it('gives one MAIN per criterion and passes checkTestCases', () => {
    const draft = fakeTestCases(testCasesInput);
    expect(checkTestCases(draft, testCasesInput)).toBeNull();
    for (const item of testCasesInput.items) {
      const cases = draft.items.find((e) => e.ref === item.ref)!.cases;
      const mains = cases.filter((c) => c.kind === 'MAIN').map((c) => c.criterion);
      expect(mains).toEqual(item.acceptanceCriteria.map((_, n) => n + 1));
    }
  });

  it('adds edge, error, permission and non-functional cases by the rules', () => {
    const [search, booking, recette] = fakeTestCases(testCasesInput).items.map((i) => i.cases);
    // A number or a limit word → EDGE; an error word → ERROR; a requirement code is not a number.
    expect(booking!.filter((c) => c.kind === 'EDGE').map((c) => c.criterion)).toEqual([1]);
    expect(booking!.filter((c) => c.kind === 'ERROR').map((c) => c.criterion)).toEqual([2]);
    expect(booking!.some((c) => c.criterion === 4 && c.kind !== 'MAIN')).toBe(false);
    // Stories get one permission case; tasks none.
    expect(search!.filter((c) => c.kind === 'PERMISSION').map((c) => c.title)).toEqual([
      'An anonymous user cannot search a doctor',
    ]);
    expect(recette!.some((c) => c.kind === 'PERMISSION')).toBe(false);
    // NFR-1 is checked on the first item of the epic that covers it only.
    expect(search!.filter((c) => c.kind === 'NON_FUNCTIONAL').map((c) => c.requirementCodes)).toEqual([
      ['NFR-1'],
    ]);
    expect(booking!.some((c) => c.kind === 'NON_FUNCTIONAL')).toBe(false);
    expect(recette!.filter((c) => c.kind === 'NON_FUNCTIONAL').map((c) => c.requirementCodes)).toEqual([
      ['NFR-3'],
    ]);
  });

  it('places cases on the pyramid', () => {
    const [search, booking, recette] = fakeTestCases(testCasesInput).items.map((i) => i.cases);
    // Screen words → the first MAIN case end to end, the rest through the API.
    expect(search!.filter((c) => c.kind === 'MAIN').map((c) => c.level)).toEqual(['E2E', 'API', 'API']);
    // A business rule → UNIT, always automated.
    expect(
      booking!.filter((c) => c.kind === 'MAIN').every((c) => c.level === 'UNIT' && c.mode === 'AUTOMATED'),
    ).toBe(true);
    // qa → manual, end to end up to the cap of 2.
    expect(recette!.every((c) => c.mode === 'MANUAL')).toBe(true);
    expect(recette!.filter((c) => c.level === 'E2E')).toHaveLength(2);
  });

  it('skips non-functional codes another item already checks, and keeps expected results verifiable', () => {
    const input: TestCasesInput = {
      ...testCasesInput,
      checkedCodes: ['NFR-1'],
      items: [{ ...testCasesInput.items[0]!, acceptanceCriteria: ['Search works as expected'] }],
    };
    const draft = fakeTestCases(input);
    expect(draft.items[0]!.cases.some((c) => c.kind === 'NON_FUNCTIONAL')).toBe(false);
    expect(checkTestCases(draft, input)).toBeNull();
  });
});

describe('fakeRisks', () => {
  it('is deterministic and matches the schema', () => {
    const a = fakeRisks(risksInput());
    expect(fakeRisks(risksInput())).toEqual(a);
    expect(riskDraftSchema.parse(a)).toEqual(a);
  });

  it('fires exactly the health-data, payment, messaging, authentication and performance rules on the sample spec', () => {
    const { risks } = fakeRisks(risksInput());
    expect(risks.map((r) => [r.category, r.relatedCodes])).toEqual([
      ['REGULATORY', ['F-01', 'F-02', 'F-03', 'F-04', 'F-10']],
      ['INTEGRATION', ['F-20', 'F-21']],
      ['INTEGRATION', ['F-30']],
      ['SECURITY', ['F-01', 'F-02', 'F-03', 'SCR-01']],
      ['PERFORMANCE', ['NFR-1']],
    ]);
    expect(checkRisks({ risks }, risksInput())).toBeNull();
  });

  it('writes in the chosen language, with owners from the team', () => {
    const fr = fakeRisks(risksInput({ language: 'fr' })).risks;
    expect(fr[1]!.title).toBe('Intégration du prestataire de paiement retardée');
    expect(fr.map((r) => r.owner)).toEqual(['project-lead', 'backend', 'backend', 'backend', 'backend']);
    const noBackend = fakeRisks(risksInput({ project: { ...project, roles: ['mobile'] } })).risks;
    expect(noBackend.every((r) => r.owner === 'project-lead')).toBe(true);
  });

  it('gives zero risks, still valid, when no keyword matches', () => {
    const input = risksInput({
      requirements: [
        {
          code: 'F-1',
          type: 'FEATURE',
          module: 'Core',
          title: 'Export a report',
          text: 'A manager exports the monthly report as a spreadsheet.',
        },
      ],
    });
    const draft = fakeRisks(input);
    expect(draft.risks).toEqual([]);
    expect(checkRisks(draft, input)).toBeNull();
  });

  it('matches the other rules, French phrases included, and skips a rule a computed signal repeats', () => {
    const input = risksInput({
      language: 'fr',
      requirements: [
        {
          code: 'F-1',
          type: 'FEATURE',
          module: 'Données',
          title: 'Reprise',
          text: 'Reprise de données depuis l’ancien logiciel.',
        },
        {
          code: 'F-2',
          type: 'FEATURE',
          module: 'Contenus',
          title: 'Textes',
          text: 'Les textes sont fournis par le client, format à confirmer.',
        },
      ],
    });
    expect(fakeRisks(input).risks.map((r) => [r.category, r.owner])).toEqual([
      ['TECHNICAL', 'backend'],
      ['SCOPE', 'client'],
      ['CLIENT', 'client'],
    ]);
    const signals = [{ key: 'UNCOVERED', category: 'SCOPE' as const, title: 'Exigences encore à préciser' }];
    const withSignal = { ...input, signals };
    const draft = fakeRisks(withSignal);
    expect(draft.risks.map((r) => r.category)).toEqual(['TECHNICAL', 'CLIENT']);
    expect(checkRisks(draft, withSignal)).toBeNull();
  });
});
