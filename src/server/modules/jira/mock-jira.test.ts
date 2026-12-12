import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BULK_MAX, DESCRIPTION_LIMIT, createMockJira } from '../../../../scripts/mock-jira.mjs';
import { epicFields, itemFields, sprintBody, updateFields, type JiraTarget, type LocalEpic, type LocalItem, type LocalTestCase } from '~/lib/jira/push-plan';
import { jiraApi, pickIssueTypes, pickStoryPointsField, type JiraApi } from './jira.api';
import { JiraError, createJiraClient, jiraMessage } from './jira.client';

/**
 * The mock Jira of test-plan spec §11.2 driven by the app's own client and
 * calls (`jira.client.ts`, `jira.api.ts`, the payloads of `push-plan.ts`),
 * with `fetch` routed to the mock's handler: no socket, no network.
 */
const SITE = 'http://127.0.0.1:3399';

type MockIssue = { key: string; typeId: string; summary: string; labels: string[]; parent: string | null; points: number | null; description: unknown; descriptionLength: number; statusCategory: string; sprintId: number | null };
type MockSprint = { id: number; name: string; goal: string; startDate: string; endDate: string; state: string; issues: string[] };

let mock: ReturnType<typeof createMockJira>;

beforeEach(() => {
  mock = createMockJira({ token: 'right-token' });
  vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => mock.handle(new Request(input, init)));
});
afterEach(() => vi.unstubAllGlobals());

