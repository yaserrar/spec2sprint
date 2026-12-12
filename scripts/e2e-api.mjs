// API integration checks for the test plan and the risk map (test-plan spec §11.2).
//
// Drives a running production build (`npm run build && npm start`) on a scratch
// database with AI_PROVIDER=fake, through the HTTP API only, on the made-up
// sample spec in samples/, and a mock Jira (`node scripts/mock-jira.mjs`). Never
// point it at your own data: it creates a project, uploads specs and pushes.
//
//   node scripts/e2e-api.mjs --base http://127.0.0.1:3361 --jira http://127.0.0.1:3399 [--out <dir>]
//
// Runs points 1–12 of §11.2. `--out` keeps the PDFs it prints (sprint reports,
// risk documents) in that folder, to look at. Exits with 1 when a check fails.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function option(name, fallback) {
  const at = process.argv.indexOf(`--${name}`);
  return at > -1 && process.argv[at + 1] ? process.argv[at + 1] : fallback;
}

const base = option('base', 'http://127.0.0.1:3361').replace(/\/$/, '');
const jira = option('jira', 'http://127.0.0.1:3399').replace(/\/$/, '');
const outDir = option('out', null);

// ─── Reporting ──────────────────────────────────────────────────────────────

let passed = 0;
let failed = 0;

