// A mock Jira Cloud for the API checks (test-plan spec §11.2): Jira REST v3 and
// Agile 1.0, in memory, for the calls `src/server/modules/jira/jira.api.ts`
// makes (myself, projects, boards, issue types, create meta, bulk create,
// issue update, /search/jql, board sprints, sprints, sprint issues). It checks
// what the real API refuses (Basic auth, 50 issues per bulk call, the 32,767
// characters of a description, labels with spaces, fields not on the screen),
// so a push that passes here doesn't fail on a real site for those reasons.
//
//   node scripts/mock-jira.mjs --port 3399 [--host 127.0.0.1] [--token secret] [--quiet]
//
// In the app, connect to http://127.0.0.1:3399 with any email and token (or
// the one given with --token): project S2S, Scrum board 1, Kanban board 2.
//
// Test helpers, outside the Jira API and without auth, under /__mock:
//   GET    /__mock/issues               every issue with its stored ADF description and its length
//   GET    /__mock/sprints              every sprint with its issue keys
//   POST   /__mock/issues/KEY/status    { "category": "new" | "indeterminate" | "done" } (Jira's status categories)
//   DELETE /__mock/issues/KEY           as if deleted in Jira: the next push creates it again
//   POST   /__mock/reset                forget every issue and sprint
//
// Only the method, path and status of each request are logged: issue text is
// client data.
import http from 'node:http';
import { pathToFileURL } from 'node:url';

/** Jira refuses a description over this many characters of stored ADF. */
export const DESCRIPTION_LIMIT = 32_767;
export const BULK_MAX = 50;
const SUMMARY_MAX = 255;
const SPRINT_NAME_MAX = 30;
const SEARCH_PAGE_MAX = 100;
const STORY_POINTS_FIELD = 'customfield_10016';

const ISSUE_TYPES = [
  { id: '10000', name: 'Epic', hierarchyLevel: 1, subtask: false },
  { id: '10001', name: 'Story', hierarchyLevel: 0, subtask: false },
  { id: '10002', name: 'Task', hierarchyLevel: 0, subtask: false },
  { id: '10003', name: 'Subtask', hierarchyLevel: -1, subtask: true },
];
const EPIC_TYPE = '10000';
const SUBTASK_TYPE = '10003';
const STATUS_CATEGORIES = ['new', 'indeterminate', 'done'];
/** JQL `statusCategory = …` values, by name or key. */
const STATUS_CATEGORY_NAMES = { 'to do': 'new', new: 'new', 'in progress': 'indeterminate', indeterminate: 'indeterminate', done: 'done' };

/** The create screen of an issue type: what can be set, as /createmeta lists it. */
function createFields(typeId) {
  const fields = [
    { fieldId: 'project', key: 'project', name: 'Project', required: true, hasDefaultValue: false, schema: { type: 'project' } },
    { fieldId: 'issuetype', key: 'issuetype', name: 'Issue Type', required: true, hasDefaultValue: false, schema: { type: 'issuetype' } },
    { fieldId: 'summary', key: 'summary', name: 'Summary', required: true, hasDefaultValue: false, schema: { type: 'string' } },
    { fieldId: 'description', key: 'description', name: 'Description', required: false, hasDefaultValue: false, schema: { type: 'string' } },
    { fieldId: 'labels', key: 'labels', name: 'Labels', required: false, hasDefaultValue: false, schema: { type: 'array' } },
    { fieldId: 'reporter', key: 'reporter', name: 'Reporter', required: true, hasDefaultValue: true, schema: { type: 'user' } },
  ];
  if (typeId === EPIC_TYPE) return fields;
  return [
    ...fields,
    { fieldId: 'parent', key: 'parent', name: 'Parent', required: typeId === SUBTASK_TYPE, hasDefaultValue: false, schema: { type: 'issuelink' } },
    {
      fieldId: STORY_POINTS_FIELD,
      key: STORY_POINTS_FIELD,
      name: 'Story point estimate',
      required: false,
      hasDefaultValue: false,
      schema: { type: 'number', custom: 'com.pyxis.greenhopper.jira:jsw-story-points' },
    },
  ];
}

const json = (status, body) => (status === 204 ? new Response(null, { status }) : Response.json(body, { status }));
const jiraError = (status, errorMessages, errors = {}) => json(status, { errorMessages, errors });
const notFound = (what) => jiraError(404, [`${what} does not exist or you do not have permission to see it.`]);

