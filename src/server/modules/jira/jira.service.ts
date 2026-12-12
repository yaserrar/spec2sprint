import 'server-only';
import { z } from 'zod';
import { prisma } from '~/server/config/prisma';
import { decrypt, encrypt } from '~/server/config/secrets';
import { HttpError, notFound } from '~/server/http/errors';
import { parseJson } from '~/server/presenters';
import { jobsService, type JobContext } from '~/server/modules/jobs/jobs.service';
import { planService } from '~/server/modules/plan/plan.service';
import { projectsService } from '~/server/modules/projects/projects.service';
import {
  APP_LABEL,
  chunk,
  countActions,
  epicFields,
  epicHash,
  itemFields,
  itemHash,
  planPush,
  sprintBody,
  sprintHash,
  sprintMoves,
  type JiraTarget,
  type LocalEpic,
  type LocalItem,
  type LocalSprint,
  type LocalTestCase,
  type LocalType,
  type Mapping,
  type PushAction,
  updateFields,
} from '~/lib/jira/push-plan';
import { testLevelSchema, testModeSchema } from '~/lib/ai-schemas';
import type { JiraCredentialsInput, JiraOptionsInput, JiraTargetInput } from '~/schemas/jira';
import { testStatusSchema } from '~/schemas/tests';
import type { JiraCheck, JiraConnectionDto, JiraDto, JiraPreviewDto, JiraPushReport, JiraResult } from '~/types';
import { jiraApi, pickIssueTypes, pickStoryPointsField, type BulkResult, type JiraApi } from './jira.api';
import { createJiraClient, jiraMessage, normalizeSite } from './jira.client';

/**
 * Push to Jira (spec §3.7, §7): connect a site, choose the project and board,
 * preview, dry run, then push epics → items → sprints → sprint membership.
 * Idempotent through JiraMapping: a second push updates what changed and
 * creates nothing twice. Issues are never deleted: descoped items get a label.
 */
type Connection = NonNullable<Awaited<ReturnType<typeof connectionOf>>>;

/** A stored test case as the push reads it (enums and JSON are String columns, test-plan spec §5). */
const localTestCase: z.ZodType<LocalTestCase> = z.object({
  code: z.string(),
  title: z.string(),
  level: testLevelSchema,
  mode: testModeSchema,
  steps: z.array(z.string()),
  expected: z.string(),
  status: testStatusSchema,
});

const reportSchema = z.object({
  at: z.string(),
  dryRun: z.boolean(),
  checks: z.array(z.object({ label: z.string(), ok: z.boolean(), detail: z.string() })),
  results: z.array(
    z.object({
      localType: z.enum(['EPIC', 'ITEM', 'SPRINT']),
      localId: z.string(),
      title: z.string(),
      action: z.enum(['CREATE', 'UPDATE', 'UNCHANGED', 'SKIP', 'MOVE']),
      status: z.enum(['OK', 'FAILED', 'SKIPPED', 'PLANNED']),
      jiraKey: z.string().nullable(),
      error: z.string().nullable(),
    }),
  ),
});

const connectionOf = (projectId: string) => prisma.jiraConnection.findUnique({ where: { projectId }, include: { mappings: true } });

function apiOf(conn: { siteUrl: string; email: string; apiToken: string }): JiraApi {
  const token = decrypt(conn.apiToken);
  if (!token) throw new HttpError(409, 'The saved Jira token can’t be read anymore. Enter it again.', 'JIRA_NOT_CONFIGURED');
  return jiraApi(createJiraClient({ siteUrl: conn.siteUrl, email: conn.email, apiToken: token }));
}

function targetOf(conn: Connection): JiraTarget {
  if (!conn.jiraProjectKey || !conn.boardId || !conn.epicTypeId || !conn.storyTypeId || !conn.taskTypeId) {
    throw new HttpError(409, 'Choose the Jira project and board first.', 'JIRA_NOT_CONFIGURED');
  }
  return {
    projectKey: conn.jiraProjectKey,
    boardId: conn.boardId,
    epicTypeId: conn.epicTypeId,
    storyTypeId: conn.storyTypeId,
    taskTypeId: conn.taskTypeId,
    storyPointsFieldId: conn.storyPointsFieldId,
    pushTestCases: conn.pushTestCases,
  };
}