function check(label, ok, detail) {
  if (ok) passed++;
  else failed++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail !== undefined ? ` (${typeof detail === 'string' ? detail : JSON.stringify(detail)})` : ''}`);
  return ok;
}

const info = (line) => console.log(`       ${line}`);

class Abort extends Error {}

/** A check later steps depend on: stop the run when it fails. */
function must(label, ok, detail) {
  if (!check(label, ok, detail)) throw new Abort(label);
}

// ─── HTTP ───────────────────────────────────────────────────────────────────

async function call(method, url, body) {
  const init = { method, headers: {} };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(`${base}/api${url}`, init);
  const type = res.headers.get('content-type') ?? '';
  const data = res.status === 204 ? null : type.includes('application/json') ? await res.json() : await res.text();
  return { status: res.status, data, headers: res.headers };
}

/** A call that must succeed: its JSON, or the run stops. */
async function ok(method, url, body) {
  const res = await call(method, url, body);
  if (res.status >= 400) throw new Abort(`${method} ${url} answered ${res.status}: ${JSON.stringify(res.data)}`);
  return res.data;
}

const get = (url) => ok('GET', url);
const post = (url, body) => ok('POST', url, body ?? {});
const put = (url, body) => ok('PUT', url, body);
const patch = (url, body) => ok('PATCH', url, body);

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits for a background job to end; returns it. */
async function finish(projectId, job) {
  const latest = await settle(projectId, job);
  if (latest.status === 'FAILED') throw new Abort(`Job ${job.kind} failed: ${latest.error}`);
  return latest;
}

/** Waits for a background job to end, failed or not; returns it. */
async function settle(projectId, job) {
  for (let i = 0; i < 600; i++) {
    const { job: latest } = await get(`/projects/${projectId}/jobs?kind=${job.kind}`);
    if (latest && latest.id === job.id && (latest.status === 'SUCCEEDED' || latest.status === 'FAILED')) return latest;
    await pause(100);
  }
  throw new Abort(`Job ${job.kind} did not finish in 60 s`);
}

async function upload(projectId, file) {
  const form = new FormData();
  form.append('file', new Blob([await readFile(path.join(root, 'samples', file))], { type: 'application/pdf' }), file);
  const detail = await ok('POST', `/projects/${projectId}/specs`, form);
  const { job } = await get(`/projects/${projectId}/jobs?kind=EXTRACT`);
  if (job) await finish(projectId, job);
  const read = await get(`/specs/${detail.spec.id}`);
  must(`${file} read (${read.requirements.length} requirements)`, read.spec.status === 'REVIEW' && read.requirements.length > 0, read.spec.error ?? undefined);
  return read;
}

// ─── Small helpers ──────────────────────────────────────────────────────────

const POINTS_SCALE = [1, 2, 3, 5, 8, 13];
const codeNumber = (code) => Number(code.split('-')[1]);
const tcCode = (n) => `TC-${String(n).padStart(3, '0')}`;
const addDays = (iso, days) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Every case of the test plan with its item. */
const allCases = (plan) => plan.epics.flatMap((e) => e.items.flatMap((item) => item.cases.map((c) => ({ ...c, item }))));
const allItems = (plan) => plan.epics.flatMap((e) => e.items);
/** Active, non-template, non-mitigation items with criteria: what drafting covers (test-plan spec §3.1). */
const draftable = (item) => item.status === 'ACTIVE' && !item.isTemplate && !item.riskCode && item.acceptanceCriteria.length > 0;

/** RFC 4180 CSV, BOM stripped. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const body = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' && body[i + 1] === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

async function csv(url) {
  const res = await fetch(`${base}/api${url}`);
  // Bytes, not res.text(): decoding drops the UTF-8 BOM Excel needs.
  const bytes = new Uint8Array(await res.arrayBuffer());
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
  return { status: res.status, type: res.headers.get('content-type') ?? '', disposition: res.headers.get('content-disposition') ?? '', bom, rows: parseCsv(text) };
}

/** A case written by hand. */
const manualCase = (itemId, title, criterionIndex) => ({
  itemId,
  title,
  kind: 'EDGE',
  level: 'API',
  mode: 'AUTOMATED',
  priority: 'MEDIUM',
  criterionIndex,
  requirementCodes: [],
  preconditions: 'A patient is signed in',
  steps: ['Send the request with a date in the past'],
  expected: 'The API answers 422 with the message "Pick a future date"',
  testData: '',
});

// ─── Setup: project → v1 → review → backlog → test cases → team → plan ──────

async function setup(ctx) {
  console.log('\nSetup');
  const project = await post('/projects', {
    name: `E2E Atlas Clinic ${new Date().toISOString().slice(0, 19)}`,
    clientName: 'Atlas Clinic',
    context: 'Online booking for a medical clinic: patients book, pay and get reminders; staff manage the schedule.',
    roles: ['backend', 'frontend', 'qa'],
    dayRate: 600,
    currency: 'EUR',
  });
  ctx.projectId = project.id;
  info(`project ${project.id}`);

  const v1 = await upload(project.id, 'atlas-clinic-spec-v1.pdf');
  ctx.v1 = v1;
  await post(`/specs/${v1.spec.id}/review`);

  const backlogJob = (await call('POST', `/projects/${project.id}/backlog/generate`, {})).data;
  must('backlog generation starts (202)', backlogJob?.kind === 'BACKLOG', backlogJob);
  await finish(project.id, backlogJob);
  const backlog = await get(`/projects/${project.id}/backlog`);
  must('backlog drafted', backlog.totals.items > 0, `${backlog.totals.items} items, ${backlog.totals.points} points`);

  const job = await post(`/projects/${project.id}/tests/generate`, { scope: 'missing' });
  await finish(project.id, job);

  // One backend person: the bus factor fixture of §11.2 point 4.
  ctx.team = [
    { role: 'backend', people: 1, velocity: 10, alsoDoes: [] },
    { role: 'frontend', people: 2, velocity: 10, alsoDoes: [] },
    { role: 'qa', people: 1, velocity: 10, alsoDoes: ['frontend'] },
  ];
  ctx.settings = { sprintWeeks: 2, startDate: '2027-01-04', focusFactor: 0.8, deadline: null, nonWorkingDays: [] };
  await put(`/projects/${project.id}/team`, { roles: ctx.team, ...ctx.settings });
  const plan = await get(`/projects/${project.id}/plan`);
  must('plan computed', plan.state === 'ok', plan.reason ?? plan.errors);
  info(`${plan.plan.sprints.length} sprints, ${plan.plan.startDate} → ${plan.plan.endDate}`);
}

/** A deadline one week after the plan's end: under a sprint of slack (set once the backlog edits of point 2 moved the end). */
async function setDeadline(ctx) {
  ctx.settings.deadline = null;
  await saveTeam(ctx);
  const free = await get(`/projects/${ctx.projectId}/plan`);
  ctx.settings.deadline = addDays(free.plan.endDate, 7);
  await saveTeam(ctx);
  const plan = await get(`/projects/${ctx.projectId}/plan`);
  must('plan with a deadline a week after its end', plan.state === 'ok' && plan.plan.deadline?.met === true, `${plan.plan.endDate} → ${ctx.settings.deadline}`);
}

const saveTeam = (ctx) => put(`/projects/${ctx.projectId}/team`, { roles: ctx.team, ...ctx.settings });
const testPlan = (ctx) => get(`/projects/${ctx.projectId}/tests`);
const riskMap = (ctx, lang = 'en') => get(`/projects/${ctx.projectId}/risks?lang=${lang}`);
const signal = (map, key) => map.signals.find((s) => s.key === key);

async function draftCases(ctx, body) {
  const job = await post(`/projects/${ctx.projectId}/tests/generate`, body);
  return finish(ctx.projectId, job);
}

// ─── 1. Test cases: drafting, codes, re-runs ────────────────────────────────

async function point1(ctx) {
  console.log('\n1. Test cases: drafting and codes');
  let plan = await testPlan(ctx);
  const items = allItems(plan).filter(draftable);
  const cases = allCases(plan);
  check('every active, non-template item with criteria has cases', items.every((i) => i.cases.length > 0), `${items.length} items, ${cases.length} cases`);
  const mains = items.filter((i) => i.acceptanceCriteria.some((_, n) => i.cases.filter((c) => c.kind === 'MAIN' && c.criterionIndex === n).length !== 1));
  check('every criterion has exactly one MAIN case', mains.length === 0, mains.map((i) => i.title).slice(0, 3).join(' · ') || undefined);
  const codes = cases.map((c) => c.code).sort();
  check('codes are TC-001… with no gap after the first run', codes.every((code, n) => code === tcCode(n + 1)), `${codes[0]} → ${codes.at(-1)}`);

  await draftCases(ctx, { scope: 'missing' });
  plan = await testPlan(ctx);
  check('a second "missing" run creates nothing', allCases(plan).length === cases.length, `${allCases(plan).length} cases`);

  // Review the first item's cases and write one by hand: an "all" run keeps both.
  const first = items[0];
  await post('/test-cases/review', { ids: first.cases.map((c) => c.id) });
  const manual = await post('/test-cases', manualCase(first.id, 'Refuses a booking in the past', 0));
  check('a case written by hand is MANUAL and takes the next code', manual.source === 'MANUAL' && manual.code === tcCode(cases.length + 1), manual.code);
  const kept = new Map([...first.cases, manual].map((c) => [c.id, c.code]));
  await draftCases(ctx, { scope: 'all' });
  plan = await testPlan(ctx);
  const after = new Map(allCases(plan).map((c) => [c.id, c]));
  check(
    'an "all" run keeps reviewed and manual cases with their codes',
    [...kept].every(([id, code]) => after.get(id)?.code === code),
    `${kept.size} kept`,
  );
  const redrafted = allCases(plan).filter((c) => !kept.has(c.id));
  check('it redrafts the other cases with new codes', redrafted.length > 0 && redrafted.every((c) => codeNumber(c.code) > cases.length + 1), `${redrafted.length} redrafted`);

  // Delete the highest case, write one by hand: the code is not reused.
  const highest = allCases(plan).reduce((a, b) => (codeNumber(b.code) > codeNumber(a.code) ? b : a));
  const removed = await call('DELETE', `/test-cases/${highest.id}`);
  check('deleting a case answers 204', removed.status === 204, removed.status);
  const next = await post('/test-cases', manualCase(first.id, 'Refuses a booking on a closed day', 1));
  check('the next manual case gets the next code, not the deleted one', next.code === tcCode(codeNumber(highest.code) + 1), `${highest.code} deleted → ${next.code}`);
  ctx.highestCase = codeNumber(next.code);
  ctx.firstItemId = first.id;
}

// ─── 2. Backlog edits: re-link, split (merge runs after point 5) ────────────

async function point2(ctx) {
  console.log('\n2. Backlog edits keep the test cases');
  let plan = await testPlan(ctx);
  const item = allItems(plan).find((i) => draftable(i) && i.id !== ctx.firstItemId && i.acceptanceCriteria.length >= 3);
  must('an item with 3 criteria or more', Boolean(item));
  const [, c1, c2] = item.acceptanceCriteria;
  const byIndex = (n) => item.cases.filter((c) => c.criterionIndex === n).map((c) => c.id);
  const was = { 0: byIndex(0), 1: byIndex(1), 2: byIndex(2) };
  // c1 first (same text), c2 reworded by one word, c0 replaced by an unrelated criterion.
  const criteria = [c1, `${c2} every time`, 'Shows the xylophone quota banner', ...item.acceptanceCriteria.slice(3)];
  await patch(`/items/${item.id}`, { acceptanceCriteria: criteria });
  plan = await testPlan(ctx);
  const now = new Map(allCases(plan).map((c) => [c.id, c]));
  check('same text: re-linked to its new index, not flagged', was[1].every((id) => now.get(id).criterionIndex === 0 && !now.get(id).needsReview));
  check(
    'reworded: re-linked and flagged "Criterion reworded"',
    was[2].every((id) => now.get(id).criterionIndex === 1 && now.get(id).needsReview && now.get(id).reviewNote === 'Criterion reworded'),
  );
  check(
    'removed: no criterion, flagged "Criterion removed"',
    was[0].every((id) => now.get(id).criterionIndex === null && now.get(id).needsReview && now.get(id).reviewNote?.startsWith('Criterion removed')),
  );
  check('nothing deleted', item.cases.every((c) => now.has(c.id)), `${item.cases.length} cases`);

  // Split: the cases stay on the original, the new part has none.
  const target = allItems(plan).find((i) => draftable(i) && i.cases.length > 0 && i.id !== item.id && i.id !== ctx.firstItemId);
  const caseIds = target.cases.map((c) => c.id);
  const backlog = await ok('POST', `/items/${target.id}/split`, {
    parts: [
      { title: target.title, points: 2 },
      { title: `${target.title} (part 2)`, points: 1 },
    ],
  });
  const part = backlog.epics.flatMap((e) => e.items).find((i) => i.title === `${target.title} (part 2)`);
  plan = await testPlan(ctx);
  const original = allItems(plan).find((i) => i.id === target.id);
  const newPart = allItems(plan).find((i) => i.id === part?.id);
  check('split: the cases stay on the original item', caseIds.every((id) => original.cases.some((c) => c.id === id)), `${caseIds.length} cases`);
  check('split: the new part shows "no test case"', newPart?.cases.length === 0 && newPart.uncoveredCriteria.length === newPart.acceptanceCriteria.length);
}

// ─── 3. Results and traceability in coverage, the coverage CSV ──────────────

async function point3(ctx) {
  console.log('\n3. Results, traceability and the coverage CSV');
  let plan = await testPlan(ctx);
  const draft = allCases(plan).find((c) => c.status === 'DRAFT');
  const refused = await call('POST', '/test-cases/results', { sprintIndex: 0, results: [{ id: draft.id, result: 'PASSED' }] });
  check('a draft case takes no result (422)', refused.status === 422, refused.status);

  const reviewed = allCases(plan).filter((c) => c.status === 'REVIEWED');
  must('reviewed cases to run', reviewed.length >= 2, reviewed.length);
  const [failing, ...rest] = reviewed;
  const saved = await post('/test-cases/results', {
    sprintIndex: 0,
    results: [{ id: failing.id, result: 'FAILED', note: 'Slot accepted', defectKey: 'scrum-88' }, ...rest.map((c) => ({ id: c.id, result: 'PASSED' }))],
  });
  check('results recorded', saved.count === reviewed.length, saved);
  plan = await testPlan(ctx);
  const failed = allCases(plan).find((c) => c.id === failing.id);
  check('a failure keeps its note and defect key', failed.result === 'FAILED' && failed.defectKey === 'SCRUM-88' && failed.resultSprint === 0, failed.defectKey);
  // Fixing the note or the defect later, from another sprint's view, doesn't move the run.
  await post('/test-cases/results', { sprintIndex: 1, details: true, results: [{ id: failing.id, result: 'FAILED', note: 'Slot accepted, no message', defectKey: 'SCRUM-89' }] });
  const fixed = allCases(await testPlan(ctx)).find((c) => c.id === failing.id);
  check(
    'a note or defect fix keeps the run’s sprint and time',
    fixed.defectKey === 'SCRUM-89' && fixed.resultNote === 'Slot accepted, no message' && fixed.resultSprint === 0 && fixed.resultAt === failed.resultAt,
    { resultSprint: fixed.resultSprint, resultAt: fixed.resultAt },
  );
  const stale = await call('POST', '/test-cases/results', { sprintIndex: 0, details: true, results: [{ id: rest[0].id, result: 'FAILED', note: 'x' }] });
  check('a details fix on a case whose result changed is refused (422)', stale.status === 422, stale.status);

  const coverage = await get(`/projects/${ctx.projectId}/coverage`);
  must('coverage has traceability', coverage.traceability !== null);
  const counts = coverage.traceability.counts;
  const active = allCases(plan).filter((c) => c.item.status === 'ACTIVE');
  const mine = {
    reviewedCases: active.filter((c) => c.status === 'REVIEWED').length,
    runCases: active.filter((c) => c.status === 'REVIEWED' && c.result !== 'NOT_RUN').length,
    passedCases: active.filter((c) => c.status === 'REVIEWED' && c.result === 'PASSED').length,
    itemsWithoutCase: allItems(plan).filter((i) => draftable(i) && !i.cases.some((c) => c.status === 'REVIEWED')).length,
  };
  check(
    'traceability counts match the cases',
    Object.entries(mine).every(([key, value]) => counts[key] === value),
    { coverage: { reviewedCases: counts.reviewedCases, runCases: counts.runCases, passedCases: counts.passedCases, itemsWithoutCase: counts.itemsWithoutCase }, cases: mine },
  );
  const rowCases = new Set(coverage.traceability.rows.flatMap((r) => r.caseIds));
  check('every case a requirement counts is a reviewed case', [...rowCases].every((id) => active.some((c) => c.id === id && c.status === 'REVIEWED')));
  check('written ≤ covered', counts.written <= counts.covered, `${counts.written} written of ${counts.covered} covered`);

  const file = await csv(`/projects/${ctx.projectId}/coverage/csv`);
  const old = ['Code', 'Type', 'Module', 'Requirement', 'Pages', 'Status', 'Covered by', 'Reason out of scope'];
  check('coverage CSV keeps its old columns first, test columns last', JSON.stringify(file.rows[0]) === JSON.stringify([...old, 'Test cases', 'Reviewed', 'Passed', 'Test design']), file.rows[0]);
}

// ─── 4. Risks: signals, drafting, states ─────────────────────────────────────

const FAKE_TITLES = [
  'Health and personal data hosting not compliant',
  'Payment provider integration delayed',
  'Messages sent through an outside provider',
  'Weakness in authentication',
  'Performance target missed',
];

async function point4(ctx) {
  console.log('\n4. Risks: computed signals and Claude’s drafts');
  await setDeadline(ctx);
  let map = await riskMap(ctx);
  const fresh = map.signals.filter((s) => s.state === 'NEW').map((s) => s.key);
  info(`signals: ${map.signals.map((s) => `${s.key}=${s.state}`).join(', ')}`);
  check('DEADLINE and BUS_FACTOR:backend are NEW', signal(map, 'DEADLINE')?.state === 'NEW' && signal(map, 'BUS_FACTOR:backend')?.state === 'NEW');
  check('the deadline signal is the slack under one sprint (P3 · I3)', signal(map, 'DEADLINE')?.finding?.probability === 3 && signal(map, 'DEADLINE')?.finding?.impact === 3);
  const french = await riskMap(ctx, 'fr');
  check('?lang=fr writes the signals in French', signal(french, 'BUS_FACTOR:backend')?.finding?.title !== signal(map, 'BUS_FACTOR:backend')?.finding?.title);

  // Ignore one signal: not NEW, and "Add all" skips it.
  const ignored = fresh.find((k) => k !== 'DEADLINE' && !k.startsWith('BUS_FACTOR'));
  if (ignored) {
    await put(`/projects/${ctx.projectId}/risks/dismissed`, { signalKey: ignored, dismissed: true });
    map = await riskMap(ctx);
    check(`a dismissed signal (${ignored}) is not NEW`, signal(map, ignored)?.state === 'DISMISSED');
  } else info('only DEADLINE and BUS_FACTOR fire: no third signal to dismiss');
  const added = await post(`/projects/${ctx.projectId}/risks`, { signalKeys: 'all-new', language: 'en' });
  check('"Add all" adds every NEW signal but the dismissed one', added.count === fresh.length - (ignored ? 1 : 0), added);
  map = await riskMap(ctx);
  check('they are TRACKED now', ['DEADLINE', 'BUS_FACTOR:backend'].every((k) => signal(map, k)?.state === 'TRACKED'));
  if (ignored) check('the dismissed signal has no risk', !map.risks.some((r) => r.signalKey === ignored));
  check('signals come in as drafts', map.risks.every((r) => r.source === 'COMPUTED' && r.status === 'DRAFT'));
  const again = await post(`/projects/${ctx.projectId}/risks`, { signalKeys: 'all-new' });
  check('"Add all" again adds nothing', again.count === 0, again);

  const job = await post(`/projects/${ctx.projectId}/risks/generate`, { language: 'en' });
  await finish(ctx.projectId, job);
  map = await riskMap(ctx);
  const ai = map.risks.filter((r) => r.source === 'AI');
  check(
    'exactly the health data, payment, messaging, authentication and performance rules fired',
    JSON.stringify(ai.map((r) => r.title).sort()) === JSON.stringify([...FAKE_TITLES].sort()),
    ai.map((r) => r.title),
  );
  check('drafted risks cite requirement codes', ai.every((r) => r.relatedCodes.length > 0));
  check('no computed risk added twice', new Set(map.risks.filter((r) => r.signalKey).map((r) => r.signalKey)).size === map.risks.filter((r) => r.signalKey).length);

  await post('/risks/review', { ids: map.risks.map((r) => r.id) });
  map = await riskMap(ctx);
  check('reviewed risks are OPEN with a review date', map.risks.every((r) => r.status === 'OPEN' && r.reviewedAt));

  // Two backend people: the single point of failure is gone.
  ctx.team[0].people = 2;
  await saveTeam(ctx);
  map = await riskMap(ctx);
  const bus = signal(map, 'BUS_FACTOR:backend');
  check('a second backend person flips BUS_FACTOR to GONE', bus?.state === 'GONE', bus?.state);
  await patch(`/risks/${bus.risk.id}`, { status: 'CLOSED' });
  ctx.team[0].people = 1;
  await saveTeam(ctx);
  map = await riskMap(ctx);
  check('closed, then the team restored: RETURNED', signal(map, 'BUS_FACTOR:backend')?.state === 'RETURNED', signal(map, 'BUS_FACTOR:backend')?.state);
  await patch(`/risks/${bus.risk.id}`, { status: 'OPEN' });

  const before = new Map(map.risks.map((r) => [r.id, r.code]));
  const rerun = await finish(ctx.projectId, await post(`/projects/${ctx.projectId}/risks/generate`, { language: 'en' }));
  map = await riskMap(ctx);
  check('a re-run keeps reviewed risks', [...before].every(([id, code]) => map.risks.some((r) => r.id === id && r.code === code)), `${before.size} risks`);
  check('it adds no draft repeating them', map.risks.length === before.size, `${map.risks.length} risks`);
  check('it ends with "Claude found no additional risk"', rerun.step === 'Claude found no additional risk', rerun.step);

  const late = await call('PATCH', `/risks/${map.risks[0].id}`, { probability: 4 });
  check('editing P by hand sets userScored', late.status === 200 && late.data.userScored === true, late.data.userScored);
}

// ─── 5. Mitigation actions to the backlog ────────────────────────────────────

async function point5(ctx) {
  console.log('\n5. Mitigation actions become backlog items');
  let map = await riskMap(ctx);
  const deadline = map.risks.find((r) => r.signalKey === 'DEADLINE');
  const buffer = deadline?.actions.find((a) => a.kind === 'BUFFER');
  const spikeRisk = map.risks.find((r) => r.actions.some((a) => a.kind === 'SPIKE'));
  must('a BUFFER action (DEADLINE) and a SPIKE action', Boolean(buffer && spikeRisk));
  const spike = spikeRisk.actions.find((a) => a.kind === 'SPIKE');

  const decision = map.risks.flatMap((r) => r.actions).find((a) => a.kind === 'DECISION' || a.kind === 'CONTRACT');
  if (decision) {
    const refused = await call('POST', `/risk-actions/${decision.id}/to-backlog`, { epicId: null, role: 'backend', points: 2, title: 'Decide' });
    check('a decision or contract action is refused (422)', refused.status === 422, refused.status);
  }

  const spikeItem = await post(`/risk-actions/${spike.id}/to-backlog`, { epicId: null, role: 'backend', points: 3, title: `Spike: ${spike.text}` });
  // The buffer: the largest point value within the role's nominal sprint capacity (test-plan spec §3.8).
  const role = ctx.team[0];
  const capacity = Math.floor(role.people * role.velocity * ctx.settings.focusFactor);
  const points = POINTS_SCALE.filter((p) => p <= capacity).at(-1);
  const bufferItem = await post(`/risk-actions/${buffer.id}/to-backlog`, { epicId: null, role: role.role, points, title: `Buffer: ${deadline.title}` });
  const twice = await call('POST', `/risk-actions/${buffer.id}/to-backlog`, { epicId: null, role: role.role, points, title: 'Again' });
  check('an action already in the backlog is refused (409)', twice.status === 409, twice.status);
  // A double click: two requests at once make one item, the other is refused and leaves nothing behind.
  const task = await post(`/risks/${spikeRisk.id}/actions`, { text: 'Write the sandbox contract tests', kind: 'TASK', dueDate: null });
  const title = 'Task: write the sandbox contract tests';
  const both = await Promise.all([1, 2].map(() => call('POST', `/risk-actions/${task.id}/to-backlog`, { epicId: null, role: 'backend', points: 2, title })));
  const made = (await get(`/projects/${ctx.projectId}/backlog`)).epics.flatMap((e) => e.items).filter((i) => i.title === title);
  check('two "Add to backlog" at once make one item', made.length === 1 && both.map((r) => r.status).sort().join() === '200,409', { items: made.length, statuses: both.map((r) => r.status) });
  for (const i of made) await ok('DELETE', `/items/${i.id}`);
  await ok('DELETE', `/risk-actions/${task.id}`);

  const backlog = await get(`/projects/${ctx.projectId}/backlog`);
  const mitigation = backlog.epics.find((e) => e.title === 'Risk mitigation');
  check('the spike lands in "Risk mitigation", the last epic', mitigation?.items.some((i) => i.id === spikeItem.itemId) && backlog.epics.at(-1)?.id === mitigation.id);
  const item = backlog.epics.flatMap((e) => e.items).find((i) => i.id === bufferItem.itemId);
  check(`the buffer has ${points} points, within ${role.role}'s capacity of ${capacity}`, item.points <= capacity && item.priority === 'MUST', item.points);
  const plan = await get(`/projects/${ctx.projectId}/plan`);
  const last = plan.plan.sprints.length - 1;
  check('the buffer is pinned to the last sprint', item.pinnedSprint === plan.plan.placement[item.id], `pinned to index ${item.pinnedSprint}, placed at ${plan.plan.placement[item.id]}`);
  check('and lands in the last sprint of the new plan', plan.plan.placement[item.id] === last, `sprint ${plan.plan.placement[item.id] + 1} of ${last + 1}`);

  const coverage = await get(`/projects/${ctx.projectId}/coverage`);
  check('coverage flags both with their risk code', coverage.items[spikeItem.itemId]?.riskCode === spikeRisk.code && coverage.items[bufferItem.itemId]?.riskCode === deadline.code, [coverage.items[spikeItem.itemId]?.riskCode, coverage.items[bufferItem.itemId]?.riskCode]);
  const tests = await testPlan(ctx);
  check('mitigation items stay out of the test plan’s "missing" scope', allItems(tests).filter((i) => i.riskCode).every((i) => i.cases.length === 0));
  map = await riskMap(ctx);
  // Risk-based testing (test-plan spec §3.1): each item carries the highest level of the open risks tied to it,
  // which a case written by hand takes its default priority from.
  const RANK = { LOW: 0, MODERATE: 1, HIGH: 2, CRITICAL: 3 };
  const tiedLevel = (itemId) =>
    map.risks
      .filter((r) => (r.status === 'OPEN' || r.status === 'MITIGATING') && (r.relatedItemIds.includes(itemId) || r.actions.some((a) => a.item?.id === itemId)))
      .map((r) => r.level)
      .sort((a, b) => RANK[b] - RANK[a])[0] ?? null;
  const levels = allItems(tests).map((i) => [i.riskLevel, tiedLevel(i.id)]);
  check('test plan items carry the level of their open tied risks', levels.every(([a, b]) => a === b), levels.filter(([a, b]) => a !== b));
  info(`${levels.filter(([a]) => a !== null).length} items tied to an open risk`);
  const linked = map.risks.flatMap((r) => r.actions).filter((a) => a.item);
  check('the actions show their items', linked.length === 2, linked.map((a) => a.item.title));
  ctx.spike = { itemId: spikeItem.itemId, riskCode: spikeRisk.code, actionId: spike.id };
  ctx.buffer = { itemId: bufferItem.itemId, riskCode: deadline.code };
}

