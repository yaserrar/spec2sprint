import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { playwrightCaseCount, playwrightFiles, playwrightZipName, type PlaywrightCase, type PlaywrightInput, type PlaywrightItem } from './playwright-export';

const tc = (code: string, over: Partial<PlaywrightCase> = {}): PlaywrightCase => ({
  code,
  title: 'Rejects a slot in the past',
  level: 'E2E',
  mode: 'AUTOMATED',
  priority: 'HIGH',
  criterionIndex: 1,
  requirementCodes: [],
  preconditions: 'A patient is signed in',
  steps: ['Open the booking page', "Pick yesterday's 10:00 slot"],
  expected: 'The slot is refused with "Choose a future date"',
  testData: '',
  status: 'REVIEWED',
  ...over,
});

const item = (over: Partial<PlaywrightItem> = {}): PlaywrightItem => ({
  title: 'Book an appointment',
  type: 'STORY',
  status: 'ACTIVE',
  jiraKey: 'SCRUM-31',
  requirementCodes: ['F-10'],
  cases: [],
  ...over,
});

const input = (epics: PlaywrightInput['epics']): PlaywrightInput => ({ projectName: 'Atlas Clinic', date: '2026-12-11', epics });

/** Syntax errors of a generated file, as `tsc` would report them. */
const diagnostics = (content: string) =>
  ts
    .transpileModule(content, { reportDiagnostics: true, compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } })
    .diagnostics?.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')) ?? [];

/** The fixture of the snapshot: two epics with exported cases, one without. */
const fixture = input([
  {
    title: 'Appointment booking',
    items: [
      item({
        cases: [
          tc('TC-012'),
          tc('TC-011', { title: 'Books a free slot', criterionIndex: 0, priority: 'MEDIUM', testData: 'Slot: tomorrow 10:00' }),
          tc('TC-013', { title: 'Loads the agenda in under 2 s', criterionIndex: null, requirementCodes: ['NFR-1', 'NFR-2'], preconditions: '' }),
        ],
      }),
      item({ title: 'Cancel an appointment', type: 'TASK', jiraKey: null, requirementCodes: [], cases: [tc('TC-020', { title: 'Cancels a booking', criterionIndex: 0 })] }),
    ],
  },
  { title: 'Billing', items: [item({ title: 'Pay an invoice', cases: [tc('TC-030', { level: 'API' })] })] },
  { title: 'Médecins & agendas', items: [item({ title: 'See a doctor’s week', cases: [tc('TC-040', { criterionIndex: 0, steps: ['Open the week view'] })] })] },
]);

