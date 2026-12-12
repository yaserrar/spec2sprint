import { describe, expect, it } from 'vitest';
import { DESCRIPTION_BUDGET, itemDescription, type AdfNode } from './adf';
import {
  chunk,
  countActions,
  epicHash,
  hashOf,
  itemFields,
  itemHash,
  planPush,
  sprintBody,
  sprintHash,
  sprintMoves,
  type JiraTarget,
  type LocalItem,
  type LocalTestCase,
  type Mapping,
} from './push-plan';

const target: JiraTarget = {
  projectKey: 'SCRUM',
  boardId: 7,
  epicTypeId: '10000',
  storyTypeId: '10001',
  taskTypeId: '10002',
  storyPointsFieldId: 'customfield_10016',
  pushTestCases: true,
};
const epic = { id: 'e1', title: 'Économie de tokens', description: 'Tokens bought and spent.' };
const item = (over: Partial<LocalItem> = {}): LocalItem => ({
  id: 'i1',
  epicId: 'e1',
  type: 'STORY',
  title: 'Réservation des tokens',
  description: 'Reserve on send.\n\nDebit on acceptance.',
  acceptanceCriteria: ['Balance shows the reserved amount', ''],
  points: 5,
  role: 'backend',
  priority: 'MUST',
  status: 'ACTIVE',
  requirementCodes: ['F-10', 'RG-10.1'],
  sprintIndex: 0,
  testCases: [],
  riskCodes: [],
  ...over,
});
const testCase = (over: Partial<LocalTestCase> = {}): LocalTestCase => ({
  code: 'TC-012',
  title: 'Rejects a slot in the past',
  level: 'E2E',
  mode: 'MANUAL',
  steps: ['Open the booking page', "Pick yesterday's 10:00 slot"],
  expected: 'The slot is refused with "Choose a future date"',
  status: 'REVIEWED',
  ...over,
});
/** Every text of an ADF node and its children, in order. */
const textOf = (node: AdfNode): string => node.text ?? (node.content ?? []).map(textOf).join('');
const sprint = { index: 0, name: 'Tokens', goal: 'Tokens are reserved on send.', start: '2026-11-23', end: '2026-11-29' };

describe('issue payloads', () => {
  it('writes the description, criteria and requirements as an ADF document', () => {
    const doc = itemDescription(item());
    expect(doc.type).toBe('doc');
    expect(doc.content.map((n) => n.type)).toEqual(['paragraph', 'paragraph', 'heading', 'bulletList', 'paragraph']);
    expect(doc.content[3]!.content).toHaveLength(1); // the empty criterion is dropped
  });

  it('sets the type, parent epic, labels and story points', () => {
    const fields = itemFields(item({ type: 'TASK', role: 'full stack' }), target, 'SCRUM-1');
    expect(fields.issuetype).toEqual({ id: '10002' });
    expect(fields.parent).toEqual({ key: 'SCRUM-1' });
    expect(fields.labels).toEqual(['spec2sprint', 'full-stack', 'priority-must', 'req-F-10', 'req-RG-10.1']);
    expect(fields).toMatchObject({ customfield_10016: 5 });
    expect(itemFields(item(), { ...target, storyPointsFieldId: null }, null)).not.toHaveProperty('parent');
  });

  it('dates sprints and keeps their name within 30 characters', () => {
    const body = sprintBody({ ...sprint, name: 'A very long sprint name that goes on and on' }, target);
    expect(body.name.length).toBeLessThanOrEqual(30);
    expect(body).toMatchObject({ startDate: '2026-11-23T09:00:00.000Z', endDate: '2026-11-29T18:00:00.000Z', originBoardId: 7 });
  });

  it('hashes the same content the same way, whatever the key order', () => {
    expect(hashOf({ a: 1, b: [1, 2] })).toBe(hashOf({ b: [1, 2], a: 1 }));
    expect(itemHash(item(), target)).not.toBe(itemHash(item({ points: 8 }), target));
    expect(itemHash(item(), target)).not.toBe(itemHash(item({ epicId: 'e2' }), target));
  });
});