/** 2 (continued): merge, once mitigation items exist. */
async function point2Merge(ctx) {
  console.log('\n2. (continued) Merge');
  // A reviewed case on the spike item, which the merge takes away.
  const mine = await post('/test-cases', { ...manualCase(ctx.spike.itemId, 'The sandbox answers a test payment', null), kind: 'PERMISSION' });
  await post('/test-cases/review', { ids: [mine.id] });
  let plan = await testPlan(ctx);
  const kept = allItems(plan).find((i) => draftable(i) && i.status === 'ACTIVE' && !i.riskCode && i.id !== ctx.firstItemId && i.acceptanceCriteria.length <= 4);
  const backlog = await get(`/projects/${ctx.projectId}/backlog`);
  const keptPoints = backlog.epics.flatMap((e) => e.items).find((i) => i.id === kept.id).points;
  if (keptPoints + 3 > 13) await patch(`/items/${kept.id}`, { points: 5 });
  await post('/items/merge', { ids: [kept.id, ctx.spike.itemId] });
  plan = await testPlan(ctx);
  const moved = allCases(plan).find((c) => c.id === mine.id);
  check('a reviewed case of the merged-away item survives on the kept item, with its code', moved?.itemId === kept.id && moved.code === mine.code && moved.status === 'REVIEWED', moved?.code);
  const map = await riskMap(ctx);
  const action = map.risks.flatMap((r) => r.actions).find((a) => a.id === ctx.spike.actionId);
  check('its RiskAction moves to the kept item', action?.item?.id === kept.id, action?.item?.id);
  const refused = await call('POST', '/items/merge', { ids: [kept.id, ctx.buffer.itemId] });
  check('merging two mitigation items is refused (422)', refused.status === 422, refused.data?.message ?? refused.status);
}