const mappingOf = (m: { localType: string; localId: string; jiraKey: string; lastPushedHash: string; jiraSprintId: string | null }): Mapping => ({
  localType: m.localType as LocalType,
  localId: m.localId,
  jiraKey: m.jiraKey,
  lastPushedHash: m.lastPushedHash,
  jiraSprintId: m.jiraSprintId,
});

function present(conn: Connection): JiraConnectionDto {
  const count = (t: LocalType) => conn.mappings.filter((m) => m.localType === t).length;
  return {
    siteUrl: conn.siteUrl,
    email: conn.email,
    accountName: conn.accountName,
    tokenReadable: decrypt(conn.apiToken) !== null,
    project: conn.jiraProjectKey ? { key: conn.jiraProjectKey, name: conn.jiraProjectName ?? conn.jiraProjectKey } : null,
    board: conn.boardId ? { id: conn.boardId, name: conn.boardName ?? `Board ${conn.boardId}` } : null,
    issueTypes: { epic: conn.epicTypeId, story: conn.storyTypeId, task: conn.taskTypeId },
    storyPointsFieldId: conn.storyPointsFieldId,
    mapped: { epics: count('EPIC'), items: count('ITEM'), sprints: count('SPRINT') },
    lastPush: parseJson(conn.lastPush, reportSchema.nullable(), null),
    pushTestCases: conn.pushTestCases,
  };
}

/** The backlog and the current plan, as the push sees them. */
async function localState(projectId: string) {
  const epics = await prisma.epic.findMany({
    where: { projectId },
    orderBy: { position: 'asc' },
    include: {
      items: {
        orderBy: { position: 'asc' },
        include: {
          requirements: { include: { requirement: { select: { code: true } } } },
          testCases: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], select: { code: true, title: true, level: true, mode: true, steps: true, expected: true, status: true } },
          riskAction: { select: { risk: { select: { code: true } } } },
        },
      },
    },
  });
  const plan = await planService.plan(projectId);
  const placement = plan.state === 'ok' ? plan.plan.placement : {};
  const localEpics: LocalEpic[] = epics.map((e) => ({ id: e.id, title: e.title, description: e.description }));
  const items: LocalItem[] = epics.flatMap((e) =>
    e.items.map((i) => ({
      id: i.id,
      epicId: e.id,
      type: i.type === 'TASK' ? ('TASK' as const) : ('STORY' as const),
      title: i.title,
      description: i.description,
      acceptanceCriteria: parseJson(i.acceptanceCriteria, z.array(z.string()), []),
      points: i.points,
      role: i.role,
      priority: (['MUST', 'SHOULD', 'COULD'] as const).find((p) => p === i.priority) ?? 'SHOULD',
      status: i.status === 'DESCOPED' ? ('DESCOPED' as const) : ('ACTIVE' as const),
      requirementCodes: [...new Set(i.requirements.map((l) => l.requirement.code))].sort(),
      sprintIndex: i.status === 'ACTIVE' && placement[i.id] !== undefined ? placement[i.id]! : null,
      testCases: i.testCases.flatMap((tc) => {
        const parsed = localTestCase.safeParse({ ...tc, steps: parseJson(tc.steps, z.array(z.string()), []) });
        return parsed.success ? [parsed.data] : [];
      }),
      riskCodes: i.riskAction ? [i.riskAction.risk.code] : [],
    })),
  );
  const sprints: LocalSprint[] =
    plan.state === 'ok' ? plan.plan.sprints.map((s) => ({ index: s.index, name: plan.names[s.index]?.name ?? '', goal: plan.names[s.index]?.goal ?? '', start: s.start, end: s.end })) : [];
  const planIssue = plan.state === 'ok' ? null : plan.state === 'not-ready' ? plan.reason : 'The plan has errors: fix them on the Plan page.';
  return { epics: localEpics, items, sprints, planIssue };
}

