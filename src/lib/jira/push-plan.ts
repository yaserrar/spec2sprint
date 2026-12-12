import type { TestStatus } from '~/schemas/tests';
import { itemDescription, plainDescription, type AdfTestCase } from './adf';

/**
 * What a push to Jira does (spec §3.7), computed without the network: the
 * issue payloads, a hash of each so a second push only updates what changed,
 * and the list of actions the preview shows and the push follows.
 */
export type LocalEpic = { id: string; title: string; description: string };
/** A test case of an item; only reviewed ones reach Jira (test-plan spec §7.1). */
export type LocalTestCase = AdfTestCase & { status: TestStatus };
export type LocalItem = {
  id: string;
  epicId: string;
  type: 'STORY' | 'TASK';
  title: string;
  description: string;
  acceptanceCriteria: string[];
  points: number;
  role: string;
  priority: 'MUST' | 'SHOULD' | 'COULD';
  status: 'ACTIVE' | 'DESCOPED';
  requirementCodes: string[];
  /** 0-based sprint in the current plan; null when not planned (descoped, or no plan). */
  sprintIndex: number | null;
  /** Its test cases in display order, drafts included: `itemFields` keeps the reviewed ones. */
  testCases: LocalTestCase[];
  /** Codes of the risks whose mitigation action created this item (test-plan spec §3.8): `risk-R-04` labels. */
  riskCodes: string[];
};
export type LocalSprint = { index: number; name: string; goal: string; start: string; end: string };

export type JiraTarget = {
  projectKey: string;
  boardId: number;
  epicTypeId: string;
  storyTypeId: string;
  taskTypeId: string;
  storyPointsFieldId: string | null;
  /** `JiraConnection.pushTestCases`: write the "Test cases" section in item descriptions (test-plan spec §7.1). */
  pushTestCases: boolean;
};

export type LocalType = 'EPIC' | 'ITEM' | 'SPRINT';
export type Mapping = { localType: LocalType; localId: string; jiraKey: string; lastPushedHash: string; jiraSprintId: string | null };

export type ActionKind = 'CREATE' | 'UPDATE' | 'UNCHANGED' | 'SKIP';
export type PushAction = { localType: LocalType; localId: string; title: string; kind: ActionKind; jiraKey: string | null; reason?: string };

/** Marks every issue the app created, so they can be found with `labels = spec2sprint`. */
export const APP_LABEL = 'spec2sprint';
export const DESCOPED_LABEL = 'descoped';
const SUMMARY_MAX = 255;
export const BULK_MAX = 50;

/** Jira labels can't contain spaces. */
export const label = (value: string) => value.trim().replace(/\s+/g, '-').slice(0, 255);

export const summaryOf = (title: string) => title.replace(/\s+/g, ' ').trim().slice(0, SUMMARY_MAX);

export function itemLabels(item: LocalItem): string[] {
  return [
    APP_LABEL,
    label(item.role),
    `priority-${item.priority.toLowerCase()}`,
    ...item.requirementCodes.map((c) => label(`req-${c}`)),
    ...item.riskCodes.map((c) => label(`risk-${c}`)),
    ...(item.status === 'DESCOPED' ? [DESCOPED_LABEL] : []),
  ];
}

export function epicFields(epic: LocalEpic, target: JiraTarget) {
  return {
    project: { key: target.projectKey },
    issuetype: { id: target.epicTypeId },
    summary: summaryOf(epic.title),
    description: plainDescription(epic.description),
    labels: [APP_LABEL],
  };
}

/**
 * The cases written in the issue: reviewed ones of an active item, when the
 * switch is on (test-plan spec §7.1). A draft or a result never changes the
 * description, so it never changes the item's hash.
 */
export function pushedTestCases(item: LocalItem, target: JiraTarget): AdfTestCase[] {
  if (!target.pushTestCases || item.status !== 'ACTIVE') return [];
  return item.testCases.filter((tc) => tc.status === 'REVIEWED').map(({ code, title, level, mode, steps, expected }) => ({ code, title, level, mode, steps, expected }));
}

export function itemFields(item: LocalItem, target: JiraTarget, epicKey: string | null) {
  return {
    project: { key: target.projectKey },
    issuetype: { id: item.type === 'TASK' ? target.taskTypeId : target.storyTypeId },
    summary: summaryOf(item.title),
    description: itemDescription({ ...item, testCases: pushedTestCases(item, target) }),
    labels: itemLabels(item),
    ...(epicKey ? { parent: { key: epicKey } } : {}),
    ...(target.storyPointsFieldId ? { [target.storyPointsFieldId]: item.points } : {}),
  };
}

/** For an update: the project and issue type can't change through an edit (Jira needs a move). */
export function updateFields(fields: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(fields).filter(([k]) => k !== 'project' && k !== 'issuetype'));
}

/** Jira wants date-times: sprints run from 9:00 on the first day to 18:00 on the last (UTC). */
export function sprintBody(sprint: LocalSprint, target: JiraTarget) {
  return {
    name: summaryOf(`Sprint ${sprint.index + 1}${sprint.name ? ` · ${sprint.name}` : ''}`).slice(0, 30),
    goal: sprint.goal,
    startDate: `${sprint.start}T09:00:00.000Z`,
    endDate: `${sprint.end}T18:00:00.000Z`,
    originBoardId: target.boardId,
  };
}