// ─── 6. CSV downloads ───────────────────────────────────────────────────────

const RAW = {
  tests: new Set(['MAIN', 'EDGE', 'ERROR', 'PERMISSION', 'NON_FUNCTIONAL', 'UNIT', 'AUTOMATED', 'MANUAL', 'HIGH', 'MEDIUM', 'LOW', 'DRAFT', 'REVIEWED', 'NOT_RUN', 'PASSED', 'FAILED', 'BLOCKED']),
  risks: new Set(['SCOPE', 'SCHEDULE', 'TEAM', 'TECHNICAL', 'INTEGRATION', 'SECURITY', 'REGULATORY', 'PERFORMANCE', 'CLIENT', 'QUALITY', 'OPERATIONS', 'COMPUTED', 'AI', 'DRAFT', 'OPEN', 'MITIGATING', 'OCCURRED', 'CLOSED', 'AVOID', 'REDUCE', 'TRANSFER', 'ACCEPT', 'LOW', 'MODERATE', 'HIGH', 'CRITICAL', 'project-lead']),
};

async function point6(ctx) {
  console.log('\n6. CSV downloads');
  const id = ctx.projectId;
  for (const [url, name, header, raw] of [
    [`/projects/${id}/tests/csv?lang=fr`, 'cahier-de-recette.csv', "Critère d'acceptation", RAW.tests],
    [`/projects/${id}/tests/csv?lang=en&drafts=1`, 'test-cases.csv', 'Acceptance criterion', RAW.tests],
    [`/projects/${id}/risks/csv?lang=fr`, 'registre-des-risques.csv', 'Code', RAW.risks],
    [`/projects/${id}/risks/csv?lang=en&drafts=1`, 'risk-register.csv', 'Code', RAW.risks],
  ]) {
    const file = await csv(url);
    const cells = file.rows.slice(1).flat();
    check(
      `${name}: ${file.rows.length - 1} rows`,
      file.status === 200 && file.type.startsWith('text/csv') && file.disposition.includes(name) && file.bom && file.rows[0].includes(header) && file.rows.length > 1,
      file.status === 200 ? undefined : file.status,
    );
    const rawCells = cells.filter((cell) => raw.has(cell));
    check(`${name}: values through the labels, no raw enum`, rawCells.length === 0, rawCells.slice(0, 5).join(' · ') || undefined);
  }
  const tests = await csv(`/projects/${id}/tests/csv?lang=fr`);
  const status = tests.rows[0].indexOf('Statut');
  check('the French CSV lists reviewed cases only, in French', tests.rows.slice(1).every((r) => r[status] === 'Relu'), [...new Set(tests.rows.slice(1).map((r) => r[status]))].join(', '));
}