async function uncoveredOf(projectId: string) {
  const active = await prisma.specVersion.findFirst({ where: { projectId, isActive: true } });
  if (!active) return [];
  return prisma.requirement.findMany({
    where: { specVersionId: active.id, status: { not: 'OUT_OF_SCOPE' }, type: { not: 'OUT_OF_SCOPE' }, links: { none: { item: { status: 'ACTIVE' } } } },
    select: { code: true, title: true },
    orderBy: { position: 'asc' },
  });
}

/**
 * The preview's info line "N items have no reviewed test case" (test-plan
 * spec §7.1): counted like the test plan step (§3.9), over the active,
 * non-template items with criteria that aren't mitigation work.
 */
const withoutTestsOf = (projectId: string) =>
  prisma.item.count({
    where: { epic: { projectId }, status: 'ACTIVE', isTemplate: false, riskAction: { is: null }, acceptanceCriteria: { not: '[]' }, testCases: { none: { status: 'REVIEWED' } } },
  });

const keyOf = (t: LocalType, id: string) => `${t}:${id}`;
const errorText = (error: unknown) => (error instanceof HttpError ? error.message : error instanceof Error ? error.message : 'Unknown error');

export const jiraService = {
  async get(projectId: string): Promise<JiraDto> {
    const conn = await connectionOf(projectId);
    return { connection: conn ? present(conn) : null };
  },

  /** Saves the site and credentials once Jira accepts them (an empty token keeps the saved one). */
  async connect(projectId: string, input: JiraCredentialsInput): Promise<JiraDto> {
    const project = await prisma.project.findUnique({ where: { id: projectId } });
    if (!project) throw notFound('Project');
    const existing = await connectionOf(projectId);
    const siteUrl = normalizeSite(input.siteUrl);
    const token = input.apiToken || (existing ? decrypt(existing.apiToken) : null);
    if (!token) throw new HttpError(400, 'Paste your Jira API token.', 'VALIDATION_ERROR', { field: 'apiToken' });
    const me = await jiraApi(createJiraClient({ siteUrl, email: input.email, apiToken: token })).myself();
    const sameSite = existing && existing.siteUrl === siteUrl;
    const data = { siteUrl, email: input.email, apiToken: encrypt(token), accountName: me.displayName };
    await prisma.$transaction(async (tx) => {
      if (existing && !sameSite) {
        // Another site: the old keys mean nothing there.
        await tx.jiraMapping.deleteMany({ where: { projectId } });
        await tx.jiraConnection.update({
          where: { projectId },
          data: { ...data, jiraProjectKey: null, jiraProjectName: null, boardId: null, boardName: null, epicTypeId: null, storyTypeId: null, taskTypeId: null, storyPointsFieldId: null, lastPush: null },
        });
      } else {
        await tx.jiraConnection.upsert({ where: { projectId }, create: { projectId, ...data }, update: data });
      }
    });
    return this.get(projectId);
  },

  /** Forgets the connection and the key mapping. Nothing is deleted in Jira. */
  async disconnect(projectId: string): Promise<JiraDto> {
    await prisma.jiraConnection.deleteMany({ where: { projectId } });
    return { connection: null };
  },

  async projects(projectId: string) {
    const conn = await connectionOf(projectId);
    if (!conn) throw new HttpError(409, 'Connect to Jira first.', 'JIRA_NOT_CONFIGURED');
    const list = await apiOf(conn).projects();
    return { projects: list.map((p) => ({ key: p.key, name: p.name, style: p.style ?? null })) };
  },

  async boards(projectId: string, projectKey: string) {
    const conn = await connectionOf(projectId);
    if (!conn) throw new HttpError(409, 'Connect to Jira first.', 'JIRA_NOT_CONFIGURED');
    const api = apiOf(conn);
    const list = await api.boards(projectKey);
    const sprints = await Promise.all(list.map((b) => api.supportsSprints(b)));
    return { boards: list.map((b, i) => ({ id: b.id, name: b.name, type: b.type, sprints: sprints[i]! })) };
  },

  /**
   * Chooses the Jira project and board, and discovers the issue types and the
   * story points field (they differ between sites). Another project means the
   * old mapping no longer applies.
   */
  async setTarget(projectId: string, input: JiraTargetInput): Promise<JiraDto> {
    const conn = await connectionOf(projectId);
    if (!conn) throw new HttpError(409, 'Connect to Jira first.', 'JIRA_NOT_CONFIGURED');
    const api = apiOf(conn);
    const [projects, boards, types] = await Promise.all([api.projects(), api.boards(input.projectKey), api.issueTypes(input.projectKey)]);
    const project = projects.find((p) => p.key === input.projectKey);
    if (!project) throw new HttpError(400, `This account can’t see the Jira project ${input.projectKey}.`, 'VALIDATION_ERROR', { field: 'projectKey' });
    const board = boards.find((b) => b.id === input.boardId);
    if (!board) throw new HttpError(400, 'That board isn’t in this project.', 'VALIDATION_ERROR', { field: 'boardId' });
    if (!(await api.supportsSprints(board))) {
      throw new HttpError(400, `“${board.name}” has no sprints: use a Scrum board, or turn sprints on in the project settings.`, 'VALIDATION_ERROR', { field: 'boardId' });
    }
    const picked = pickIssueTypes(types);
    if (!picked.epic || !picked.story || !picked.task) throw new HttpError(400, 'This project has no Epic, Story or Task issue type.', 'VALIDATION_ERROR', { field: 'projectKey' });
    const storyFields = await api.createFields(input.projectKey, picked.story.id);
    const points = pickStoryPointsField(storyFields);
    const otherProject = conn.jiraProjectKey !== null && conn.jiraProjectKey !== input.projectKey;
    await prisma.$transaction(async (tx) => {
      if (otherProject) await tx.jiraMapping.deleteMany({ where: { projectId } });
      await tx.jiraConnection.update({
        where: { projectId },
        data: {
          jiraProjectKey: project.key,
          jiraProjectName: project.name,
          boardId: board.id,
          boardName: board.name,
          epicTypeId: picked.epic!.id,
          storyTypeId: picked.story!.id,
          taskTypeId: picked.task!.id,
          storyPointsFieldId: points?.fieldId ?? null,
          ...(otherProject ? { lastPush: null } : {}),
        },
      });
    });
    return this.get(projectId);
  },

  /**
   * Push options (test-plan spec §7.1). Turning "Push test cases in
   * descriptions" on or off changes the description of every item with
   * reviewed cases, so the next preview counts them as updates.
   */
  async setOptions(projectId: string, input: JiraOptionsInput): Promise<JiraDto> {
    const conn = await connectionOf(projectId);
    if (!conn) throw new HttpError(409, 'Connect to Jira first.', 'JIRA_NOT_CONFIGURED');
    await prisma.jiraConnection.update({ where: { projectId }, data: { pushTestCases: input.pushTestCases } });
    return this.get(projectId);
  },

  /** What a push would do now: nothing is sent to Jira. */
  async preview(projectId: string): Promise<JiraPreviewDto> {
    const conn = await connectionOf(projectId);
    if (!conn) throw new HttpError(409, 'Connect to Jira first.', 'JIRA_NOT_CONFIGURED');
    const target = targetOf(conn);
    const local = await localState(projectId);
    const mappings = conn.mappings.map(mappingOf);
    const actions = planPush({ ...local, mappings, target });
    // Moves once every sprint and item exists: count the planned items not already in place.
    const sprintKeys = new Map(mappings.filter((m) => m.localType === 'SPRINT').map((m) => [Number(m.localId), m.jiraKey]));
    const itemSprints = new Map(mappings.filter((m) => m.localType === 'ITEM').map((m) => [m.localId, m.jiraSprintId]));
    const moves = local.items.filter((i) => i.status === 'ACTIVE' && i.sprintIndex !== null && (itemSprints.get(i.id) ?? null) !== (sprintKeys.get(i.sprintIndex) ?? 'new')).length;
    return {
      counts: countActions(actions),
      moves,
      uncovered: await uncoveredOf(projectId),
      planIssue: local.planIssue,
      withoutTests: await withoutTestsOf(projectId),
      actions: actions.map((a) => ({ ...a, reason: a.reason ?? null })),
    };
  },

  /**
   * Which pushed items are done in Jira (status category "Done"), in one search.
   * `connected` is false when the project was never pushed; `error` when Jira
   * couldn't answer (the caller falls back to ticking by hand).
   */
  async doneState(projectId: string): Promise<{ connected: boolean; keys: Map<string, string>; done: Set<string>; error: string | null }> {
    const conn = await connectionOf(projectId);
    const itemMaps = conn?.mappings.filter((m) => m.localType === 'ITEM') ?? [];
    const keys = new Map(itemMaps.map((m) => [m.localId, m.jiraKey]));
    if (!conn?.jiraProjectKey || !itemMaps.length) return { connected: false, keys, done: new Set(), error: null };
    try {
      const doneKeys = await apiOf(conn).searchKeys(`project = "${conn.jiraProjectKey}" AND labels = ${APP_LABEL} AND statusCategory = Done`);
      return { connected: true, keys, done: new Set(itemMaps.filter((m) => doneKeys.has(m.jiraKey)).map((m) => m.localId)), error: null };
    } catch (error) {
      return { connected: true, keys, done: new Set(), error: errorText(error) };
    }
  },

  async push(projectId: string, input: { dryRun: boolean; confirmUncovered: boolean; only: string[] }) {
    const conn = await connectionOf(projectId);
    if (!conn) throw new HttpError(409, 'Connect to Jira first.', 'JIRA_NOT_CONFIGURED');
    targetOf(conn);
    apiOf(conn);
    if (!input.dryRun && !input.confirmUncovered) {
      const uncovered = await uncoveredOf(projectId);
      if (uncovered.length) {
        throw new HttpError(409, `${uncovered.length} requirement${uncovered.length === 1 ? ' is' : 's are'} not covered by any item. Cover ${uncovered.length === 1 ? 'it' : 'them'}, or confirm ${uncovered.length === 1 ? 'it was' : 'they were'} left out on purpose.`, 'CONFIRMATION_REQUIRED');
      }
    }
    return jobsService.start({ projectId, kind: 'JIRA_PUSH' }, (ctx) => (input.dryRun ? dryRun(projectId, ctx) : push(projectId, new Set(input.only), ctx)));
  },
};

