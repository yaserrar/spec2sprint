// API integration checks for the test plan and the risk map (test-plan spec §11.2).
//
// Drives a running production build (`npm run build && npm start`) on a scratch
// database with AI_PROVIDER=fake, through the HTTP API only, on the made-up
// sample spec in samples/. Never point it at your own data: it creates a
// project and uploads specs.
//
//   node scripts/e2e-api.mjs --base http://127.0.0.1:3361 --jira http://127.0.0.1:3399
//
// Points 1–6 and 10–12 of §11.2 run today. Points 7–9 (Jira push, sprint
// report PDF, COPIL document) come with the outputs: add their function to
// `POINTS` between 6 and 10, they get the same context (`ctx.jira` is the mock
// Jira URL). Exits with 1 when a check fails.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function option(name, fallback) {
  const at = process.argv.indexOf(`--${name}`);
  return at > -1 && process.argv[at + 1] ? process.argv[at + 1] : fallback;
}

const base = option('base', 'http://127.0.0.1:3361').replace(/\/$/, '');
const jira = option('jira', 'http://127.0.0.1:3399').replace(/\/$/, '');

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
  for (let i = 0; i < 600; i++) {
    const { job: latest } = await get(`/projects/${projectId}/jobs?kind=${job.kind}`);
    if (latest && latest.id === job.id && (latest.status === 'SUCCEEDED' || latest.status === 'FAILED')) {
      if (latest.status === 'FAILED') throw new Abort(`Job ${job.kind} failed: ${latest.error}`);
      return latest;
    }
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
  const linked = map.risks.flatMap((r) => r.actions).filter((a) => a.item);
  check('the actions show their items', linked.length === 2, linked.map((a) => a.item.title));
  ctx.spike = { itemId: spikeItem.itemId, riskCode: spikeRisk.code, actionId: spike.id };
  ctx.bufferItemId = bufferItem.itemId;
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
  const refused = await call('POST', '/items/merge', { ids: [kept.id, ctx.bufferItemId] });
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
  check('the next case code continues after the old highest', lowest > ctx.highestCase, `old highest ${tcCode(ctx.highestCase)}, now from ${tcCode(lowest)}`);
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

/** In §11.2 order. Wave 5 adds points 7 (Jira), 8 (sprint report) and 9 (COPIL) after point 6. */
const POINTS = [setup, point1, point2, point3, point4, point5, point2Merge, point6, point10, point11, point12];

async function main() {
  console.log(`Spec2Sprint API checks against ${base} (mock Jira ${jira}, used from point 7)`);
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