// ─── Files: PDFs and HTML previews ──────────────────────────────────────────

/** Pages of a PDF printed by Chrome: one `/Type /Page` object each. */
const pdfPages = (bytes) => (Buffer.from(bytes).toString('latin1').match(/\/Type\s*\/Page(?![A-Za-z])/g) ?? []).length;
/** Pages of a report or risk document's HTML: one `<section class="page …">` each. */
const htmlPages = (html) => (html.match(/<section class="page[\s"]/g) ?? []).length;
/** One page of the HTML, by its extra class (`tests-page`, `risks-page`); '' when absent. */
const pageOf = (html, cls) => html.split('<section class="page ').find((s) => s.startsWith(`${cls}"`) || s.startsWith(`${cls} `)) ?? '';
/** As the report escapes text (src/lib/report/frame.ts). */
const esc = (value) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const countOf = (html, pattern) => (html.match(pattern) ?? []).length;

/** A PDF route: its bytes and page count, or the error it answered. */
async function pdf(method, url, body) {
  const init = { method, headers: {} };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(`${base}/api${url}`, init);
  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('application/pdf')) return { status: res.status, data: type.includes('application/json') ? await res.json() : await res.text(), bytes: null, pages: 0, name: null };
  const bytes = new Uint8Array(await res.arrayBuffer());
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? null;
  return { status: res.status, data: null, bytes, pages: pdfPages(bytes), name };
}

/** A PDF that must print: the run stops otherwise. Kept in `--out` when given. */
async function printed(method, url, body, keepAs) {
  const file = await pdf(method, url, body);
  if (!file.bytes) throw new Abort(`${method} ${url} answered ${file.status}: ${JSON.stringify(file.data)}`);
  if (outDir) {
    await mkdir(outDir, { recursive: true });
    await writeFile(path.join(outDir, keepAs), file.bytes);
  }
  return file;
}

async function previewOf(url) {
  const res = await fetch(`${base}/api${url}`);
  if (!res.ok) throw new Abort(`GET ${url} answered ${res.status}`);
  return res.text();
}

const snapshotOf = (map, key) => map.snapshots.find((s) => s.key === key);

// ─── 7. Jira: push, dry run, the "Test cases" section ───────────────────────

/** The text of every heading of an ADF document. */
function headings(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (node.type === 'heading') out.push((node.content ?? []).map((n) => n.text ?? '').join(''));
  for (const child of node.content ?? []) headings(child, out);
  return out;
}

async function point7(ctx) {
  console.log('\n7. Jira: push, dry run, the "Test cases" section');
  const id = ctx.projectId;
  const mock = (url, init) => fetch(`${ctx.jira}/__mock${url}`, init).catch(() => null);
  const reset = await mock('/reset', { method: 'POST' });
  must(`the mock Jira answers on ${ctx.jira}`, reset?.status === 204, reset?.status);
  await put(`/projects/${id}/jira`, { siteUrl: ctx.jira, email: 'e2e@example.com', apiToken: 'e2e-token' });
  const target = (await put(`/projects/${id}/jira/target`, { projectKey: 'S2S', boardId: 1 })).connection;
  must('connected to the mock Jira (project S2S, Scrum board 1)', target?.project?.key === 'S2S' && target.board?.id === 1);
  check('test cases go to Jira by default', target.pushTestCases === true);

  let plan = await testPlan(ctx);
  const without = allItems(plan).filter((i) => draftable(i) && !i.cases.some((c) => c.status === 'REVIEWED')).length;
  const preview = await get(`/projects/${id}/jira/preview`);
  check('the preview counts the items with no reviewed test case', preview.withoutTests === without, `${preview.withoutTests}, expected ${without}`);

  await finish(id, await post(`/projects/${id}/jira/push`, { dryRun: false, confirmUncovered: true }));
  let conn = (await get(`/projects/${id}/jira`)).connection;
  const failures = conn.lastPush.results.filter((r) => r.status === 'FAILED');
  check(
    'a real push to the mock Jira',
    !conn.lastPush.dryRun && failures.length === 0 && conn.mapped.items > 0,
    failures.length ? failures.slice(0, 3).map((r) => `${r.title}: ${r.error}`).join(' · ') : `${conn.mapped.epics} epics, ${conn.mapped.items} items, ${conn.mapped.sprints} sprints`,
  );

  await finish(id, await post(`/projects/${id}/jira/push`, { dryRun: true }));
  conn = (await get(`/projects/${id}/jira`)).connection;
  const changes = conn.lastPush.results.filter((r) => r.action === 'CREATE' || r.action === 'UPDATE');
  const unchanged = conn.lastPush.results.filter((r) => r.action === 'UNCHANGED').length;
  check(
    'then a dry run: everything UNCHANGED',
    conn.lastPush.dryRun && changes.length === 0 && unchanged > 0,
    changes.length ? changes.slice(0, 3).map((r) => `${r.action} ${r.title}`).join(' · ') : `${unchanged} unchanged`,
  );
  const badChecks = conn.lastPush.checks.filter((c) => !c.ok);
  check('the dry run’s checks pass', badChecks.length === 0, badChecks.map((c) => `${c.label}: ${c.detail}`).join(' · ') || undefined);

  const { issues } = await (await mock('/issues')).json();
  const stored = new Map(issues.map((i) => [i.key, i]));
  plan = await testPlan(ctx);
  const pushed = allItems(plan).filter((i) => i.jiraKey && stored.has(i.jiraKey));
  const tested = pushed.filter((i) => i.status === 'ACTIVE' && i.cases.some((c) => c.status === 'REVIEWED'));
  const sectioned = pushed.filter((i) => headings(stored.get(i.jiraKey).description).includes('Test cases'));
  const ids = (list) => JSON.stringify(list.map((i) => i.id).sort());
  check('the items with reviewed cases carry the "Test cases" section, and only they', tested.length > 0 && ids(sectioned) === ids(tested), `${sectioned.length} sections, ${tested.length} items with reviewed cases`);
  const longest = Math.max(...issues.map((i) => i.descriptionLength));
  check('every stored description is ≤ 32,767 characters', longest <= 32_767, `longest ${longest}`);
  // The buffer has no criteria, so the test plan doesn't list it: found in Jira by its title.
  const backlog = await get(`/projects/${id}/backlog`);
  const bufferTitle = backlog.epics.flatMap((e) => e.items).find((i) => i.id === ctx.buffer.itemId)?.title;
  const bufferIssue = issues.find((i) => i.summary === bufferTitle);
  check(`the buffer item is labelled risk-${ctx.buffer.riskCode}`, Boolean(bufferIssue?.labels.includes(`risk-${ctx.buffer.riskCode}`)), `${bufferIssue?.key ?? 'not pushed'}: ${bufferIssue?.labels.join(', ')}`);

  await patch(`/projects/${id}/jira/options`, { pushTestCases: false });
  const off = await get(`/projects/${id}/jira/preview`);
  check('switch off: the preview counts the items with reviewed cases as updates', off.counts.items.UPDATE === tested.length, `${off.counts.items.UPDATE} updates, ${tested.length} expected`);
  await finish(id, await post(`/projects/${id}/jira/push`, { dryRun: true }));
  conn = (await get(`/projects/${id}/jira`)).connection;
  const updates = conn.lastPush.results.filter((r) => r.localType === 'ITEM' && r.action === 'UPDATE');
  check('and the next dry run lists exactly them as updates', JSON.stringify(updates.map((r) => r.localId).sort()) === ids(tested), `${updates.length} updates`);
  await patch(`/projects/${id}/jira/options`, { pushTestCases: true });
  const on = await get(`/projects/${id}/jira/preview`);
  check('switched back on: nothing to update', on.counts.items.UPDATE === 0 && on.counts.items.CREATE === 0, on.counts.items);
}