describe('test cases in the description (test-plan spec §7.1)', () => {
  it('writes a section from reviewed cases only, between the criteria and the requirements', () => {
    const doc = itemFields(item({ testCases: [testCase(), testCase({ code: 'TC-013', title: 'A draft', status: 'DRAFT' })] }), target, null).description;
    expect(doc.content.map((n) => n.type)).toEqual(['paragraph', 'paragraph', 'heading', 'bulletList', 'heading', 'paragraph', 'orderedList', 'paragraph', 'paragraph']);
    expect(textOf(doc.content[4]!)).toBe('Test cases');
    expect(doc.content[5]).toEqual({ type: 'paragraph', content: [{ type: 'text', text: 'TC-012 · E2E · Manual · Rejects a slot in the past', marks: [{ type: 'strong' }] }] });
    expect(doc.content[6]!.content!.map(textOf)).toEqual(['Open the booking page', "Pick yesterday's 10:00 slot"]);
    expect(textOf(doc.content[7]!)).toBe('Expected: The slot is refused with "Choose a future date"');
    expect(textOf(doc.content[8]!)).toBe('Requirements: F-10, RG-10.1');
    expect(JSON.stringify(doc)).not.toContain('A draft');
  });

  it('writes no section without a reviewed case, for a descoped item, or with the switch off', () => {
    const plain = itemFields(item(), target, null).description;
    expect(itemFields(item({ testCases: [testCase({ status: 'DRAFT' })] }), target, null).description).toEqual(plain);
    expect(itemFields(item({ testCases: [testCase()] }), { ...target, pushTestCases: false }, null).description).toEqual(plain);
    expect(itemHash(item({ testCases: [testCase()] }), { ...target, pushTestCases: false })).toBe(itemHash(item(), target));
    const descoped = itemFields(item({ status: 'DESCOPED', testCases: [testCase()] }), target, null).description;
    expect(JSON.stringify(descoped)).not.toContain('Test cases');
  });

  it('changes the item hash with a reviewed case or its text, not with a draft or a result', () => {
    const base = itemHash(item({ testCases: [testCase()] }), target);
    expect(itemHash(item(), target)).not.toBe(base);
    expect(itemHash(item({ testCases: [testCase(), testCase({ code: 'TC-013', status: 'DRAFT' })] }), target)).toBe(base);
    expect(itemHash(item({ testCases: [testCase({ steps: ['Open the booking page'] })] }), target)).not.toBe(base);
    expect(itemHash(item({ testCases: [testCase({ expected: 'An error is shown' })] }), target)).not.toBe(base);
    expect(itemHash(item({ testCases: [testCase({ title: 'Rejects a past slot' })] }), target)).not.toBe(base);
    const run = { ...testCase(), result: 'PASSED', resultNote: 'OK on staging', defectKey: null };
    expect(itemHash(item({ testCases: [run] }), target)).toBe(base);
  });

  it('keeps the whole description within the size budget and says how many cases were left out', () => {
    const long = (n: number) => 'x'.repeat(n);
    const cases = Array.from({ length: 60 }, (_, i) =>
      testCase({ code: `TC-${String(i + 1).padStart(3, '0')}`, title: long(200), steps: Array.from({ length: 8 }, () => long(500)), expected: long(1000) }),
    );
    const doc = itemFields(
      item({ description: long(8000), acceptanceCriteria: Array.from({ length: 12 }, () => long(500)), requirementCodes: Array.from({ length: 20 }, (_, i) => `F-${i + 1}`), testCases: cases }),
      target,
      null,
    ).description;
    expect(JSON.stringify(doc).length).toBeLessThanOrEqual(DESCRIPTION_BUDGET);
    const shown = doc.content.filter((n) => n.type === 'orderedList').length;
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThan(60);
    const [more, requirements] = doc.content.slice(-2);
    expect(textOf(more!)).toBe(`+${60 - shown} more test cases in the CSV export`);
    expect(textOf(requirements!)).toMatch(/^Requirements: /);
  });

  it('writes every case and no "more" line when they fit', () => {
    const cases = Array.from({ length: 30 }, (_, i) => testCase({ code: `TC-${String(i + 1).padStart(3, '0')}` }));
    const doc = itemDescription({ ...item(), testCases: cases });
    expect(doc.content.filter((n) => n.type === 'orderedList')).toHaveLength(30);
    expect(JSON.stringify(doc)).not.toContain('more test case');
  });

  it('labels items created from a mitigation action with their risk', () => {
    expect(itemFields(item({ riskCodes: ['R-04'] }), target, null).labels).toEqual(['spec2sprint', 'backend', 'priority-must', 'req-F-10', 'req-RG-10.1', 'risk-R-04']);
  });
});