// ─── Dry run ────────────────────────────────────────────────────────────────

/** Checks access, types, fields, board and the existing issues, then lists what would happen. Creates nothing. */
async function dryRun(projectId: string, ctx: JobContext) {
  const conn = (await connectionOf(projectId))!;
  const target = targetOf(conn);
  const api = apiOf(conn);
  const checks: JiraCheck[] = [];
  const check = async (label: string, run: () => Promise<string>) => {
    try {
      checks.push({ label, ok: true, detail: await run() });
    } catch (error) {
      checks.push({ label, ok: false, detail: errorText(error) });
    }
  };
  await ctx.progress('Checking the connection', 0, 5);
  await check('Signed in', async () => `as ${(await api.myself()).displayName}`);
  await ctx.progress('Checking the project and issue types', 1, 5);
  await check('Issue types', async () => {
    const types = await api.issueTypes(target.projectKey);
    const ids = new Set(types.map((t) => t.id));
    const missing = [target.epicTypeId, target.storyTypeId, target.taskTypeId].filter((id) => !ids.has(id));
    if (missing.length) throw new Error('Some issue types changed in Jira: choose the project again.');
    return types.filter((t) => [target.epicTypeId, target.storyTypeId, target.taskTypeId].includes(t.id)).map((t) => t.name).join(', ');
  });
  await ctx.progress('Checking the fields', 2, 5);
  await check('Fields', async () => {
    const problems: string[] = [];
    for (const [name, id] of [['Story', target.storyTypeId], ['Task', target.taskTypeId], ['Epic', target.epicTypeId]] as const) {
      const fields = await api.createFields(target.projectKey, id);
      const has = new Set(fields.map((f) => f.fieldId));
      const filled = new Set(['project', 'issuetype', 'summary', 'description', 'labels', 'parent', 'reporter', target.storyPointsFieldId ?? '']);
      const required = fields.filter((f) => f.required && !f.hasDefaultValue && !filled.has(f.fieldId));
      if (!has.has('labels')) problems.push(`${name}: no Labels field on the create screen`);
      if (!has.has('description')) problems.push(`${name}: no Description field on the create screen`);
      if (name !== 'Epic' && target.storyPointsFieldId && !has.has(target.storyPointsFieldId)) problems.push(`${name}: the story points field isn’t on the create screen`);
      if (required.length) problems.push(`${name}: required fields the app doesn’t fill (${required.map((f) => f.name).join(', ')})`);
    }
    if (problems.length) throw new Error(problems.join(' · '));
    return target.storyPointsFieldId ? `labels, description and story points (${target.storyPointsFieldId})` : 'labels and description; no story points field found, points won’t be sent';
  });
  await ctx.progress('Checking the board', 3, 5);
  await check('Board', async () => `${(await api.boardSprints(target.boardId)).length} sprints on ${conn.boardName ?? `board ${target.boardId}`}`);
  await ctx.progress('Comparing with what’s in Jira', 4, 5);
  await check('Issues already pushed', async () => {
    const issueMaps = conn.mappings.filter((m) => m.localType !== 'SPRINT');
    if (!issueMaps.length) return 'none yet';
    const existing = await api.searchKeys(`project = "${target.projectKey}" AND labels = ${APP_LABEL}`);
    const gone = issueMaps.filter((m) => !existing.has(m.jiraKey)).length;
    return gone ? `${issueMaps.length - gone} still in Jira, ${gone} deleted there (they would be created again)` : `${issueMaps.length} still in Jira`;
  });
  const local = await localState(projectId);
  const actions = planPush({ ...local, mappings: conn.mappings.map(mappingOf), target });
  const results: JiraResult[] = actions.map((a) => ({
    ...a,
    action: a.kind,
    status: a.kind === 'CREATE' || a.kind === 'UPDATE' ? 'PLANNED' : 'SKIPPED',
    error: a.reason ?? null,
  }));
  await saveReport(projectId, { at: new Date().toISOString(), dryRun: true, checks, results });
  await ctx.progress('Done', 5, 5);
}