// ─── 8. Sprint reports: tests page, risk page, SPRINT snapshots ─────────────

/** The Definition of Done at its maximum: 15 entries, long enough to be clamped to one line. */
const LONG_DOD = Array.from({ length: 15 }, (_, n) => ({
  text: `Entry ${n + 1}: reviewed by a second developer, covered by automated tests, documented in the changelog and demoed`.slice(0, 120),
}));

/** A client-owned risk with a decision expected from the client (the report's "Your decisions" list). */
const clientRisk = (n, topic) => ({
  category: 'CLIENT',
  title: `The clinic's sign-off on ${topic} arrives after the sprint review and holds back its acceptance`,
  cause: 'Sign-off needs the medical director, who is in theatre most mornings.',
  consequence: 'Stories wait for acceptance and the recette slips by a sprint.',
  probability: 3,
  impact: 3,
  residualProbability: 2,
  residualImpact: 2,
  strategy: 'REDUCE',
  contingency: 'Accept on the product owner’s word and confirm in writing within the week.',
  owner: 'client',
  ownerName: `Nadia E. ${n}`,
  indicator: 'No answer two days before the sprint review.',
  clientVisible: true,
  relatedCodes: [],
  relatedItemIds: [],
});

async function addClientRisks(ctx, topics, due) {
  const added = [];
  for (const [n, topic] of topics.entries()) {
    const risk = await post(`/projects/${ctx.projectId}/risks`, clientRisk(n + 1, topic));
    await post(`/risks/${risk.id}/actions`, { text: `Decide who signs off ${topic} when the medical director is away`, kind: 'DECISION', dueDate: addDays(due, n), done: false });
    added.push(risk);
  }
  await post('/risks/review', { ids: added.map((r) => r.id) });
  return added;
}

/** "Auto": an open, reviewed, client-visible High or Critical risk (test-plan spec §3.8). */
const riskPageAuto = (map) => map.risks.some((r) => r.clientVisible && (r.status === 'OPEN' || r.status === 'MITIGATING') && (r.level === 'HIGH' || r.level === 'CRITICAL'));