function fnv1a(value: string, seed: number): string {
  let h = seed >>> 0;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** A small stable hash (two FNV-1a passes, 64 bits as hex): enough to tell "changed since the last push". */
export function hashOf(value: unknown): string {
  const json = stableJson(value);
  return fnv1a(json, 0x811c9dc5) + fnv1a(json, 0x9e3779b9);
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

/** What is sent for each entity, with the parent epic by local id (its key may not exist yet). */
export const epicHash = (epic: LocalEpic, target: JiraTarget) => hashOf(epicFields(epic, target));
export const itemHash = (item: LocalItem, target: JiraTarget) => hashOf({ ...itemFields(item, target, null), epic: item.epicId });
export const sprintHash = (sprint: LocalSprint, target: JiraTarget) => hashOf(sprintBody(sprint, target));

/**
 * Create, update, unchanged or skip, for every epic, item and sprint. Items
 * descoped before they ever reached Jira are skipped; items descoped after
 * keep their issue, labeled `descoped` (never deleted).
 */
export function planPush(input: { epics: LocalEpic[]; items: LocalItem[]; sprints: LocalSprint[]; mappings: Mapping[]; target: JiraTarget }): PushAction[] {
  const mapped = new Map(input.mappings.map((m) => [`${m.localType}:${m.localId}`, m]));
  const decide = (localType: LocalType, localId: string, title: string, hash: string): PushAction => {
    const m = mapped.get(`${localType}:${localId}`);
    if (!m) return { localType, localId, title, kind: 'CREATE', jiraKey: null };
    return { localType, localId, title, kind: m.lastPushedHash === hash ? 'UNCHANGED' : 'UPDATE', jiraKey: m.jiraKey };
  };
  const actions: PushAction[] = [];
  const activeEpics = new Set(input.items.filter((i) => i.status === 'ACTIVE').map((i) => i.epicId));
  for (const epic of input.epics) {
    if (!activeEpics.has(epic.id) && !mapped.has(`EPIC:${epic.id}`)) {
      actions.push({ localType: 'EPIC', localId: epic.id, title: epic.title, kind: 'SKIP', jiraKey: null, reason: 'No active items' });
    } else actions.push(decide('EPIC', epic.id, epic.title, epicHash(epic, input.target)));
  }
  for (const item of input.items) {
    if (item.status === 'DESCOPED' && !mapped.has(`ITEM:${item.id}`)) {
      actions.push({ localType: 'ITEM', localId: item.id, title: item.title, kind: 'SKIP', jiraKey: null, reason: 'Descoped before it reached Jira' });
    } else actions.push(decide('ITEM', item.id, item.title, itemHash(item, input.target)));
  }
  for (const sprint of input.sprints) {
    actions.push(decide('SPRINT', String(sprint.index), sprintBody(sprint, input.target).name, sprintHash(sprint, input.target)));
  }
  const planned = new Set(input.sprints.map((s) => String(s.index)));
  for (const m of input.mappings) {
    if (m.localType === 'SPRINT' && !planned.has(m.localId)) {
      actions.push({ localType: 'SPRINT', localId: m.localId, title: `Sprint ${Number(m.localId) + 1}`, kind: 'SKIP', jiraKey: m.jiraKey, reason: 'No longer in the plan: left as it is in Jira' });
    }
  }
  return actions;
}

/** Items to move, grouped by sprint index: only those not already in the right Jira sprint. */
export function sprintMoves(items: LocalItem[], mappings: Mapping[]): Map<number, string[]> {
  const sprintIds = new Map(mappings.filter((m) => m.localType === 'SPRINT').map((m) => [Number(m.localId), m.jiraKey]));
  const itemMaps = new Map(mappings.filter((m) => m.localType === 'ITEM').map((m) => [m.localId, m]));
  const moves = new Map<number, string[]>();
  for (const item of items) {
    if (item.status !== 'ACTIVE' || item.sprintIndex === null) continue;
    const m = itemMaps.get(item.id);
    const target = sprintIds.get(item.sprintIndex);
    if (!m || !target || m.jiraSprintId === target) continue;
    moves.set(item.sprintIndex, [...(moves.get(item.sprintIndex) ?? []), item.id]);
  }
  return moves;
}

export function chunk<T>(list: T[], size = BULK_MAX): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export type PushCounts = Record<'epics' | 'items' | 'sprints', Record<ActionKind, number>>;

export function countActions(actions: PushAction[]): PushCounts {
  const zero = (): Record<ActionKind, number> => ({ CREATE: 0, UPDATE: 0, UNCHANGED: 0, SKIP: 0 });
  const counts: PushCounts = { epics: zero(), items: zero(), sprints: zero() };
  const key = { EPIC: 'epics', ITEM: 'items', SPRINT: 'sprints' } as const;
  for (const a of actions) counts[key[a.localType]][a.kind]++;
  return counts;
}