describe('planPush', () => {
  it('creates what Jira has never seen', () => {
    const actions = planPush({ epics: [epic], items: [item()], sprints: [sprint], mappings: [], target });
    expect(actions.map((a) => `${a.localType}:${a.kind}`)).toEqual(['EPIC:CREATE', 'ITEM:CREATE', 'SPRINT:CREATE']);
  });

  it('updates only what changed since the last push, and never duplicates', () => {
    const mappings: Mapping[] = [
      { localType: 'EPIC', localId: 'e1', jiraKey: 'SCRUM-1', lastPushedHash: epicHash(epic, target), jiraSprintId: null },
      { localType: 'ITEM', localId: 'i1', jiraKey: 'SCRUM-2', lastPushedHash: itemHash(item(), target), jiraSprintId: '42' },
      { localType: 'SPRINT', localId: '0', jiraKey: '42', lastPushedHash: sprintHash(sprint, target), jiraSprintId: null },
    ];
    const same = planPush({ epics: [epic], items: [item()], sprints: [sprint], mappings, target });
    expect(same.map((a) => a.kind)).toEqual(['UNCHANGED', 'UNCHANGED', 'UNCHANGED']);
    const edited = planPush({ epics: [epic], items: [item({ title: 'Réservation et débit' })], sprints: [sprint], mappings, target });
    expect(edited.find((a) => a.localType === 'ITEM')).toMatchObject({ kind: 'UPDATE', jiraKey: 'SCRUM-2' });
  });

  it('labels items descoped after a push, and skips those descoped before', () => {
    const pushed: Mapping = { localType: 'ITEM', localId: 'i1', jiraKey: 'SCRUM-2', lastPushedHash: itemHash(item(), target), jiraSprintId: null };
    const after = planPush({ epics: [epic], items: [item({ status: 'DESCOPED', sprintIndex: null })], sprints: [], mappings: [pushed], target });
    expect(after.find((a) => a.localType === 'ITEM')!.kind).toBe('UPDATE');
    expect(itemFields(item({ status: 'DESCOPED' }), target, null).labels).toContain('descoped');
    const before = planPush({ epics: [epic], items: [item({ status: 'DESCOPED', sprintIndex: null })], sprints: [], mappings: [], target });
    expect(before.map((a) => a.kind)).toEqual(['SKIP', 'SKIP']);
  });

  it('leaves sprints that left the plan as they are', () => {
    const old: Mapping = { localType: 'SPRINT', localId: '5', jiraKey: '47', lastPushedHash: 'x', jiraSprintId: null };
    const actions = planPush({ epics: [], items: [], sprints: [], mappings: [old], target });
    expect(actions).toEqual([expect.objectContaining({ localType: 'SPRINT', kind: 'SKIP', jiraKey: '47' })]);
    expect(countActions(actions).sprints.SKIP).toBe(1);
  });
});

describe('sprint moves', () => {
  it('moves only items not already in their Jira sprint', () => {
    const mappings: Mapping[] = [
      { localType: 'SPRINT', localId: '0', jiraKey: '42', lastPushedHash: '', jiraSprintId: null },
      { localType: 'SPRINT', localId: '1', jiraKey: '43', lastPushedHash: '', jiraSprintId: null },
      { localType: 'ITEM', localId: 'a', jiraKey: 'S-1', lastPushedHash: '', jiraSprintId: '42' },
      { localType: 'ITEM', localId: 'b', jiraKey: 'S-2', lastPushedHash: '', jiraSprintId: '42' },
      { localType: 'ITEM', localId: 'c', jiraKey: 'S-3', lastPushedHash: '', jiraSprintId: null },
    ];
    const moves = sprintMoves([item({ id: 'a', sprintIndex: 0 }), item({ id: 'b', sprintIndex: 1 }), item({ id: 'c', sprintIndex: 0 })], mappings);
    expect([...moves.entries()]).toEqual([
      [1, ['b']],
      [0, ['c']],
    ]);
  });

  it('splits work into batches of 50', () => {
    expect(chunk(Array.from({ length: 120 }, (_, i) => i)).map((c) => c.length)).toEqual([50, 50, 20]);
  });
});