// ─── Push ───────────────────────────────────────────────────────────────────

async function push(projectId: string, only: Set<string>, ctx: JobContext) {
  const conn = (await connectionOf(projectId))!;
  const target = targetOf(conn);
  const api = apiOf(conn);
  const local = await localState(projectId);

  // 1. Forget keys of issues or sprints deleted in Jira, so they are created again.
  await ctx.progress('Comparing with what’s in Jira', 0, 1);
  const existingIssues = conn.mappings.some((m) => m.localType !== 'SPRINT') ? await api.searchKeys(`project = "${target.projectKey}" AND labels = ${APP_LABEL}`) : new Set<string>();
  const existingSprints = conn.mappings.some((m) => m.localType === 'SPRINT') ? new Set((await api.boardSprints(target.boardId)).map((s) => String(s.id))) : new Set<string>();
  const stale = conn.mappings.filter((m) => (m.localType === 'SPRINT' ? !existingSprints.has(m.jiraKey) : !existingIssues.has(m.jiraKey)));
  if (stale.length) await prisma.jiraMapping.deleteMany({ where: { id: { in: stale.map((m) => m.id) } } });
  const mappings = new Map(
    conn.mappings.filter((m) => !stale.includes(m)).map((m) => [keyOf(m.localType as LocalType, m.localId), mappingOf(m)]),
  );

  // 2. What to do; a retry keeps to the chosen entities (and the epics their items need).
  let actions = planPush({ ...local, mappings: [...mappings.values()], target });
  if (only.size) {
    const items = local.items.filter((i) => only.has(keyOf('ITEM', i.id)));
    const needed = new Set([...only, ...items.map((i) => keyOf('EPIC', i.epicId))]);
    actions = actions.filter((a) => needed.has(keyOf(a.localType, a.localId)));
  }
  const todo = actions.filter((a) => a.kind === 'CREATE' || a.kind === 'UPDATE');
  const total = todo.length + 1;
  let done = 0;
  const results = new Map<string, JiraResult>();
  const record = (a: PushAction, status: JiraResult['status'], jiraKey: string | null, error: string | null, action: JiraResult['action'] = a.kind) =>
    results.set(keyOf(a.localType, a.localId), { localType: a.localType, localId: a.localId, title: a.title, action, status, jiraKey, error });
  for (const a of actions) if (a.kind === 'UNCHANGED' || a.kind === 'SKIP') record(a, a.kind === 'UNCHANGED' ? 'OK' : 'SKIPPED', a.jiraKey, a.reason ?? null);

  const save = async (localType: LocalType, localId: string, jiraKey: string, hash: string) => {
    const m = await prisma.jiraMapping.upsert({
      where: { projectId_localType_localId: { projectId, localType, localId } },
      create: { projectId, localType, localId, jiraKey, lastPushedHash: hash },
      update: { jiraKey, lastPushedHash: hash },
    });
    mappings.set(keyOf(localType, localId), mappingOf(m));
  };
  const epics = new Map(local.epics.map((e) => [e.id, e]));
  const items = new Map(local.items.map((i) => [i.id, i]));
  const sprints = new Map(local.sprints.map((s) => [String(s.index), s]));

  // 3. Epics, then items (they need their epic's key), created 50 at a time.
  for (const type of ['EPIC', 'ITEM'] as const) {
    const creates = todo.filter((a) => a.localType === type && a.kind === 'CREATE');
    for (let batch of chunk(creates)) {
      await ctx.progress(`Creating ${type === 'EPIC' ? 'epics' : 'items'} in Jira`, done, total);
      // An item is only created under its epic: one without would never get it later.
      const orphans = type === 'ITEM' ? batch.filter((a) => !epicKeyOf(items.get(a.localId)!)) : [];
      for (const a of orphans) record(a, 'FAILED', null, 'Its epic isn’t in Jira yet: retry once the epic is created.');
      batch = batch.filter((a) => !orphans.includes(a));
      if (!batch.length) {
        done += orphans.length;
        continue;
      }
      const payloads = batch.map((a) => (type === 'EPIC' ? { fields: epicFields(epics.get(a.localId)!, target) } : { fields: itemFields(items.get(a.localId)!, target, epicKeyOf(items.get(a.localId)!)) }));
      let res: BulkResult;
      try {
        res = await api.bulkCreate(payloads);
      } catch (error) {
        for (const a of batch) record(a, 'FAILED', null, errorText(error));
        done += batch.length;
        continue;
      }
      const failed = new Map(res.errors.map((e) => [e.failedElementNumber, e]));
      let next = 0;
      for (const [n, a] of batch.entries()) {
        const err = failed.get(n);
        if (err) {
          record(a, 'FAILED', null, jiraMessage(err.elementErrors, err.status ?? 400));
          continue;
        }
        const created = res.issues[next++];
        if (!created) {
          record(a, 'FAILED', null, 'Jira didn’t return the new issue.');
          continue;
        }
        await save(type, a.localId, created.key, type === 'EPIC' ? epicHash(epics.get(a.localId)!, target) : itemHash(items.get(a.localId)!, target));
        record(a, 'OK', created.key, null);
      }
      done += batch.length;
    }
    for (const a of todo.filter((x) => x.localType === type && x.kind === 'UPDATE')) {
      await ctx.progress(`Updating ${type === 'EPIC' ? 'epics' : 'items'} in Jira`, done++, total);
      try {
        if (type === 'EPIC') {
          await api.updateIssue(a.jiraKey!, updateFields(epicFields(epics.get(a.localId)!, target)));
          await save(type, a.localId, a.jiraKey!, epicHash(epics.get(a.localId)!, target));
        } else {
          const item = items.get(a.localId)!;
          await api.updateIssue(a.jiraKey!, updateFields(itemFields(item, target, epicKeyOf(item))));
          await save(type, a.localId, a.jiraKey!, itemHash(item, target));
        }
        record(a, 'OK', a.jiraKey, null);
      } catch (error) {
        record(a, 'FAILED', a.jiraKey, errorText(error));
      }
    }
  }

  // 4. Sprints of the plan, created or updated on the board.
  for (const a of todo.filter((x) => x.localType === 'SPRINT')) {
    await ctx.progress('Creating sprints', done++, total);
    const sprint = sprints.get(a.localId)!;
    const body = sprintBody(sprint, target);
    try {
      if (a.kind === 'CREATE') {
        const created = await api.createSprint(body);
        await save('SPRINT', a.localId, String(created.id), sprintHash(sprint, target));
        record(a, 'OK', String(created.id), null);
      } else {
        await api.updateSprint(a.jiraKey!, { name: body.name, goal: body.goal, startDate: body.startDate, endDate: body.endDate });
        await save('SPRINT', a.localId, a.jiraKey!, sprintHash(sprint, target));
        record(a, 'OK', a.jiraKey, null);
      }
    } catch (error) {
      record(a, 'FAILED', a.jiraKey, errorText(error));
    }
  }

  // 5. Each planned item into its sprint (50 per call), only when it isn't there yet.
  await ctx.progress('Moving items into their sprints', done, total);
  const moveScope = only.size ? local.items.filter((i) => only.has(keyOf('ITEM', i.id))) : local.items;
  for (const [index, ids] of sprintMoves(moveScope, [...mappings.values()])) {
    const sprintId = mappings.get(keyOf('SPRINT', String(index)))!.jiraKey;
    for (const batch of chunk(ids)) {
      const keys = batch.map((id) => mappings.get(keyOf('ITEM', id))!.jiraKey);
      try {
        await api.moveToSprint(sprintId, keys);
        await prisma.jiraMapping.updateMany({ where: { projectId, localType: 'ITEM', localId: { in: batch } }, data: { jiraSprintId: sprintId } });
        for (const id of batch) {
          const m = mappings.get(keyOf('ITEM', id))!;
          mappings.set(keyOf('ITEM', id), { ...m, jiraSprintId: sprintId });
        }
      } catch (error) {
        // The issues exist: report the move failure on each, so a retry moves them.
        for (const id of batch) {
          const item = items.get(id)!;
          results.set(keyOf('ITEM', id), { localType: 'ITEM', localId: id, title: item.title, action: 'MOVE', status: 'FAILED', jiraKey: mappings.get(keyOf('ITEM', id))!.jiraKey, error: `Not moved into sprint ${index + 1}: ${errorText(error)}` });
        }
      }
    }
  }

  // A retry replaces only its own lines in the last report.
  const previous = only.size ? parseJson(conn.lastPush, reportSchema.nullable(), null) : null;
  const merged = previous && !previous.dryRun ? new Map(previous.results.map((r) => [keyOf(r.localType, r.localId), r])) : new Map<string, JiraResult>();
  // (lines a retry left unchanged keep what the earlier push reported, e.g. "created").
  for (const [k, r] of results) if (!only.size || !merged.has(k) || (r.action !== 'UNCHANGED' && r.action !== 'SKIP')) merged.set(k, r);
  await saveReport(projectId, { at: new Date().toISOString(), dryRun: false, checks: [], results: [...merged.values()] });
  void projectsService.touch(projectId);
  await ctx.progress('Done', total, total);

  function epicKeyOf(item: LocalItem): string | null {
    return mappings.get(keyOf('EPIC', item.epicId))?.jiraKey ?? null;
  }
}

async function saveReport(projectId: string, report: JiraPushReport) {
  await prisma.jiraConnection.update({ where: { projectId }, data: { lastPush: JSON.stringify(report) } });
}

