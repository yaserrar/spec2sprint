import { describe, expect, it } from 'vitest';
import { TEST_KINDS, TEST_LEVELS, TEST_MODES } from '~/lib/ai-schemas';
import { TEST_PRIORITIES, TEST_RESULTS, TEST_STATUSES } from '~/schemas/tests';
import {
  BULK_NOTE,
  numberedSteps,
  resultNoteText,
  TEST_LABELS,
  testCasesCsv,
  testCsvFileName,
  type CsvCase,
  type CsvItem,
  type TestCsvInput,
} from './test-csv';

const tc = (code: string, over: Partial<CsvCase> = {}): CsvCase => ({
  code,
  title: 'Rejects a slot in the past',
  kind: 'EDGE',
  level: 'API',
  mode: 'AUTOMATED',
  priority: 'HIGH',
  criterionIndex: 1,
  criterionText: 'A slot in the past is refused',
  requirementCodes: [],
  preconditions: 'A patient is signed in',
  steps: ['Open the booking page', "Pick yesterday's 10:00 slot"],
  expected: 'The slot is refused with "Choose a future date"',
  testData: 'Date: yesterday',
  status: 'REVIEWED',
  result: 'FAILED',
  resultSprint: 1,
  resultNote: 'Accepted on Safari',
  defectKey: 'SCRUM-88',
  ...over,
});

const item = (over: Partial<CsvItem> = {}): CsvItem => ({
  title: 'Book an appointment',
  status: 'ACTIVE',
  jiraKey: 'SCRUM-31',
  requirementCodes: ['F-10', 'RG-10.3'],
  acceptanceCriteria: ['A patient can book a free slot', 'A slot in the past is refused'],
  cases: [],
  ...over,
});

const parse = (csv: string) => csv.split('\r\n');