async function point8(ctx) {
  console.log('\n8. Sprint reports: tests page, risk page, SPRINT snapshots');
  const id = ctx.projectId;
  const { plan } = await get(`/projects/${id}/plan`);
  const [s0, s1] = plan.sprints;
  must('the plan has two sprints or more', Boolean(s0 && s1));
  ctx.sprintEnds = plan.sprints.map((s) => s.end);

  // Sprint 1 in Jira: every item done but the last one, which is carried over.
  let tests = await testPlan(ctx);
  const items0 = allItems(tests).filter((i) => s0.itemIds.includes(i.id) && i.jiraKey);
  must('sprint 1 has two pushed items or more', items0.length >= 2, items0.length);
  const delivered = items0.slice(0, -1);
  for (const item of delivered) {
    const res = await fetch(`${ctx.jira}/__mock/issues/${item.jiraKey}/status`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ category: 'done' }) });
    must(`${item.jiraKey} marked done in the mock Jira`, res.status === 204, res.status);
  }

  // Results for sprint 1, with every block of the tests page at its maximum: 8 failed rows and "+N".
  for (let n = 0; n < 12; n++) {
    await post('/test-cases', manualCase(delivered[n % delivered.length].id, `Checks the sprint 1 delivery, scenario ${n + 1}, on a slow connection with a long patient name`, null));
  }
  tests = await testPlan(ctx);
  // The delivered items' cases first, so the failures land on the tests page.
  const doneFirst = (c) => (delivered.some((i) => i.id === c.itemId) ? 0 : 1);
  const cases = allCases(tests)
    .filter((c) => s0.itemIds.includes(c.itemId))
    .sort((a, b) => doneFirst(a) - doneFirst(b) || codeNumber(a.code) - codeNumber(b.code));
  await post('/test-cases/review', { ids: cases.map((c) => c.id) });
  const results = cases.map((c, n) =>
    n < 10 ? { id: c.id, result: n % 3 === 2 ? 'BLOCKED' : 'FAILED', note: 'Seen at the sprint demo', defectKey: `QA-${100 + n}` } : n === cases.length - 1 ? { id: c.id, result: 'NOT_RUN' } : { id: c.id, result: 'PASSED' },
  );
  await post('/test-cases/results', { sprintIndex: 0, results });
  await put(`/projects/${id}/dod`, { criteria: LONG_DOD });
  tests = await testPlan(ctx);
  const deliveredIds = new Set(delivered.map((i) => i.id));
  const ran = allCases(tests).filter((c) => deliveredIds.has(c.itemId) && c.status === 'REVIEWED');
  const expected = {
    total: ran.length,
    passed: ran.filter((c) => c.result === 'PASSED').length,
    failed: ran.filter((c) => c.result === 'FAILED' || c.result === 'BLOCKED').sort((a, b) => codeNumber(a.code) - codeNumber(b.code)),
  };
  info(`sprint 1: ${delivered.length} of ${items0.length} items done, ${expected.total} reviewed cases, ${expected.passed} passed, ${expected.failed.length} failed or blocked`);

  // More risks than an annex page holds, three of them with a client decision.
  await addClientRisks(ctx, ['the booking rules', 'the reminder wording', 'the payment receipts'], s0.end);
  const settings = await get(`/projects/${id}/reports/0`);
  const reportBody = (r, language) => ({
    language,
    demoUrl: r.demoUrl,
    stagingUrl: r.stagingUrl,
    accounts: r.accounts,
    links: r.links,
    notes: r.notes,
    knownIssues: r.knownIssues,
    done: {},
    summary: r.summary,
    includeRisks: null,
  });
  await put(`/projects/${id}/reports/0`, reportBody(settings, 'en'));
  let map = await riskMap(ctx);
  const auto = riskPageAuto(map);
  let html = await previewOf(`/projects/${id}/reports/0/preview`);
  check(`risk page on "Auto": ${auto ? 'shown (an open High or Critical risk)' : 'hidden'}`, Boolean(pageOf(html, 'risks-page')) === auto);
  if (auto) check('no snapshot yet: "First review"', pageOf(html, 'risks-page').includes(esc('First review: no trend to show yet.')));

  // The kickoff baseline, before the first sprint report.
  const kickoffHtml = await previewOf(`/projects/${id}/risks/preview?lang=fr&mode=kickoff`);
  const kickoff = await printed('POST', `/projects/${id}/risks/pdf`, { lang: 'fr', mode: 'kickoff' }, 'risk-map-kickoff-fr.pdf');
  check('the kickoff document prints, as many pages as its preview', kickoff.pages > 0 && kickoff.pages === htmlPages(kickoffHtml), `${kickoff.pages} pages, preview ${htmlPages(kickoffHtml)}`);
  check('its register annex runs over two pages (7 rows each)', countOf(kickoffHtml, /ANNEXE/g) >= 2, `${countOf(kickoffHtml, /ANNEXE/g)} annex pages`);
  map = await riskMap(ctx);
  const baseline = snapshotOf(map, 'KICKOFF');
  check('a KICKOFF snapshot with its document', baseline?.document?.mode === 'kickoff' && map.documents.some((d) => d.id === baseline.id), baseline?.label);

  // What moves before sprint 1's report: new risks, one occurred, one up.
  const late = await addClientRisks(ctx, ['the staff rota import', 'the accessibility audit', 'the data processing agreement'], s0.end);
  await patch(`/risks/${late[0].id}`, { status: 'OCCURRED' });
  const raised = map.risks.find((r) => r.status === 'OPEN' && r.source === 'AI' && r.impact < 4);
  if (raised) await patch(`/risks/${raised.id}`, { impact: raised.impact + 1 });
  map = await riskMap(ctx);

  html = await previewOf(`/projects/${id}/reports/0/preview`);
  const testsPage = pageOf(html, 'tests-page');
  check('the summary shows "Tests passed" as a third mini-stat', html.includes('mini-stats mini-stats-3') && html.includes(`${expected.passed}/${expected.total}</div><div class="muted small">Tests passed`), `${expected.passed}/${expected.total}`);
  check('delivered cards carry their "Tests" badge', countOf(html, /class="chip chip-tests /g) >= delivered.filter((i) => i.cases.length).length);
  check('the tests page shows the figures', testsPage.includes(`Tests passed ${expected.passed}/${expected.total}`));
  check('4 exit criteria', countOf(testsPage.split('<ul class="exit">')[1]?.split('</ul>')[0] ?? '', /<li/g) === 4);
  const shown = expected.failed.slice(0, 8);
  const more = expected.failed.length - shown.length;
  check(
    `the failed or blocked cases: ${shown.length} rows${more > 0 ? ` and "and ${more} more"` : ''}, with their defect keys`,
    shown.every((c) => testsPage.includes(`>${c.code}</span>`) && testsPage.includes(c.defectKey)) && (more > 0 ? testsPage.includes(`and ${more} more`) : !testsPage.includes(' more</li>')),
  );
  check('the Definition of Done: 15 entries', countOf(testsPage.split('<ul class="dod-list">')[1]?.split('</ul>')[0] ?? '', /<li/g) === 15);
  if (auto) {
    const risksPage = pageOf(html, 'risks-page');
    check(`the risk page compares against "${baseline.label}"`, risksPage.includes(esc(`Since: ${baseline.label}`)));
    check('and lists the occurred risk', risksPage.includes(`>${late[0].code}</span>`));
  }

  const report1 = await printed('POST', `/projects/${id}/reports/0/pdf`, undefined, 'report-sprint-1-en.pdf');
  check('sprint 1’s PDF has as many pages as its preview', report1.pages === htmlPages(html), `${report1.pages} pages, preview ${htmlPages(html)}`);
  map = await riskMap(ctx);
  const sprint1 = snapshotOf(map, 'SPRINT:0');
  check('a SPRINT:0 snapshot, dated the sprint’s end', sprint1?.date === s0.end && sprint1.document === null, sprint1?.date);
  const again = await pdf('GET', `/projects/${id}/reports/0/pdf`);
  check('the last report prints again from its snapshot', again.pages === report1.pages, again.pages);

  // Sprint 2 (in French), then sprint 1 again: history isn't rewritten.
  const html2 = await previewOf(`/projects/${id}/reports/1/preview`);
  if (pageOf(html2, 'risks-page')) check('sprint 2’s risk page compares against sprint 1', pageOf(html2, 'risks-page').includes(esc(`Depuis : ${sprint1.label}`)));
  const report2 = await printed('POST', `/projects/${id}/reports/1/pdf`, undefined, 'report-sprint-2-fr.pdf');
  check('sprint 2’s PDF has as many pages as its preview', report2.pages === htmlPages(html2), `${report2.pages} pages, preview ${htmlPages(html2)}`);
  map = await riskMap(ctx);
  const sprint2 = snapshotOf(map, 'SPRINT:1');
  check('a SPRINT:1 snapshot', sprint2?.date === s1.end, sprint2?.date);
  const moved = map.risks.find((r) => r.status === 'OPEN' && r.probability < 4);
  await patch(`/risks/${moved.id}`, { probability: moved.probability + 1 });
  await printed('POST', `/projects/${id}/reports/0/pdf`, undefined, 'report-sprint-1-en-again.pdf');
  map = await riskMap(ctx);
  const sprint1Again = snapshotOf(map, 'SPRINT:0');
  check('regenerating sprint 1’s report keeps SPRINT:0 (a later snapshot exists)', sprint1Again?.takenAt === sprint1.takenAt && JSON.stringify(sprint1Again.levelCounts) === JSON.stringify(sprint1.levelCounts), sprint1Again?.takenAt);
  const sprint2Again = snapshotOf(map, 'SPRINT:1');
  check('sprint 2’s trend is the same as before', JSON.stringify(sprint2Again?.moves) === JSON.stringify(sprint2.moves) && sprint2Again.takenAt === sprint2.takenAt, sprint2Again?.moves);
}

// ─── 9. COPIL documents ─────────────────────────────────────────────────────

async function point9(ctx) {
  console.log('\n9. COPIL documents');
  const id = ctx.projectId;
  const lastSprint = ctx.sprintEnds[1];
  const early = await pdf('POST', `/projects/${id}/risks/pdf`, { lang: 'en', mode: 'copil', date: addDays(lastSprint, -1) });
  check('a COPIL dated before a later snapshot is refused (409)', early.status === 409, early.data?.message ?? early.status);

  const date1 = addDays(lastSprint, 3);
  const preview1 = await previewOf(`/projects/${id}/risks/preview?lang=en&mode=copil&date=${date1}`);
  const copil1 = await printed('POST', `/projects/${id}/risks/pdf`, { lang: 'en', mode: 'copil', date: date1 }, `risk-map-copil-${date1}-en.pdf`);
  check('the first COPIL document prints, as many pages as its preview', copil1.pages > 0 && copil1.pages === htmlPages(preview1), `${copil1.pages} pages, preview ${htmlPages(preview1)}`);
  let map = await riskMap(ctx);
  const first = snapshotOf(map, `COPIL:${date1}`);
  check('a COPIL snapshot with its document', first?.kind === 'COPIL' && first.document?.mode === 'copil' && map.documents.some((d) => d.id === first.id), first?.label);
  const baseline = snapshotOf(map, 'KICKOFF');
  check('the first COPIL compares against the kickoff baseline', preview1.includes(esc(`Since: ${baseline.label}`)));

  // Something to report at the second COPIL: a risk closed, a decision taken.
  const open = map.risks.filter((r) => r.status === 'OPEN');
  await patch(`/risks/${open.at(-1).id}`, { status: 'CLOSED' });
  const decision = map.risks.flatMap((r) => r.actions).find((a) => a.kind === 'DECISION' && !a.done);
  if (decision) await patch(`/risk-actions/${decision.id}`, { done: true });

  const date2 = addDays(date1, 28);
  const preview2 = await previewOf(`/projects/${id}/risks/preview?lang=fr&mode=copil&date=${date2}`);
  // In the document's language (French here), not the one the first COPIL was made in (English).
  const firstFr = `COPIL du ${date1.split('-').reverse().join('/')}`;
  check(`the second COPIL compares against the first ("${firstFr}"), not a sprint snapshot`, preview2.includes(esc(`Depuis : ${firstFr}`)));
  const copil2 = await printed('POST', `/projects/${id}/risks/pdf`, { lang: 'fr', mode: 'copil', date: date2 }, `risk-map-copil-${date2}-fr.pdf`);
  check('the second COPIL document prints, as many pages as its preview', copil2.pages === htmlPages(preview2), `${copil2.pages} pages, preview ${htmlPages(preview2)}`);
  map = await riskMap(ctx);
  const second = snapshotOf(map, `COPIL:${date2}`);
  check('its snapshot is the latest', map.snapshots.at(-1)?.key === second?.key, map.snapshots.map((s) => s.key).join(' → '));

  const reprint = await printed('GET', `/risk-snapshots/${first.id}/pdf`, undefined, `risk-map-copil-${date1}-en-again.pdf`);
  check('the first COPIL prints again from its snapshot', reprint.pages === copil1.pages && reprint.name === copil1.name, `${reprint.pages} pages, ${reprint.name}`);
  const sprintDoc = await pdf('GET', `/risk-snapshots/${snapshotOf(map, 'SPRINT:0').id}/pdf`);
  check('a SPRINT snapshot has no document (404)', sprintDoc.status === 404, sprintDoc.status);
  const kickoff = await pdf('POST', `/projects/${id}/risks/pdf`, { lang: 'en', mode: 'kickoff' });
  check('a kickoff PDF now answers notReady (409)', kickoff.status === 409 && String(kickoff.data?.message).startsWith('The kickoff baseline is frozen'), kickoff.data?.message ?? kickoff.status);
}

// ─── 10. Spec v2: cases and risks flagged, codes re-mapped, scope delta ─────

async function point10(ctx) {
  console.log('\n10. Spec v2');
  const v2 = await upload(ctx.projectId, 'atlas-clinic-spec-v2.pdf');
  await post(`/specs/${v2.spec.id}/review`);
  let impact = await get(`/specs/${v2.spec.id}/changes`);
  const changed = impact.rows.filter((r) => r.kind === 'CHANGED');
  const removed = impact.rows.filter((r) => r.kind === 'REMOVED');
  info(`rows: ${JSON.stringify(impact.counts)}`);
  must('v2 changes some requirements', changed.length > 0);
  const impacted = [...new Set(changed.flatMap((r) => r.impactedItemIds))];
  check('impacted items carry their number of test cases', impacted.every((id) => typeof impact.items[id]?.tests === 'number'), impacted.map((id) => impact.items[id]?.tests));

  // A reviewed risk citing a changed and a removed code.
  let map = await riskMap(ctx);
  const risk = map.risks.find((r) => r.status === 'OPEN' && r.source === 'AI');
  const cited = [changed[0].before.code, ...(removed[0] ? [removed[0].before.code] : [])];
  await patch(`/risks/${risk.id}`, { relatedCodes: [...new Set([...risk.relatedCodes, ...cited])] });

  await finish(ctx.projectId, await post(`/specs/${v2.spec.id}/changes/prepare`));
  impact = await get(`/specs/${v2.spec.id}/changes`);
  const prepared = impact.prepared;
  must('the changes are prepared', prepared !== null);
  info(`prepared: ${prepared.testCasesToReview} test cases and ${prepared.risksToReview} risks to review`);
  check('"Risks to review" counts the risk citing changed codes', prepared.risksToReview >= 1, prepared.risksToReview);
  const growth = prepared.scopeGrowth;
  const share = growth.cumulativeShare;
  info(`scope growth: net ${growth.net} points on ${growth.pointsBefore} (${share === null ? 'n/a' : `${(share * 100).toFixed(1)} %`})`);

  await post(`/specs/${v2.spec.id}/changes/apply`);
  const plan = await testPlan(ctx);
  const casesOf = (id) => allCases(plan).filter((c) => c.itemId === id);
  const activeImpacted = impacted.filter((id) => allItems(plan).some((i) => i.id === id && i.status === 'ACTIVE'));
  check(
    'impacted items’ cases are flagged',
    activeImpacted.every((id) => casesOf(id).every((c) => c.needsReview && c.reviewNote?.includes('version 2'))),
    `${activeImpacted.reduce((n, id) => n + casesOf(id).length, 0)} cases on ${activeImpacted.length} items`,
  );
  const flagged = allCases(plan).filter((c) => c.item.status === 'ACTIVE' && c.reviewNote?.includes('in version 2'));
  check('"Test cases to review" matches what apply flagged', flagged.length === prepared.testCasesToReview, `${flagged.length} flagged, ${prepared.testCasesToReview} announced`);

  map = await riskMap(ctx);
  const after = map.risks.find((r) => r.id === risk.id);
  const newCode = changed[0].after.code;
  check('the risk citing changed codes is flagged', after.needsReview && after.reviewNote?.includes(`${newCode} changed in version 2`), after.reviewNote);
  check('its codes are re-mapped, a removed one kept', after.relatedCodes.includes(newCode) && (!removed[0] || after.relatedCodes.includes(removed[0].before.code)), after.relatedCodes);
  check('appliedDelta is stored (scope growth checked for v2)', !map.inputs.some((i) => i.key === 'scope:v2'), map.inputs.map((i) => i.key));
  const fires = Boolean(signal(map, 'SCOPE_GROWTH'));
  check(`SCOPE_GROWTH ${fires ? 'fires' : 'stays quiet'} at ${share === null ? 'n/a' : `${(share * 100).toFixed(1)} %`} (threshold 10 %)`, fires === (share !== null && share >= 0.1));
}

// ─── 11. Backlog regenerate asks first ──────────────────────────────────────

async function point11(ctx) {
  console.log('\n11. Backlog regenerate');
  const plan = await testPlan(ctx);
  const cases = allCases(plan);
  const highest = Math.max(ctx.highestCase, ...cases.map((c) => codeNumber(c.code)));
  const map = await riskMap(ctx);
  const expected = {
    reviewedCases: cases.filter((c) => c.status === 'REVIEWED').length,
    manualCases: cases.filter((c) => c.source === 'MANUAL').length,
    casesWithResult: cases.filter((c) => c.result !== 'NOT_RUN').length,
    linkedActions: map.risks.flatMap((r) => r.actions).filter((a) => a.item).length,
  };
  const asked = await call('POST', `/projects/${ctx.projectId}/backlog/generate`, {});
  check('without confirmation: 409 CONFIRMATION_REQUIRED', asked.status === 409 && asked.data.code === 'CONFIRMATION_REQUIRED', asked.data.message);
  check('with the counts', JSON.stringify(asked.data.details) === JSON.stringify(expected), { details: asked.data.details, expected });

  // Work done while the AI drafts (here a case written by hand) isn't deleted on the earlier confirmation.
  const raced = await post(`/projects/${ctx.projectId}/backlog/generate`, { confirmLoss: true });
  const late = await post('/test-cases', manualCase(allItems(plan).find(draftable).id, 'Refuses a slot added during the regenerate', null));
  const stopped = await settle(ctx.projectId, raced);
  const kept = allCases(await testPlan(ctx)).some((c) => c.id === late.id);
  check('work added while the backlog is drafted stops the regenerate', stopped.status === 'FAILED' && /generate again to confirm/.test(stopped.error ?? '') && kept, { status: stopped.status, error: stopped.error, kept });

  const job = await post(`/projects/${ctx.projectId}/backlog/generate`, { confirmLoss: true });
  await finish(ctx.projectId, job);
  const fresh = await testPlan(ctx);
  check('confirmed: the cases are gone', allCases(fresh).length === 0, allCases(fresh).length);
  const risks = await riskMap(ctx);
  check('the actions are unlinked', risks.risks.flatMap((r) => r.actions).every((a) => a.item === null));
  check('risks keep no related item', risks.risks.every((r) => r.relatedItemIds.length === 0));
  await draftCases(ctx, { scope: 'missing' });
  const redrafted = allCases(await testPlan(ctx));
  const lowest = Math.min(...redrafted.map((c) => codeNumber(c.code)));
  check('the next case code continues after the old highest', lowest > highest, `old highest ${tcCode(highest)}, now from ${tcCode(lowest)}`);
}

// ─── 12. One job of a kind at a time ────────────────────────────────────────

async function point12(ctx) {
  console.log('\n12. A job already running');
  const first = await call('POST', `/projects/${ctx.projectId}/tests/generate`, { scope: 'all' });
  const second = await call('POST', `/projects/${ctx.projectId}/tests/generate`, { scope: 'all' });
  check('the first call starts the job (202)', first.status === 202, first.status);
  check('the second, while it runs: 409 JOB_RUNNING', second.status === 409 && second.data.code === 'JOB_RUNNING', `${second.status} ${second.data?.code}`);
  if (first.status === 202) await finish(ctx.projectId, first.data);
}

/** In §11.2 order. */
const POINTS = [setup, point1, point2, point3, point4, point5, point2Merge, point6, point7, point8, point9, point10, point11, point12];

async function main() {
  console.log(`Spec2Sprint API checks against ${base} (mock Jira ${jira}, used from point 7)${outDir ? `; PDFs kept in ${outDir}` : ''}`);
  const health = await fetch(`${base}/api/health`).catch(() => null);
  if (!health?.ok) {
    console.error(`No app on ${base}: start a production build on a scratch database first (test-plan spec §11.2).`);
    process.exit(1);
  }
  const ctx = { jira };
  try {
    for (const point of POINTS) await point(ctx);
  } catch (error) {
    if (!(error instanceof Abort)) throw error;
    failed++;
    console.log(`\nStopped: ${error.message}`);
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

await main();