const apiAs = (apiToken = 'right-token'): JiraApi => jiraApi(createJiraClient({ siteUrl: SITE, email: 'qa@example.com', apiToken }));
const control = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
  const res = await mock.handle(new Request(`${SITE}/__mock/${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'content-type': 'application/json' } }));
  return (res.status === 204 ? null : await res.json()) as T;
};
const mockIssues = async () => (await control<{ issues: MockIssue[] }>('GET', 'issues')).issues;
const mockSprints = async () => (await control<{ sprints: MockSprint[] }>('GET', 'sprints')).sprints;
const rejection = async (run: () => Promise<unknown>) => {
  const error = await run().then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(JiraError);
  return error as JiraError;
};

/** The target as `setTarget` discovers it on the mock. */
async function discover(api: JiraApi, pushTestCases = true): Promise<JiraTarget> {
  const types = pickIssueTypes(await api.issueTypes('S2S'));
  const points = pickStoryPointsField(await api.createFields('S2S', types.story!.id));
  return { projectKey: 'S2S', boardId: 1, epicTypeId: types.epic!.id, storyTypeId: types.story!.id, taskTypeId: types.task!.id, storyPointsFieldId: points?.fieldId ?? null, pushTestCases };
}

const epic: LocalEpic = { id: 'e1', title: 'Booking', description: 'Patients book a slot.' };
const testCase = (n: number, status: LocalTestCase['status'] = 'REVIEWED'): LocalTestCase => ({
  code: `TC-${String(n).padStart(3, '0')}`,
  title: `Rejects a slot in the past (${n})`,
  level: 'E2E',
  mode: 'MANUAL',
  steps: ['Open the calendar', 'Pick yesterday'],
  expected: 'The slot is refused with a message',
  status,
});
const item = (over: Partial<LocalItem> = {}): LocalItem => ({
  id: 'i1',
  epicId: 'e1',
  type: 'STORY',
  title: 'Book a slot',
  description: 'As a patient I book a slot.',
  acceptanceCriteria: ['A past slot is refused'],
  points: 3,
  role: 'backend',
  priority: 'MUST',
  status: 'ACTIVE',
  requirementCodes: ['F-10'],
  sprintIndex: 0,
  testCases: [testCase(1), testCase(2, 'DRAFT')],
  riskCodes: [],
  ...over,
});

/** Text of every text node of an ADF document, in order. */
const textOf = (node: unknown): string[] => {
  if (!node || typeof node !== 'object') return [];
  const n = node as { text?: string; content?: unknown[] };
  return [...(n.text ? [n.text] : []), ...(n.content ?? []).flatMap(textOf)];
};

describe('mock Jira: discovery', () => {
  it('signs in, lists the project and its boards, and has what setTarget needs', async () => {
    const api = apiAs();
    expect((await api.myself()).displayName).toBe('Mock Jira user');
    expect((await api.projects()).map((p) => p.key)).toEqual(['S2S']);
    const boards = await api.boards('S2S');
    expect(await Promise.all(boards.map((b) => api.supportsSprints(b)))).toEqual([true, false]);
    const target = await discover(api);
    expect(target).toMatchObject({ epicTypeId: '10000', storyTypeId: '10001', taskTypeId: '10002', storyPointsFieldId: 'customfield_10016' });
    expect(await api.boards('OTHER')).toEqual([]);
  });

  it('refuses a wrong token with the app’s 401 message', async () => {
    const error = await rejection(() => apiAs('wrong').myself());
    expect(error.jiraStatus).toBe(401);
    expect(error.message).toMatch(/refused the email and API token/);
  });
});

describe('mock Jira: issues', () => {
  it('stores what a push creates, with the reviewed test cases in the description (test-plan spec §7.1)', async () => {
    const api = apiAs();
    const target = await discover(api);
    const [epicKey] = (await api.bulkCreate([{ fields: epicFields(epic, target) }])).issues.map((i) => i.key);
    const res = await api.bulkCreate([{ fields: itemFields(item({ riskCodes: ['R-04'] }), target, epicKey!) }]);
    expect(res.errors).toEqual([]);
    const stored = (await mockIssues()).find((i) => i.key === res.issues[0]!.key)!;
    expect(stored).toMatchObject({ typeId: '10001', parent: epicKey, points: 3, statusCategory: 'new' });
    expect(stored.labels).toEqual(expect.arrayContaining(['spec2sprint', 'risk-R-04', 'req-F-10']));
    const text = textOf(stored.description);
    expect(text).toContain('Test cases');
    expect(text.some((t) => t.startsWith('TC-001 · E2E · Manual'))).toBe(true);
    expect(text.some((t) => t.startsWith('TC-002'))).toBe(false);
    expect(stored.descriptionLength).toBeLessThanOrEqual(DESCRIPTION_LIMIT);
  });

  it('keeps a description of the size budget’s worst case under Jira’s limit', async () => {
    const api = apiAs();
    const target = await discover(api);
    const long = (n: number) => 'x'.repeat(n);
    const worst = item({
      description: long(8_000),
      acceptanceCriteria: Array.from({ length: 12 }, () => long(500)),
      testCases: Array.from({ length: 60 }, (_, i) => ({ ...testCase(i + 1), title: long(200), steps: Array.from({ length: 8 }, () => long(120)), expected: long(300) })),
    });
    const res = await api.bulkCreate([{ fields: itemFields(worst, target, null) }]);
    expect(res.errors).toEqual([]);
    const [stored] = await mockIssues();
    expect(stored!.descriptionLength).toBeLessThanOrEqual(DESCRIPTION_LIMIT);
    // The section ends with "+N more", before the requirements line.
    expect(textOf(stored!.description).slice(-3, -2)[0]).toMatch(/^\+\d+ more test cases in the CSV export$/);
  });

  it('refuses what Jira refuses: element errors, a too-long description, more than 50 issues', async () => {
    const api = apiAs();
    const target = await discover(api);
    const tooLong = { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x'.repeat(DESCRIPTION_LIMIT) }] }] };
    const mixed = await api.bulkCreate([{ fields: epicFields(epic, target) }, { fields: { ...epicFields(epic, target), description: tooLong } }, { fields: { ...epicFields(epic, target), labels: ['two words'] } }]);
    expect(mixed.issues).toHaveLength(1);
    expect(mixed.errors.map((e) => e.failedElementNumber)).toEqual([1, 2]);
    expect(jiraMessage(mixed.errors[0]!.elementErrors, 400)).toMatch(/^description: The entered text is too long/);

    // Every issue failed: 400 with the element errors, read by jiraMessage.
    const allFailed = await rejection(() => api.bulkCreate([{ fields: { ...epicFields(epic, target), description: tooLong } }]));
    expect(allFailed.message).toMatch(/^description: The entered text is too long/);

    const tooMany = await rejection(() => api.bulkCreate(Array.from({ length: BULK_MAX + 1 }, () => ({ fields: epicFields(epic, target) }))));
    expect(tooMany.message).toMatch(/at most 50/);
    // Points on an epic: not on its screen.
    const points = await rejection(() => api.bulkCreate([{ fields: { ...epicFields(epic, target), customfield_10016: 3 } }]));
    expect(points.message).toMatch(/customfield_10016: Field 'customfield_10016' cannot be set/);
  });

  it('updates an issue with the fields an edit can change, and refuses the issue type', async () => {
    const api = apiAs();
    const target = await discover(api);
    const [key] = (await api.bulkCreate([{ fields: itemFields(item(), target, null) }])).issues.map((i) => i.key);
    await api.updateIssue(key!, updateFields(itemFields(item({ title: 'Book a slot online', status: 'DESCOPED' }), target, null)));
    const [stored] = await mockIssues();
    expect(stored).toMatchObject({ summary: 'Book a slot online' });
    expect(stored!.labels).toContain('descoped');
    // Descoped: the test cases section is gone from the description.
    expect(textOf(stored!.description)).not.toContain('Test cases');
    const error = await rejection(() => api.updateIssue(key!, { issuetype: { id: target.taskTypeId } }));
    expect(error.message).toMatch(/issuetype/);
    await expect(api.updateIssue('S2S-999', { summary: 'x' })).rejects.toMatchObject({ jiraStatus: 404 });
  });
});

describe('mock Jira: search', () => {
  it('pages /search/jql by token and follows status categories and deletions', async () => {
    const api = apiAs();
    const target = await discover(api);
    for (let i = 0; i < 3; i++) await api.bulkCreate(Array.from({ length: 40 }, () => ({ fields: epicFields(epic, target) })));
    const all = await api.searchKeys('project = "S2S" AND labels = spec2sprint');
    expect(all.size).toBe(120);
    expect(await api.searchKeys('project = "OTHER" AND labels = spec2sprint')).toEqual(new Set());

    await control('POST', 'issues/S2S-7/status', { category: 'done' });
    expect(await api.searchKeys('project = "S2S" AND labels = spec2sprint AND statusCategory = Done')).toEqual(new Set(['S2S-7']));

    await control('DELETE', 'issues/S2S-7');
    expect((await api.searchKeys('project = "S2S" AND labels = spec2sprint')).has('S2S-7')).toBe(false);

    const error = await rejection(() => api.searchKeys('project = S2S ORDER BY key'));
    expect(error.jiraStatus).toBe(400);
  });
});

describe('mock Jira: sprints', () => {
  it('creates, updates and fills sprints on a Scrum board only', async () => {
    const api = apiAs();
    const target = await discover(api);
    const sprint = { index: 0, name: 'Foundations', goal: 'Book a slot', start: '2027-01-04', end: '2027-01-15' };
    const created = await api.createSprint(sprintBody(sprint, target));
    expect((await api.boardSprints(1)).map((s) => s.id)).toEqual([created.id]);
    const { name, goal, startDate, endDate } = sprintBody({ ...sprint, goal: 'Book and pay' }, target);
    await api.updateSprint(String(created.id), { name, goal, startDate, endDate });

    const keys = (await api.bulkCreate([{ fields: itemFields(item(), target, null) }, { fields: itemFields(item({ id: 'i2' }), target, null) }])).issues.map((i) => i.key);
    await api.moveToSprint(String(created.id), keys);
    const [stored] = await mockSprints();
    expect(stored).toMatchObject({ goal: 'Book and pay', state: 'future', issues: keys });

    expect((await rejection(() => api.boardSprints(2))).message).toMatch(/does not support sprints/);
    expect((await rejection(() => api.createSprint({ ...sprintBody(sprint, target), originBoardId: 2 }))).message).toMatch(/does not support sprints/);
    expect((await rejection(() => api.createSprint({ ...sprintBody(sprint, target), name: 'x'.repeat(31) }))).message).toMatch(/30 characters/);
    expect((await rejection(() => api.moveToSprint(String(created.id), ['S2S-404']))).message).toMatch(/S2S-404/);
  });

  it('forgets everything on reset', async () => {
    const api = apiAs();
    const target = await discover(api);
    await api.bulkCreate([{ fields: epicFields(epic, target) }]);
    await control('POST', 'reset');
    expect(await mockIssues()).toEqual([]);
    const [key] = (await api.bulkCreate([{ fields: epicFields(epic, target) }])).issues.map((i) => i.key);
    expect(key).toBe('S2S-1');
  });
});