describe('testCasesCsv', () => {
  const input: TestCsvInput = {
    epics: [{ title: 'Appointment booking', items: [item({ cases: [tc('TC-012')] })] }],
  };

  it('has no BOM (the service adds it), uses CRLF and ends with a line break', () => {
    const csv = testCasesCsv(input, 'en', { drafts: false });
    expect(csv.startsWith('Code,Epic,Item,')).toBe(true);
    expect(csv.endsWith('\r\n')).toBe(true);
    expect(parse(csv)).toHaveLength(3);
  });

  it('writes the English headers and values', () => {
    const [header, row] = parse(testCasesCsv(input, 'en', { drafts: false }));
    expect(header).toBe(
      'Code,Epic,Item,Jira key,Requirements,Criterion #,Acceptance criterion,Title,Kind,Level,Mode,Priority,Preconditions,Steps,Expected result,Test data,Status,Result,Run in sprint,Defect,Comment',
    );
    expect(row).toBe(
      [
        'TC-012',
        'Appointment booking',
        'Book an appointment',
        'SCRUM-31',
        '"F-10, RG-10.3"',
        '2',
        'A slot in the past is refused',
        'Rejects a slot in the past',
        'Edge case',
        'API',
        'Automated',
        'High',
        'A patient is signed in',
        `"1. Open the booking page\n2. Pick yesterday's 10:00 slot"`,
        '"The slot is refused with ""Choose a future date"""',
        'Date: yesterday',
        'Reviewed',
        'Failed',
        'Sprint 2',
        'SCRUM-88',
        'Accepted on Safari',
      ].join(','),
    );
  });

  it('writes the French headers and values, never a raw enum', () => {
    const csv = testCasesCsv(input, 'fr', { drafts: false });
    const [header, row] = parse(csv);
    expect(header).toBe(
      "Code,Epic,Ticket,Clé Jira,Exigences,N° critère,Critère d'acceptation,Titre,Type de cas,Niveau,Mode,Priorité,Prérequis,Étapes,Résultat attendu,Jeu de données,Statut,Résultat,Sprint d'exécution,Anomalie,Commentaire",
    );
    expect(row).toContain(',Cas limite,API,Automatisé,Haute,');
    expect(row).toContain(',Relu,Échoué,Sprint 2,SCRUM-88,');
    for (const raw of ['EDGE', 'AUTOMATED', 'HIGH', 'REVIEWED', 'FAILED']) expect(csv).not.toContain(raw);
  });

  it('has a French and English label for every value', () => {
    for (const lang of ['fr', 'en'] as const) {
      const labels = TEST_LABELS[lang];
      for (const kind of TEST_KINDS) expect(labels.kinds[kind]).toBeTruthy();
      for (const level of TEST_LEVELS) expect(labels.levels[level]).toBeTruthy();
      for (const mode of TEST_MODES) expect(labels.modes[mode]).toBeTruthy();
      for (const priority of TEST_PRIORITIES) expect(labels.priorities[priority]).not.toBe(priority);
      for (const status of TEST_STATUSES) expect(labels.statuses[status]).not.toBe(status);
      for (const result of TEST_RESULTS) expect(labels.results[result]).not.toBe(result);
    }
  });

  it('cites the case codes of a non-functional case, else the item codes; leaves item-wide criteria empty', () => {
    const nf = tc('TC-002', {
      kind: 'NON_FUNCTIONAL',
      criterionIndex: null,
      criterionText: '',
      requirementCodes: ['NFR-1'],
      result: 'NOT_RUN',
      resultSprint: null,
      resultNote: null,
      defectKey: null,
    });
    const [, row] = parse(
      testCasesCsv({ epics: [{ title: 'E', items: [item({ cases: [nf] })] }] }, 'en', { drafts: false }),
    );
    expect(row).toMatch(/^TC-002,E,Book an appointment,SCRUM-31,NFR-1,,,/);
    expect(row).toMatch(/,Reviewed,Not run,,,$/);
  });

  it('puts every step, numbered, in one cell', () => {
    expect(numberedSteps(['One', 'Two', 'Three'])).toBe('1. One\n2. Two\n3. Three');
  });

  it('defuses formula injection', () => {
    const hostile = tc('TC-001', {
      title: '=HYPERLINK("http://x")',
      preconditions: '+1+1',
      testData: '-2',
      expected: '@SUM(A1) is shown on the page',
      steps: ['Click'],
    });
    const [, row] = parse(
      testCasesCsv({ epics: [{ title: 'E', items: [item({ cases: [hostile] })] }] }, 'en', { drafts: false }),
    );
    expect(row).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(row).toContain(",'+1+1,");
    expect(row).toContain(",'-2,");
    expect(row).toContain(",'@SUM(A1) is shown on the page,");
  });

  it('includes drafts only with the flag, and never descoped items', () => {
    const data: TestCsvInput = {
      epics: [
        {
          title: 'E',
          items: [
            item({ cases: [tc('TC-003', { status: 'DRAFT', result: 'NOT_RUN' }), tc('TC-001')] }),
            item({ title: 'Removed', status: 'DESCOPED', cases: [tc('TC-002')] }),
          ],
        },
      ],
    };
    const codes = (csv: string) =>
      parse(csv)
        .slice(1, -1)
        .map((line) => line.split(',')[0]);
    expect(codes(testCasesCsv(data, 'en', { drafts: false }))).toEqual(['TC-001']);
    expect(codes(testCasesCsv(data, 'en', { drafts: true }))).toEqual(['TC-001', 'TC-003']);
    expect(testCasesCsv(data, 'fr', { drafts: true })).toContain(',Brouillon,Non exécuté,');
  });

  it('orders cases by epic, item, then code', () => {
    const data: TestCsvInput = {
      epics: [
        { title: 'First', items: [item({ title: 'B', cases: [tc('TC-1000'), tc('TC-999')] })] },
        { title: 'Second', items: [item({ title: 'A', cases: [tc('TC-001')] })] },
      ],
    };
    expect(
      parse(testCasesCsv(data, 'en', { drafts: false }))
        .slice(1, -1)
        .map((line) => line.split(',')[0]),
    ).toEqual(['TC-999', 'TC-1000', 'TC-001']);
  });

  it('shows the bulk note in the reader language', () => {
    const bulk = tc('TC-001', { result: 'PASSED', resultNote: BULK_NOTE, defectKey: null });
    const data = { epics: [{ title: 'E', items: [item({ cases: [bulk] })] }] };
    expect(parse(testCasesCsv(data, 'fr', { drafts: false }))[1]).toMatch(
      /,Réussi,Sprint 2,,Marqué réussi en lot$/,
    );
    expect(parse(testCasesCsv(data, 'en', { drafts: false }))[1]).toMatch(
      /,Passed,Sprint 2,,Marked passed in bulk$/,
    );
    expect(resultNoteText(null, 'fr')).toBe('');
    expect(resultNoteText('Flaky on Firefox', 'fr')).toBe('Flaky on Firefox');
  });
});

describe('testCsvFileName', () => {
  it('names the file after the project, in the language', () => {
    expect(testCsvFileName('Atlas Clinic', 'fr')).toBe('atlas-clinic-cahier-de-recette.csv');
    expect(testCsvFileName('Atlas Clinic', 'en')).toBe('atlas-clinic-test-cases.csv');
    expect(testCsvFileName(' Café & Co. ', 'en')).toBe('cafe-co-test-cases.csv');
    expect(testCsvFileName('***', 'en')).toBe('project-test-cases.csv');
  });
});
