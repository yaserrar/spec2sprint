import { TEST_MODE_LABEL, type TestLevel, type TestMode } from '~/lib/ai-schemas';

/**
 * Atlassian Document Format (spec §7): Jira Cloud's v3 API takes rich text
 * as an ADF document, not plain text or Markdown.
 */
export type AdfNode = { type: string; text?: string; attrs?: Record<string, unknown>; content?: AdfNode[]; marks?: { type: string }[] };
export type AdfDoc = { type: 'doc'; version: 1; content: AdfNode[] };

/** A reviewed test case as it is written in an issue (test-plan spec §7.1). */
export type AdfTestCase = { code: string; title: string; level: TestLevel; mode: TestMode; steps: string[]; expected: string };

/**
 * Jira refuses a description over 32,767 characters of stored ADF; the test
 * cases section stops before the whole document passes this (test-plan spec §7.1).
 */
export const DESCRIPTION_BUDGET = 30_000;

const STRONG = [{ type: 'strong' }];
const LEVEL_LABEL: Record<TestLevel, string> = { UNIT: 'Unit', API: 'API', E2E: 'E2E' };

const text = (value: string, marks?: { type: string }[]): AdfNode => ({ type: 'text', text: value, ...(marks ? { marks } : {}) });
const paragraph = (...content: AdfNode[]): AdfNode => ({ type: 'paragraph', content });
const heading = (value: string): AdfNode => ({ type: 'heading', attrs: { level: 3 }, content: [text(value)] });
const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();

/** Paragraphs from blank-line separated text (ADF text nodes can't be empty). */
function paragraphs(value: string): AdfNode[] {
  return value
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s*\n\s*/g, ' ').trim())
    .filter(Boolean)
    .map((p) => paragraph(text(p)));
}

/** One case: "TC-012 · E2E · Manual · Rejects a slot in the past", its steps as an ordered list, then "Expected: …". */
function testCaseNodes(tc: AdfTestCase): AdfNode[] {
  const nodes = [paragraph(text([tc.code, LEVEL_LABEL[tc.level], TEST_MODE_LABEL[tc.mode], oneLine(tc.title)].filter(Boolean).join(' · '), STRONG))];
  const steps = tc.steps.map(oneLine).filter(Boolean);
  if (steps.length) nodes.push({ type: 'orderedList', content: steps.map((s) => ({ type: 'listItem', content: [paragraph(text(s))] })) });
  const expected = oneLine(tc.expected);
  if (expected) nodes.push(paragraph(text('Expected: ', STRONG), text(expected)));
  return nodes;
}

const moreNote = (n: number) => paragraph(text(`+${n} more test case${n === 1 ? '' : 's'} in the CSV export`));

/** `JSON.stringify(doc).length` of a document with these nodes, from the lengths of its nodes. */
const EMPTY_DOC_LENGTH = JSON.stringify({ type: 'doc', version: 1, content: [] } satisfies AdfDoc).length;
const nodeLength = (node: AdfNode) => JSON.stringify(node).length;
const docLength = (nodesLength: number, count: number) => EMPTY_DOC_LENGTH + nodesLength + Math.max(0, count - 1);

/**
 * The "Test cases" section: as many cases as fit in the budget, measured on
 * the whole document (what comes before and after the section included),
 * then "+N more" for the rest. The cases come in the caller's order.
 */
function testCasesSection(cases: AdfTestCase[], before: AdfNode[], after: AdfNode[]): AdfNode[] {
  if (!cases.length) return [];
  const head = heading('Test cases');
  const fixed = [...before, head, ...after];
  let length = fixed.reduce((sum, n) => sum + nodeLength(n), 0);
  let count = fixed.length;
  const section = [head];
  let shown = 0;
  for (const tc of cases) {
    const nodes = testCaseNodes(tc);
    const added = nodes.reduce((sum, n) => sum + nodeLength(n), 0);
    const left = cases.length - shown - 1;
    const note = left ? nodeLength(moreNote(left)) : 0;
    if (docLength(length + added + note, count + nodes.length + (left ? 1 : 0)) > DESCRIPTION_BUDGET) break;
    section.push(...nodes);
    length += added;
    count += nodes.length;
    shown++;
  }
  if (shown < cases.length) section.push(moreNote(cases.length - shown));
  return section;
}

/**
 * An item's description, its acceptance criteria as a list, its reviewed test
 * cases (test-plan spec §7.1), and the requirements it covers.
 */
export function itemDescription(input: { description: string; acceptanceCriteria: string[]; requirementCodes: string[]; testCases: AdfTestCase[] }): AdfDoc {
  const before: AdfNode[] = [...paragraphs(input.description)];
  const criteria = input.acceptanceCriteria.map((c) => c.trim()).filter(Boolean);
  if (criteria.length) {
    before.push(heading('Acceptance criteria'));
    before.push({ type: 'bulletList', content: criteria.map((c) => ({ type: 'listItem', content: [paragraph(text(c))] })) });
  }
  const after: AdfNode[] = input.requirementCodes.length ? [paragraph(text('Requirements: ', STRONG), text(input.requirementCodes.join(', ')))] : [];
  return { type: 'doc', version: 1, content: [...before, ...testCasesSection(input.testCases, before, after), ...after] };
}

/** Plain text as an ADF document (epics). */
export function plainDescription(value: string): AdfDoc {
  return { type: 'doc', version: 1, content: paragraphs(value) };
}