async function readBody(request) {
  const text = await request.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** An Atlassian Document Format document, as a description must be on REST v3. */
const isAdf = (value) => Boolean(value) && typeof value === 'object' && value.type === 'doc' && value.version === 1 && Array.isArray(value.content);

/**
 * The mock's state and its request handler (web `Request` → `Response`), so
 * tests can drive it without a socket and the CLI can serve it over HTTP.
 * `token`: the only API token accepted; any non-empty one when null.
 *
 * @param {{ token?: string | null; projectKey?: string; projectName?: string }} [options]
 */
export function createMockJira({ token = null, projectKey = 'S2S', projectName = 'Spec2Sprint demo' } = {}) {
  const project = { id: '10100', key: projectKey, name: projectName, style: 'classic' };
  const boards = [
    { id: 1, name: `${projectKey} board`, type: 'scrum' },
    { id: 2, name: `${projectKey} kanban`, type: 'kanban' },
  ];
  /** @type {Map<string, { id: string; key: string; fields: Record<string, unknown>; statusCategory: string; sprintId: number | null }>} */
  const issues = new Map();
  /** @type {Map<number, { id: number; name: string; goal: string; startDate: string; endDate: string; originBoardId: number; state: string }>} */
  const sprints = new Map();
  let issueSeq = 0;
  let sprintSeq = 0;

  const reset = () => {
    issues.clear();
    sprints.clear();
    issueSeq = 0;
    sprintSeq = 0;
  };

  /** The account name from Basic auth, or null when Jira would answer 401. */
  function signedIn(request) {
    const header = request.headers.get('authorization') ?? '';
    if (!header.startsWith('Basic ')) return null;
    const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
    const at = decoded.indexOf(':');
    if (at < 1) return null;
    const email = decoded.slice(0, at);
    const given = decoded.slice(at + 1);
    if (!given || (token !== null && given !== token)) return null;
    return email;
  }

  /**
   * What Jira would refuse in an issue's fields, as `{ field: message }`.
   * `create`: project and issue type are required; on an edit they can't be set.
   */
  function fieldErrors(fields, typeId, create) {
    const errors = {};
    const allowed = new Set(createFields(typeId).map((f) => f.fieldId));
    for (const name of Object.keys(fields)) {
      if (!allowed.has(name) || (!create && (name === 'project' || name === 'issuetype'))) {
        errors[name] = `Field '${name}' cannot be set. It is not on the appropriate screen, or unknown.`;
      }
    }
    if (create || 'summary' in fields) {
      const summary = fields.summary;
      if (typeof summary !== 'string' || !summary.trim()) errors.summary = 'You must specify a summary of the issue.';
      else if (summary.length > SUMMARY_MAX) errors.summary = `Summary must be less than ${SUMMARY_MAX} characters.`;
      else if (/[\r\n]/.test(summary)) errors.summary = 'The summary is invalid because it contains newline characters.';
    }
    if ('description' in fields && fields.description !== null) {
      if (!isAdf(fields.description)) errors.description = 'Operation value must be an Atlassian Document (see the Atlassian Document Format).';
      else if (JSON.stringify(fields.description).length > DESCRIPTION_LIMIT) {
        errors.description = `The entered text is too long. It exceeds the allowed limit of ${DESCRIPTION_LIMIT.toLocaleString('en-US')} characters.`;
      }
    }
    if ('labels' in fields) {
      const labels = fields.labels;
      if (!Array.isArray(labels) || labels.some((l) => typeof l !== 'string')) errors.labels = 'Labels must be a list of strings.';
      else {
        const bad = labels.find((l) => !l || /\s/.test(l) || l.length > 255);
        if (bad !== undefined) errors.labels = `The label '${bad}' contains spaces which is invalid.`;
      }
    }
    if ('parent' in fields && !errors.parent) {
      const key = fields.parent?.key;
      const parent = typeof key === 'string' ? issues.get(key) : undefined;
      if (!parent) errors.parent = `Could not find issue by id or key.`;
      else if (parent.fields.issuetype.id !== EPIC_TYPE) errors.parent = 'The parent must be an epic.';
    }
    if (STORY_POINTS_FIELD in fields && !errors[STORY_POINTS_FIELD] && typeof fields[STORY_POINTS_FIELD] !== 'number' && fields[STORY_POINTS_FIELD] !== null) {
      errors[STORY_POINTS_FIELD] = 'Operation value must be a number.';
    }
    return errors;
  }

  function createIssue(fields) {
    if (!fields || typeof fields !== 'object') return { errors: { fields: 'Fields are required.' } };
    const errors = {};
    if (fields.project?.key !== project.key && fields.project?.id !== project.id) errors.project = 'valid project is required';
    const typeId = fields.issuetype?.id;
    if (!ISSUE_TYPES.some((t) => t.id === typeId)) errors.issuetype = 'valid issue type is required';
    if (Object.keys(errors).length) return { errors };
    const more = fieldErrors(fields, typeId, true);
    if (Object.keys(more).length) return { errors: more };
    issueSeq++;
    const issue = {
      id: String(10_000 + issueSeq),
      key: `${project.key}-${issueSeq}`,
      fields: { ...fields, project: { id: project.id, key: project.key }, issuetype: { id: typeId } },
      statusCategory: 'new',
      sprintId: null,
    };
    issues.set(issue.key, issue);
    return { issue };
  }

  /** The JQL the app sends: clauses `field = value` joined by AND, on project, labels and statusCategory. */
  function matcher(jql) {
    const clauses = String(jql ?? '')
      .split(/\s+AND\s+/i)
      .map((c) => c.trim())
      .filter(Boolean);
    const tests = [];
    for (const clause of clauses) {
      const m = /^(\w+)\s*=\s*(?:"([^"]*)"|(\S+))$/.exec(clause);
      if (!m) return { error: `Error in the JQL Query: unsupported clause '${clause}'.` };
      const field = m[1].toLowerCase();
      const value = m[2] ?? m[3];
      if (field === 'project') tests.push((i) => i.fields.project.key === value || i.fields.project.id === value);
      else if (field === 'labels') tests.push((i) => Array.isArray(i.fields.labels) && i.fields.labels.includes(value));
      else if (field === 'statuscategory') {
        const category = STATUS_CATEGORY_NAMES[value.toLowerCase()];
        if (!category) return { error: `The value '${value}' does not exist for the field 'statusCategory'.` };
        tests.push((i) => i.statusCategory === category);
      } else return { error: `Field '${m[1]}' does not exist or you do not have permission to view it.` };
    }
    return { test: (i) => tests.every((t) => t(i)) };
  }

  const presentIssue = (i) => ({
    id: i.id,
    key: i.key,
    fields: { ...i.fields, status: { statusCategory: { key: i.statusCategory } }, sprint: i.sprintId === null ? null : { id: i.sprintId } },
  });
  const presentSprint = (s) => ({ ...s, self: `/rest/agile/1.0/sprint/${s.id}` });
  const page = (list, url, max) => {
    const startAt = Math.max(0, Number(url.searchParams.get('startAt')) || 0);
    const maxResults = Math.min(max, Math.max(1, Number(url.searchParams.get('maxResults')) || max));
    const values = list.slice(startAt, startAt + maxResults);
    return { startAt, maxResults, total: list.length, isLast: startAt + values.length >= list.length, values };
  };

  /** The test helpers under /__mock (no auth: a local test tool). */
  async function control(request, parts) {
    const method = request.method;
    if (method === 'GET' && parts[0] === 'issues' && parts.length === 1) {
      return json(200, {
        issues: [...issues.values()].map((i) => ({
          key: i.key,
          typeId: i.fields.issuetype.id,
          summary: i.fields.summary,
          labels: i.fields.labels ?? [],
          parent: i.fields.parent?.key ?? null,
          points: i.fields[STORY_POINTS_FIELD] ?? null,
          description: i.fields.description ?? null,
          descriptionLength: i.fields.description ? JSON.stringify(i.fields.description).length : 0,
          statusCategory: i.statusCategory,
          sprintId: i.sprintId,
        })),
      });
    }
    if (method === 'GET' && parts[0] === 'sprints' && parts.length === 1) {
      return json(200, {
        sprints: [...sprints.values()].map((s) => ({ ...s, issues: [...issues.values()].filter((i) => i.sprintId === s.id).map((i) => i.key) })),
      });
    }
    if (parts[0] === 'issues' && parts.length >= 2) {
      const issue = issues.get(parts[1]);
      if (!issue) return notFound(`Issue ${parts[1]}`);
      if (method === 'DELETE' && parts.length === 2) {
        issues.delete(issue.key);
        return json(204);
      }
      if (method === 'POST' && parts[2] === 'status' && parts.length === 3) {
        const body = await readBody(request);
        if (!STATUS_CATEGORIES.includes(body?.category)) return jiraError(400, [`category must be one of ${STATUS_CATEGORIES.join(', ')}.`]);
        issue.statusCategory = body.category;
        return json(204);
      }
    }
    if (method === 'POST' && parts[0] === 'reset' && parts.length === 1) {
      reset();
      return json(204);
    }
    return notFound('This mock endpoint');
  }

  /** Jira REST v3 and Agile 1.0, behind Basic auth. */
  async function api(request, url, email) {
    const method = request.method;
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    const route = parts.join('/');

    if (method === 'GET' && route === 'rest/api/3/myself') {
      return json(200, { accountId: 'mock-account', displayName: 'Mock Jira user', emailAddress: email });
    }
    if (method === 'GET' && route === 'rest/api/3/project/search') return json(200, page([project], url, 50));

    if (method === 'GET' && parts.slice(0, 5).join('/') === 'rest/api/3/issue/createmeta' && parts[6] === 'issuetypes') {
      if (parts[5] !== project.key && parts[5] !== project.id) return notFound(`Project ${parts[5]}`);
      if (parts.length === 7) {
        const p = page(ISSUE_TYPES, url, 50);
        return json(200, { startAt: p.startAt, maxResults: p.maxResults, total: p.total, issueTypes: p.values });
      }
      if (parts.length === 8) {
        if (!ISSUE_TYPES.some((t) => t.id === parts[7])) return notFound(`Issue type ${parts[7]}`);
        const p = page(createFields(parts[7]), url, 200);
        return json(200, { startAt: p.startAt, maxResults: p.maxResults, total: p.total, fields: p.values });
      }
    }

    if (method === 'POST' && route === 'rest/api/3/issue/bulk') {
      const body = await readBody(request);
      const updates = body?.issueUpdates;
      if (!Array.isArray(updates) || !updates.length) return jiraError(400, ['issueUpdates must be a non-empty list.']);
      if (updates.length > BULK_MAX) return jiraError(400, [`You can create at most ${BULK_MAX} issues in one bulk request.`]);
      const created = [];
      const errors = [];
      updates.forEach((update, n) => {
        const result = createIssue(update?.fields);
        if (result.issue) created.push({ id: result.issue.id, key: result.issue.key, self: `/rest/api/3/issue/${result.issue.id}` });
        else errors.push({ status: 400, failedElementNumber: n, elementErrors: { errorMessages: [], errors: result.errors } });
      });
      // Like Jira: 201 when at least one issue was created, else 400 with the same body.
      return json(created.length ? 201 : 400, { issues: created, errors });
    }

    if (parts.slice(0, 4).join('/') === 'rest/api/3/issue' && parts.length === 5) {
      const issue = issues.get(parts[4]) ?? [...issues.values()].find((i) => i.id === parts[4]);
      if (!issue) return notFound(`Issue ${parts[4]}`);
      if (method === 'GET') return json(200, presentIssue(issue));
      if (method === 'PUT') {
        const body = await readBody(request);
        const fields = body?.fields;
        if (!fields || typeof fields !== 'object') return jiraError(400, ['fields are required.']);
        const errors = fieldErrors(fields, issue.fields.issuetype.id, false);
        if (Object.keys(errors).length) return jiraError(400, [], errors);
        Object.assign(issue.fields, fields);
        return json(204);
      }
    }

    if (method === 'POST' && route === 'rest/api/3/search/jql') {
      const body = await readBody(request);
      const match = matcher(body?.jql);
      if (match.error) return jiraError(400, [match.error]);
      const all = [...issues.values()].filter(match.test).sort((a, b) => Number(a.id) - Number(b.id));
      const startAt = body?.nextPageToken ? Number(Buffer.from(String(body.nextPageToken), 'base64').toString('utf8')) || 0 : 0;
      const maxResults = Math.min(SEARCH_PAGE_MAX, Math.max(1, Number(body?.maxResults) || 50));
      const slice = all.slice(startAt, startAt + maxResults);
      const next = startAt + slice.length;
      const isLast = next >= all.length;
      return json(200, {
        issues: slice.map((i) => ({ id: i.id, key: i.key, fields: { summary: i.fields.summary } })),
        isLast,
        ...(isLast ? {} : { nextPageToken: Buffer.from(String(next)).toString('base64') }),
      });
    }

    if (method === 'GET' && route === 'rest/agile/1.0/board') {
      const key = url.searchParams.get('projectKeyOrId');
      const list = !key || key === project.key || key === project.id ? boards : [];
      return json(200, page(list, url, 50));
    }
    if (method === 'GET' && parts.slice(0, 3).join('/') === 'rest/agile/1.0' && parts[3] === 'board' && parts[5] === 'sprint' && parts.length === 6) {
      const board = boards.find((b) => String(b.id) === parts[4]);
      if (!board) return notFound(`Board ${parts[4]}`);
      if (board.type !== 'scrum') return jiraError(400, ['The board does not support sprints']);
      const list = [...sprints.values()].filter((s) => s.originBoardId === board.id).map(presentSprint);
      return json(200, page(list, url, 50));
    }

    if (method === 'POST' && route === 'rest/agile/1.0/sprint') {
      const body = (await readBody(request)) ?? {};
      const board = boards.find((b) => b.id === body.originBoardId);
      const errors = sprintErrors(body, true);
      if (!board) errors.originBoardId = 'Board does not exist or you do not have permission to see it.';
      else if (board.type !== 'scrum') errors.originBoardId = 'The board does not support sprints';
      if (Object.keys(errors).length) return jiraError(400, [], errors);
      sprintSeq++;
      const sprint = { id: sprintSeq, name: body.name, goal: body.goal ?? '', startDate: body.startDate, endDate: body.endDate, originBoardId: board.id, state: 'future' };
      sprints.set(sprint.id, sprint);
      return json(201, presentSprint(sprint));
    }
    if (method === 'POST' && parts.slice(0, 3).join('/') === 'rest/agile/1.0' && parts[3] === 'sprint' && (parts.length === 5 || (parts.length === 6 && parts[5] === 'issue'))) {
      const sprint = sprints.get(Number(parts[4]));
      if (!sprint) return notFound(`Sprint ${parts[4]}`);
      const body = (await readBody(request)) ?? {};
      if (parts.length === 5) {
        // A partial update: only the fields sent change.
        const errors = sprintErrors({ ...sprint, ...body }, false);
        if (Object.keys(errors).length) return jiraError(400, [], errors);
        for (const k of ['name', 'goal', 'startDate', 'endDate']) if (body[k] !== undefined) sprint[k] = body[k];
        return json(200, presentSprint(sprint));
      }
      const keys = body.issues;
      if (!Array.isArray(keys) || !keys.length) return jiraError(400, ['issues must be a non-empty list.']);
      if (keys.length > BULK_MAX) return jiraError(400, [`You can move at most ${BULK_MAX} issues at once.`]);
      if (sprint.state === 'closed') return jiraError(400, ['Issues can only be moved to an active or future sprint.']);
      const missing = keys.filter((k) => !issues.has(k));
      if (missing.length) return jiraError(400, [`Issue does not exist or you do not have permission to see it: ${missing.join(', ')}`]);
      for (const k of keys) issues.get(k).sprintId = sprint.id;
      return json(204);
    }

    return notFound(`${method} /${route}`);
  }

  function sprintErrors(body, create) {
    const errors = {};
    if (typeof body.name !== 'string' || !body.name.trim()) errors.name = 'Sprint name is required.';
    else if (body.name.length > SPRINT_NAME_MAX) errors.name = `Sprint name must be ${SPRINT_NAME_MAX} characters or fewer.`;
    if (create || body.startDate !== undefined || body.endDate !== undefined) {
      const start = Date.parse(body.startDate);
      const end = Date.parse(body.endDate);
      if (Number.isNaN(start)) errors.startDate = 'Start date is invalid.';
      if (Number.isNaN(end)) errors.endDate = 'End date is invalid.';
      else if (!Number.isNaN(start) && end <= start) errors.endDate = 'The end date must be after the start date.';
    }
    return errors;
  }

  /** @param {Request} request */
  async function handle(request) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/__mock/')) return control(request, url.pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent));
    const email = signedIn(request);
    if (email === null) return new Response('Client must be authenticated to access this resource.', { status: 401, headers: { 'content-type': 'text/plain' } });
    return api(request, url, email);
  }

  return { handle, reset };
}

function option(name, fallback) {
  const at = process.argv.indexOf(`--${name}`);
  return at > -1 && process.argv[at + 1] ? process.argv[at + 1] : fallback;
}

/** Serves the mock over HTTP until SIGINT or SIGTERM. */
function serve() {
  const port = Number(option('port', '3399'));
  const host = option('host', '127.0.0.1');
  const quiet = process.argv.includes('--quiet');
  const mock = createMockJira({ token: option('token', null) });
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    let response;
    try {
      // Only what the mock reads: the auth and the body's type.
      const headers = new Headers();
      for (const k of ['authorization', 'content-type']) if (typeof req.headers[k] === 'string') headers.set(k, req.headers[k]);
      response = await mock.handle(new Request(`http://${host}:${port}${req.url}`, { method: req.method, headers, body: body.length ? body : undefined }));
    } catch (error) {
      response = Response.json({ errorMessages: [error instanceof Error ? error.message : 'Mock error'], errors: {} }, { status: 500 });
    }
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
    if (!quiet) console.log(`${req.method} ${req.url?.split('?')[0]} ${response.status}`);
  });
  server.listen(port, host, () => console.log(`Mock Jira on http://${host}:${port} (project S2S, Scrum board 1)`));
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) serve();