describe('playwrightFiles', () => {
  it('writes the same files every time (golden file)', async () => {
    const files = playwrightFiles(fixture);
    expect(files.map((f) => f.path)).toEqual(['e2e/01-appointment-booking.spec.ts', 'e2e/03-medecins-agendas.spec.ts']);
    await expect(files.map((f) => `=== ${f.path}\n${f.content}`).join('\n')).toMatchFileSnapshot('./__snapshots__/playwright-export.golden.txt');
  });

  it('writes one file per epic, with only reviewed automated E2E cases of active items', () => {
    const files = playwrightFiles(
      input([
        {
          title: 'Booking',
          items: [
            item({
              cases: [
                tc('TC-001'),
                tc('TC-002', { status: 'DRAFT' }),
                tc('TC-003', { level: 'API' }),
                tc('TC-004', { level: 'UNIT' }),
                tc('TC-005', { mode: 'MANUAL' }),
              ],
            }),
            item({ title: 'Descoped', status: 'DESCOPED', cases: [tc('TC-006')] }),
          ],
        },
        { title: 'Only drafts', items: [item({ cases: [tc('TC-007', { status: 'DRAFT' })] })] },
        { title: 'Empty', items: [] },
      ]),
    );
    expect(files).toHaveLength(1);
    const content = files[0]!.content;
    expect(content).toContain('"TC-001 AC2 Rejects a slot in the past"');
    for (const code of ['TC-002', 'TC-003', 'TC-004', 'TC-005', 'TC-006', 'TC-007']) expect(content).not.toContain(code);
    expect(content.match(/^ {4}test\.fixme\($/gm)).toHaveLength(1);
  });

  it('returns no file when nothing is exported', () => {
    expect(playwrightFiles(input([{ title: 'Booking', items: [item({ cases: [tc('TC-001', { mode: 'MANUAL' })] })] }]))).toEqual([]);
    expect(playwrightFiles(input([]))).toEqual([]);
  });

  it('keeps a stable order: epic position, item position, case code', () => {
    const files = playwrightFiles(
      input([
        { title: 'B epic', items: [item({ title: 'Second item', cases: [tc('TC-1000'), tc('TC-999'), tc('TC-010')] }), item({ title: 'First item', cases: [tc('TC-002')] })] },
        { title: 'A epic', items: [item({ cases: [tc('TC-001')] })] },
      ]),
    );
    expect(files.map((f) => f.path)).toEqual(['e2e/01-b-epic.spec.ts', 'e2e/02-a-epic.spec.ts']);
    const content = files[0]!.content;
    const at = (text: string) => content.indexOf(text);
    expect(at('"TC-010 ')).toBeLessThan(at('"TC-999 '));
    expect(at('"TC-999 ')).toBeLessThan(at('"TC-1000 '));
    expect(at('"Story: Second item"')).toBeLessThan(at('"Story: First item"'));
  });

  it('writes the criterion number, tags and annotations', () => {
    const [file] = playwrightFiles(
      input([
        {
          title: 'Booking',
          items: [
            item({
              cases: [
                tc('TC-012', { priority: 'LOW' }),
                tc('TC-013', { criterionIndex: null, requirementCodes: ['NFR-1'] }),
              ],
            }),
            item({ title: 'Not pushed', jiraKey: null, requirementCodes: [], cases: [tc('TC-020')] }),
          ],
        },
      ]),
    );
    const content = file!.content;
    expect(content).toContain('"TC-012 AC2 Rejects a slot in the past"');
    expect(content).toContain('{ tag: ["@tc-012", "@low"], annotation: [{ type: "issue", description: "SCRUM-31" }, { type: "requirement", description: "F-10" }] }');
    expect(content).toContain('"TC-013 Rejects a slot in the past"');
    expect(content).toContain('{ type: "requirement", description: "NFR-1" }');
    expect(content).toContain('{ tag: ["@tc-020", "@high"] },');
  });

  it('keeps hostile text inert and every file transpiles with no diagnostics', () => {
    const hostile = 'Évil "quote" `tick` ${process.exit(1)} \\ */ </script>\u2028line\u2029para\r\n// done';
    const files = playwrightFiles({
      projectName: `Atlas\nimport fs from 'fs'; "Clinic"`,
      date: '2026-12-11',
      epics: [
        {
          title: hostile,
          items: [
            item({
              title: hostile,
              type: 'TASK',
              jiraKey: hostile,
              requirementCodes: [hostile],
              cases: [tc(`TC-001`, { title: hostile, preconditions: hostile, testData: hostile, expected: hostile, steps: [hostile, '"); process.exit(1); ("'] })],
            }),
          ],
        },
      ],
    });
    expect(files).toHaveLength(1);
    const { path, content } = files[0]!;
    expect(path).toMatch(/^e2e\/01-[a-z0-9-]+\.spec\.ts$/);
    expect(diagnostics(content)).toEqual([]);
    expect(content).not.toMatch(/[\u2028\u2029\r]/);
    // Only the generated lines start code: nothing from the user lands outside a string or a comment.
    const statements = ts.createSourceFile('x.ts', content, ts.ScriptTarget.ES2022).statements;
    expect(statements.map((s) => ts.SyntaxKind[s.kind])).toEqual(['ImportDeclaration', 'ExpressionStatement']);
    expect(content.split('\n')[0]).toBe(`// Generated by Spec2Sprint from "Atlas import fs from 'fs'; "Clinic"" on 2026-12-11.`);
    // The strings read back as typed.
    const literals: string[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isStringLiteral(node)) literals.push(node.text);
      ts.forEachChild(node, visit);
    };
    statements.forEach(visit);
    expect(literals).toContain(`Epic: ${hostile}`);
    expect(literals).toContain(`Task: ${hostile}`);
    expect(literals).toContain(`TC-001 AC2 ${hostile}`);
    expect(literals).toContain(hostile);
    expect(literals).toContain('"); process.exit(1); ("');
  });

  it('transpiles the fixture with no diagnostics', () => {
    for (const file of playwrightFiles(fixture)) expect(diagnostics(file.content), file.path).toEqual([]);
  });

  it('names files after the epic, cut and with a fallback', () => {
    const files = playwrightFiles(
      input([
        { title: '!!!', items: [item({ cases: [tc('TC-001')] })] },
        { title: 'A very long epic title '.repeat(6), items: [item({ cases: [tc('TC-002')] })] },
      ]),
    );
    expect(files[0]!.path).toBe('e2e/01-epic.spec.ts');
    const slug = files[1]!.path.slice('e2e/02-'.length, -'.spec.ts'.length);
    expect(slug.length).toBeLessThanOrEqual(60);
    expect(slug).toMatch(/^a-very-long-epic-title-[a-z0-9-]*[a-z0-9]$/);
  });
});

describe('playwrightCaseCount', () => {
  it('counts what playwrightFiles exports', () => {
    expect(playwrightCaseCount(fixture.epics)).toBe(5);
    expect(playwrightFiles(fixture).reduce((n, f) => n + (f.content.match(/^ {4}test\.fixme\($/gm)?.length ?? 0), 0)).toBe(5);
  });
});

describe('playwrightZipName', () => {
  it('uses the project slug', () => {
    expect(playwrightZipName('Atlas Clinic')).toBe('atlas-clinic-playwright.zip');
  });
});
