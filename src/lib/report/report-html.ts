import { heatMapTable, levelPill, levelStyles } from '~/lib/risk/risk-html';
import { RISK_LABELS, TREND_LABELS } from '~/lib/risk/risk-labels';
import { TEST_LABELS } from '~/lib/tests/test-csv';
import { brand, esc, frameDocument, framePage, frameStyles, pad, paragraphs, safeUrl, type FrameFonts } from './frame';
import {
  formatDay,
  LABELS,
  paginateDelivered,
  withReportDefaults,
  type DeliveredGroup,
  type Labels,
  type ReportData,
  type ReportItem,
  type ReportRisks,
  type StoredReportData,
} from './report-data';

export { esc, safeUrl } from './frame';

/**
 * The sprint report as one HTML document of fixed landscape A4 pages
 * (297 × 210 mm), dark, in the project's colours, on the shared page frame
 * (`frame.ts`). Chrome prints it to PDF as is; the app shows the same
 * document as the preview. Every text from the user or the backlog is
 * escaped; links keep to http(s).
 */
export type ReportAssets = {
  fonts: FrameFonts;
  /** The project's logo as a data URL, or null for its name. */
  logo: string | null;
  /** QR codes as inline SVG (made by the server from the links). */
  qr: { demo: string | null; staging: string | null };
};

const shortUrl = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '');

function cover(data: ReportData, assets: ReportAssets, L: Labels) {
  const { sprint, stats } = data;
  const progress = stats.projectPoints ? Math.round((stats.projectDonePoints / stats.projectPoints) * 100) : 0;
  const kpi = (value: string, label: string, extra = '') => `<div class="kpi"><div class="kpi-value">${value}</div><div class="kpi-label">${esc(label)}</div>${extra}</div>`;
  return `<header class="cover-top">
    ${brand({ projectName: data.project.name, logo: assets.logo }, 'lg')}
    <span class="pill mono">${esc(L.report.toUpperCase())}</span>
  </header>
  <div class="cover-main">
    <div class="cover-title">
      <div class="eyebrow mono">${esc(L.sprint.toUpperCase())} ${pad(sprint.number)} <span class="dim">/ ${pad(sprint.total)}</span></div>
      <h1>${esc(sprint.name || `${L.sprint} ${sprint.number}`)}</h1>
      <div class="dates">${esc(formatDay(sprint.start, data.language))} → ${esc(formatDay(sprint.end, data.language))}</div>
      ${sprint.goal ? `<div class="goal"><div class="goal-label">${esc(L.goal)}</div><div class="goal-text">${esc(sprint.goal)}</div></div>` : ''}
    </div>
    <div class="kpis">
      ${kpi(String(stats.deliveredPoints), L.pointsDelivered)}
      ${kpi(`${stats.deliveredItems}<span class="dim">/${stats.plannedItems}</span>`, L.itemsDelivered)}
      ${kpi(`${progress}<span class="dim">%</span>`, L.projectProgress, `<div class="bar"><span style="width:${progress}%"></span></div>`)}
      ${kpi(`${sprint.number}<span class="dim">/${sprint.total}</span>`, L.sprints)}
    </div>
  </div>
  <div class="cover-bottom">
    ${data.project.client ? `<span>${esc(L.preparedFor)} <strong>${esc(data.project.client)}</strong></span><span class="sep"></span>` : ''}
    <span>${esc(L.generated)} ${esc(formatDay(data.generatedAt.slice(0, 10), data.language))}</span>
  </div>`;
}

function summaryPage(data: ReportData, L: Labels) {
  const { sprint, stats } = data;
  const progress = stats.projectPoints ? Math.round((stats.projectDonePoints / stats.projectPoints) * 100) : 0;
  const headline = data.summary?.headline || sprint.goal || `${L.sprint} ${sprint.number}`;
  const highlights = data.summary?.highlights.length ? data.summary.highlights : data.delivered.filter((i) => i.type === 'STORY').slice(0, 4).map((i) => i.title);
  const byEpic = new Map<string, number>();
  for (const i of data.delivered) byEpic.set(i.epic, (byEpic.get(i.epic) ?? 0) + i.points);
  const modules = [...byEpic].map(([epic, points]) => ({ epic, points })).sort((a, b) => b.points - a.points).slice(0, 6);
  const maxModule = Math.max(1, ...modules.map((m) => m.points));
  const dots = Array.from({ length: sprint.total }, (_, i) => {
    const state = i + 1 < sprint.number ? 'done' : i + 1 === sprint.number ? 'current' : 'upcoming';
    return `<span class="dot dot-${state}" title="${i + 1}"></span>`;
  }).join('');
  return `<header class="page-head">
    <div class="eyebrow mono">${esc(L.summary.toUpperCase())}</div>
    <h2>${esc(headline)}</h2>
  </header>
  <div class="summary-grid">
    <div class="summary-text">
      ${data.summary?.summary ? `<div class="lead">${paragraphs(data.summary.summary)}</div>` : ''}
      ${highlights.length ? `<div class="block-label">${esc(L.highlights)}</div><ul class="checks">${highlights.map((h) => `<li><span class="check"></span><span>${esc(h)}</span></li>`).join('')}</ul>` : ''}
    </div>
    <aside class="card progress-card">
      <div class="block-label">${esc(L.projectProgress)}</div>
      <div class="big mono">${progress}<span class="dim">%</span></div>
      <div class="bar bar-lg"><span style="width:${progress}%"></span></div>
      <div class="muted small">${stats.projectDonePoints} / ${stats.projectPoints} ${esc(L.points)}</div>
      <div class="block-label space">${esc(L.sprints)}</div>
      <div class="dots">${dots}</div>
      <div class="legend small"><span><i class="dot dot-done"></i>${esc(L.done)}</span><span><i class="dot dot-current"></i>${esc(L.current)}</span><span><i class="dot dot-upcoming"></i>${esc(L.upcoming)}</span></div>
      <div class="mini-stats${data.tested ? ' mini-stats-3' : ''}">
        <div><div class="mini-value mono">${stats.deliveredPoints}</div><div class="muted small">${esc(L.pointsDelivered)}</div></div>
        <div><div class="mini-value mono">${stats.deliveredItems}/${stats.plannedItems}</div><div class="muted small">${esc(L.itemsDelivered)}</div></div>${
          data.tested ? `\n        <div><div class="mini-value mono">${data.tested.passed}/${data.tested.total}</div><div class="muted small">${esc(L.testsPassed)}</div></div>` : ''
        }
      </div>
      ${modules.length ? `<div class="block-label space">${esc(L.byModule)}</div><div class="modules">${modules.map((m) => `<div class="module"><span class="module-name">${esc(m.epic)}</span><span class="bar"><span style="width:${Math.round((m.points / maxModule) * 100)}%"></span></span><span class="module-pts mono">${m.points}</span></div>`).join('')}</div>` : ''}
    </aside>
  </div>`;
}

function itemCard(item: ReportItem, L: Labels) {
  const codes = item.codes.slice(0, 4).join(' · ') + (item.codes.length > 4 ? ` +${item.codes.length - 4}` : '');
  return `<article class="item">
    <div class="item-top"><span class="chip ${item.type === 'STORY' ? 'chip-story' : ''}">${esc(item.type === 'STORY' ? L.story : L.task)}</span><span class="mono dim">${item.points} ${esc(L.points)}</span>${item.tests ? testsBadge(item.tests, L) : ''}${item.jiraKey ? `<span class="mono key">${esc(item.jiraKey)}</span>` : ''}</div>
    <div class="item-title">${esc(item.title)}</div>
    ${item.description ? `<div class="item-desc">${esc(item.description)}</div>` : ''}
    ${codes ? `<div class="item-codes mono">${esc(codes)}</div>` : ''}
  </article>`;
}

function deliveredPage(data: ReportData, L: Labels, groups: DeliveredGroup[], first: boolean) {
  return `<header class="page-head">
    <div class="eyebrow mono">${esc(L.delivered.toUpperCase())}</div>
    ${first ? `<h2>${data.stats.deliveredItems} · ${data.stats.deliveredPoints} ${esc(L.points)}</h2>` : `<h2 class="h2-small">${esc(L.delivered)} <span class="dim">(${esc(L.continued)})</span></h2>`}
  </header>
  <div class="groups">
    ${groups
      .map(
        (g) => `<section class="group">
      <div class="group-title"><span class="accent-dot"></span>${esc(g.epic)}${g.continued ? ` <span class="dim">(${esc(L.continued)})</span>` : ''}</div>
      <div class="items">${g.items.map((i) => itemCard(i, L)).join('')}</div>
    </section>`,
      )
      .join('')}
  </div>`;
}

function accessPage(data: ReportData, assets: ReportAssets, L: Labels) {
  const demo = safeUrl(data.access.demoUrl);
  const staging = safeUrl(data.access.stagingUrl);
  const linkCard = (title: string, hint: string, url: string, qr: string | null) => `<div class="card link-card">
      ${qr ? `<div class="qr">${qr}</div>` : ''}
      <div class="link-body">
        <div class="link-title">${esc(title)}</div>
        <div class="muted small">${esc(hint)}</div>
        <a class="url mono" href="${esc(url)}">${esc(shortUrl(url))}</a>
        ${qr ? `<div class="dim small">${esc(L.scan)}</div>` : ''}
      </div>
    </div>`;
  const accounts = data.access.accounts.filter((a) => a.login || a.password);
  const links = data.access.links.map((l) => ({ label: l.label, url: safeUrl(l.url) })).filter((l): l is { label: string; url: string } => Boolean(l.url));
  return `<header class="page-head">
    <div class="eyebrow mono">${esc(L.tryIt.toUpperCase())}</div>
    <h2>${esc(L.tryIt)}</h2>
  </header>
  ${demo || staging ? `<div class="link-grid">${demo ? linkCard(L.demo, L.demoHint, demo, assets.qr.demo) : ''}${staging ? linkCard(L.staging, L.stagingHint, staging, assets.qr.staging) : ''}</div>` : ''}
  <div class="access-grid">
    ${
      accounts.length
        ? `<div class="card">
      <div class="block-label">${esc(L.accounts)}</div>
      <table class="accounts">
        <thead><tr><th>${esc(L.account)}</th><th>${esc(L.login)}</th><th>${esc(L.password)}</th></tr></thead>
        <tbody>${accounts.map((a) => `<tr><td>${esc(a.label)}${a.note ? `<div class="dim small">${esc(a.note)}</div>` : ''}</td><td class="mono">${esc(a.login)}</td><td class="mono">${esc(a.password)}</td></tr>`).join('')}</tbody>
      </table>
    </div>`
        : ''
    }
    ${
      links.length
        ? `<div class="card">
      <div class="block-label">${esc(L.links)}</div>
      <ul class="links">${links.map((l) => `<li><span>${esc(l.label || shortUrl(l.url))}</span><a class="mono url" href="${esc(l.url)}">${esc(shortUrl(l.url))}</a></li>`).join('')}</ul>
    </div>`
        : ''
    }
  </div>`;
}

function nextPage(data: ReportData, L: Labels) {
  const list = (items: ReportItem[], max: number) =>
    `<ul class="plain">${items
      .slice(0, max)
      .map((i) => `<li><span class="li-title">${esc(i.title)}</span><span class="mono dim">${i.points} ${esc(L.points)}</span></li>`)
      .join('')}${items.length > max ? `<li class="dim">${esc(L.andMore(items.length - max))}</li>` : ''}</ul>`;
  const next = data.next;
  return `<header class="page-head">
    <div class="eyebrow mono">${esc(L.next.toUpperCase())}</div>
    <h2>${next ? esc(`${L.nextSprint} · ${next.name || `${L.sprint} ${next.number}`}`) : esc(L.next)}</h2>
  </header>
  <div class="next-grid">
    <div class="card">
      ${
        next
          ? `<div class="muted small">${esc(L.sprint)} ${next.number} · ${esc(formatDay(next.start, data.language))} → ${esc(formatDay(next.end, data.language))}</div>
      ${next.goal ? `<div class="next-goal">${esc(next.goal)}</div>` : ''}
      ${list(next.items, 9)}`
          : `<div class="lead"><p>${esc(L.lastSprint)}</p></div>`
      }
    </div>
    <div class="stack">
      <div class="card">
        <div class="block-label">${esc(L.carried)}</div>
        ${data.carried.length ? list(data.carried, 5) : `<div class="muted">${esc(L.nothingCarried)}</div>`}
      </div>
      ${data.knownIssues.trim() ? `<div class="card card-warn"><div class="block-label">${esc(L.knownIssues)}</div><div class="prose clamp">${paragraphs(data.knownIssues)}</div></div>` : ''}
      ${data.notes.trim() ? `<div class="card"><div class="block-label">${esc(L.notes)}</div><div class="prose clamp">${paragraphs(data.notes)}</div></div>` : ''}
    </div>
  </div>`;
}

/** "Tests 4/4" on an item card, inside `.item-top`, so the card keeps its height. */
const testsBadge = (tests: { passed: number; total: number }, L: Labels) =>
  `<span class="chip chip-tests ${tests.passed === tests.total ? 'tests-ok' : 'tests-short'} mono">${esc(L.testsBadge)} ${tests.passed}/${tests.total}</span>`;

/** Rows of the failed or blocked tests before "+N", and entries of the Definition of Done: fixed, so the page always fits. */
export const TESTS_PAGE = { failedRows: 8, dodEntries: 15 } as const;

/** What was tested (test-plan spec §3.5): the counts, the exit criteria, the failed or blocked cases and the Definition of Done. */
function testsPage(data: ReportData, L: Labels) {
  const tested = data.tested!;
  const T = TEST_LABELS[data.language];
  const count = (value: number, label: string, cls: string) => `<div class="count ${cls}"><div class="count-value mono">${value}</div><div class="muted small">${esc(label)}</div></div>`;
  const share = (n: number) => (tested.total ? ((n / tested.total) * 100).toFixed(2) : '0');
  const exit = (data.exit ?? [])
    .map(
      (c) => `<li class="${c.met ? 'met' : 'not-met'}"><span class="mark"></span><span class="exit-label">${esc(T.exit[c.key])}</span><span class="exit-state">${esc(c.met ? L.met : L.notMet)}${c.met ? '' : ` <span class="mono">· ${c.count}</span>`}</span></li>`,
    )
    .join('');
  const failed = tested.failedCases;
  const failedRows = failed
    .slice(0, TESTS_PAGE.failedRows)
    .map(
      (c) =>
        `<li><span class="mono code">${esc(c.code)}</span><span class="li-title">${esc(c.title)}</span><span class="chip result-${c.result.toLowerCase()}">${esc(T.results[c.result])}</span><span class="mono defect">${c.defectKey ? esc(c.defectKey) : ''}</span></li>`,
    )
    .join('');
  const dod = (data.dod ?? []).slice(0, TESTS_PAGE.dodEntries);
  return `<header class="page-head">
    <div class="eyebrow mono">${esc(L.testsPage.toUpperCase())}</div>
    <h2>${esc(L.testsPassed)} ${tested.passed}/${tested.total}</h2>
  </header>
  <div class="tests-top">
    <div class="tests-left">
      <div class="card">
        <div class="block-label">${esc(L.testsOfDelivered)}</div>
        <div class="counts">
          ${count(tested.passed, L.passed, 'is-passed')}${count(tested.failed, L.failed, 'is-failed')}${count(tested.blocked, L.blocked, 'is-blocked')}${count(tested.notRun, L.notRun, 'is-not-run')}
        </div>
        <div class="stack-bar"><span class="is-passed" style="width:${share(tested.passed)}%"></span><span class="is-failed" style="width:${share(tested.failed)}%"></span><span class="is-blocked" style="width:${share(tested.blocked)}%"></span></div>
      </div>
      <div class="card">
        <div class="block-label">${esc(L.exitCriteria)}</div>
        <ul class="exit">${exit}</ul>
      </div>
    </div>
    <div class="card">
      <div class="block-label">${esc(L.failedTests)}${failed.length ? ` <span class="mono">${failed.length}</span>` : ''}</div>
      ${
        failed.length
          ? `<ul class="failed">${failedRows}${failed.length > TESTS_PAGE.failedRows ? `<li class="dim more">${esc(L.andMore(failed.length - TESTS_PAGE.failedRows))}</li>` : ''}</ul>`
          : `<div class="muted">${esc(L.noFailedTests)}</div>`
      }
    </div>
  </div>
  ${dod.length ? `<div class="card dod"><div class="block-label">${esc(L.dod)}</div><ul class="dod-list">${dod.map((d) => `<li><span class="check"></span><span>${esc(d)}</span></li>`).join('')}</ul></div>` : ''}`;
}

/** The risk page (test-plan spec §3.8): heat map, moves since the previous snapshot, main risks, the client's decisions, risks that occurred. */
function risksPage(data: ReportData, risks: ReportRisks, L: Labels) {
  const lang = data.language;
  const R = RISK_LABELS[lang];
  const T = TREND_LABELS[lang];
  const moves = (
    [
      [T.NEW, risks.moves.new],
      [T.UP, risks.moves.up],
      [T.DOWN, risks.moves.down],
      [T.CLOSED, risks.moves.closed],
    ] as const
  )
    .map(([label, codes]) => `<li><span class="move-label">${esc(label)}</span><span class="mono move-codes">${codes.length ? esc(codes.join(' · ')) : '<span class="dim">—</span>'}</span></li>`)
    .join('');
  const top = risks.top
    .map(
      (r) =>
        `<li><span class="mono code">${esc(r.code)}</span><span class="li-body"><span class="li-title">${esc(r.title)}</span><span class="li-sub">${esc([r.owner, r.action].filter(Boolean).join(' · '))}</span></span>${levelPill(r.level, lang)}</li>`,
    )
    .join('');
  const decisions = risks.clientDecisions
    .map((d) => `<li><span class="mono code">${esc(d.code)}</span><span class="li-title">${esc(d.text)}</span>${d.due ? `<span class="mono dim">${esc(formatDay(d.due, lang))}</span>` : ''}</li>`)
    .join('');
  return `<header class="page-head">
    <div class="eyebrow mono">${esc(L.risks.toUpperCase())}</div>
    <h2>${esc(L.risksTitle)}</h2>
  </header>
  <div class="risk-grid">
    <div class="risk-col">
      <div class="card">
        <div class="block-label">${esc(R.current)}</div>
        ${heatMapTable(risks.cells, lang, 'sm', R.current)}
      </div>
      <div class="card">
        <div class="block-label">${esc(risks.since ? L.since(risks.since) : L.firstReview)}</div>
        ${risks.since ? `<ul class="moves">${moves}</ul>` : ''}
      </div>
    </div>
    <div class="risk-col">
      <div class="card">
        <div class="block-label">${esc(R.top)}</div>
        ${top ? `<ul class="risk-rows">${top}</ul>` : `<div class="muted">${esc(L.noMove)}</div>`}
      </div>
      <div class="card">
        <div class="block-label">${esc(R.needFromYou)}</div>
        ${decisions ? `<ul class="risk-rows compact">${decisions}</ul>` : `<div class="muted">${esc(L.noDecision)}</div>`}
      </div>
      ${
        risks.occurred.length
          ? `<div class="card card-warn"><div class="block-label">${esc(R.occurred)}</div><div class="occurred">${risks.occurred.map((r) => `<span class="mono">${esc(r.code)}</span> ${esc(r.title)}`).join(' · ')}</div></div>`
          : ''
      }
    </div>
  </div>`;
}

/**
 * The report's pages. Takes a stored snapshot too: one frozen before the test
 * plan and the risk map has none of their fields, and renders as it did.
 */
export function renderReportHtml(stored: StoredReportData, assets: ReportAssets): string {
  const data = withReportDefaults(stored);
  const L = LABELS[data.language];
  const access = Boolean(safeUrl(data.access.demoUrl) || safeUrl(data.access.stagingUrl) || data.access.accounts.some((a) => a.login || a.password) || data.access.links.some((l) => safeUrl(l.url)));
  const delivered = paginateDelivered(data.delivered);
  const bodies: { html: string; cls?: string }[] = [
    { html: cover(data, assets, L), cls: 'cover' },
    { html: summaryPage(data, L) },
    ...(data.risks ? [{ html: risksPage(data, data.risks, L), cls: 'risks-page' }] : []),
    ...delivered.map((groups, i) => ({ html: deliveredPage(data, L, groups, i === 0) })),
    ...(data.tested ? [{ html: testsPage(data, L), cls: 'tests-page' }] : []),
    ...(access ? [{ html: accessPage(data, assets, L) }] : []),
    { html: nextPage(data, L) },
  ];
  const frame = { projectName: data.project.name, accent: data.project.accent, logo: assets.logo, footerLabel: `${L.report} · ${L.sprint} ${data.sprint.number}` };
  const pages = bodies.map((b, i) => framePage(frame, b.html, i + 1, bodies.length, b.cls)).join('\n');
  // The styles of the test and risk blocks only when they're drawn: a report without them prints as it always did.
  const tests = data.tested !== null || data.delivered.some((i) => i.tests !== null);
  const extra = `${tests ? testStyles() : ''}${data.risks ? `${levelStyles()}${riskStyles()}` : ''}`;
  return frameDocument({ language: data.language, title: `${data.project.name} · ${L.report} ${data.sprint.number}`, styles: `${styles(data.project.accent, assets)}${extra}`, pages });
}

/** The tested mini-stat, the item badge and the tests page. */
function testStyles() {
  return `.mini-stats-3 { grid-template-columns: 1fr 1fr 1fr; }
.chip-tests { font-size: 7pt; }
.chip-tests.tests-ok { border-color: color-mix(in srgb, #3fb27f 45%, transparent); color: #8fd9b3; }
.chip-tests.tests-short { border-color: color-mix(in srgb, var(--warn) 45%, transparent); color: var(--warn); }
.tests-top { display: grid; grid-template-columns: 1fr 1.25fr; gap: 5mm; height: 84mm; margin-bottom: 4mm; }
.tests-top > .card, .tests-left > .card { overflow: hidden; }
.tests-left { display: grid; grid-template-rows: auto 1fr; gap: 4mm; min-height: 0; }
.tests-page .card { padding: 4.5mm 5mm; }
.counts { display: grid; grid-template-columns: repeat(4, 1fr); gap: 3mm; }
.count-value { font-size: 17pt; line-height: 1.1; }
.is-passed .count-value { color: #8fd9b3; }
.is-failed .count-value { color: #f28b8d; }
.is-blocked .count-value { color: var(--warn); }
.stack-bar { display: flex; height: 1.8mm; border-radius: 99px; overflow: hidden; background: rgba(255,255,255,0.08); margin-top: 3.5mm; }
.stack-bar span { display: block; height: 100%; }
.stack-bar .is-passed { background: #3fb27f; } .stack-bar .is-failed { background: #e5484d; } .stack-bar .is-blocked { background: var(--warn); }
ul.exit { list-style: none; margin: 0; padding: 0; display: grid; gap: 1.6mm; }
ul.exit li { display: flex; align-items: center; gap: 2.5mm; font-size: 8.8pt; height: 6.2mm; border-bottom: 1px solid var(--line); }
ul.exit li:last-child { border-bottom: 0; }
.mark { flex: none; width: 3.8mm; height: 3.8mm; border-radius: 99px; position: relative; }
.met .mark { background: color-mix(in srgb, #3fb27f 25%, transparent); border: 1px solid #3fb27f; }
.met .mark::after { content: ''; position: absolute; left: 1.2mm; top: 0.55mm; width: 0.9mm; height: 1.8mm; border: solid #8fd9b3; border-width: 0 0.4mm 0.4mm 0; transform: rotate(45deg); }
.not-met .mark { background: color-mix(in srgb, #e5484d 22%, transparent); border: 1px solid #e5484d; }
.not-met .mark::after { content: ''; position: absolute; left: 0.85mm; top: 1.5mm; width: 1.8mm; height: 0.4mm; background: #f28b8d; }
.exit-label { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.exit-state { flex: none; font-size: 8pt; color: var(--muted); }
.not-met .exit-state { color: #f28b8d; }
ul.failed { list-style: none; margin: 0; padding: 0; display: grid; gap: 1.2mm; }
ul.failed li { display: grid; grid-template-columns: 15mm 1fr auto 20mm; gap: 2.5mm; align-items: center; height: 6.6mm; font-size: 8.5pt; border-bottom: 1px solid var(--line); }
ul.failed li.more { display: block; height: auto; border: 0; }
.failed .code, .risk-rows .code { color: var(--muted); font-size: 8pt; }
.failed .li-title { min-width: 0; }
.result-failed { border-color: color-mix(in srgb, #e5484d 45%, transparent); color: #f28b8d; font-size: 7pt; }
.result-blocked { border-color: color-mix(in srgb, var(--warn) 45%, transparent); color: var(--warn); font-size: 7pt; }
.defect { color: var(--muted); font-size: 8pt; text-align: right; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dod { height: 58mm; overflow: hidden; }
ul.dod-list { list-style: none; margin: 0; padding: 0; columns: 2; column-gap: 8mm; }
ul.dod-list li { display: flex; gap: 2.5mm; align-items: center; height: 5.4mm; font-size: 8.8pt; break-inside: avoid; }
ul.dod-list li > span:last-child { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
ul.dod-list .check { margin-top: 0; width: 3.6mm; height: 3.6mm; }
ul.dod-list .check::after { left: 1.1mm; top: 0.5mm; width: 0.9mm; height: 1.7mm; }
`;
}

/** The risk page of the report. */
function riskStyles() {
  return `.risk-grid { display: grid; grid-template-columns: 112mm minmax(0, 1fr); gap: 5mm; flex: 1; min-height: 0; align-items: start; }
.risk-col { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4mm; min-width: 0; }
.risks-page .card { padding: 4mm 5mm; overflow: hidden; }
ul.moves { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 1.2mm; }
ul.moves li { display: grid; grid-template-columns: 24mm 1fr; gap: 3mm; font-size: 8.5pt; height: 5.4mm; align-items: center; }
.move-label { color: var(--muted); }
.move-codes { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 8pt; }
ul.risk-rows { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 1.5mm; }
ul.risk-rows li { display: flex; align-items: center; gap: 3mm; height: 9mm; border-bottom: 1px solid var(--line); font-size: 8.8pt; }
ul.risk-rows li:last-child { border-bottom: 0; }
ul.risk-rows.compact li { height: 6mm; }
.risk-rows .code { flex: none; width: 10mm; }
.risk-rows .li-body { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.risk-rows .li-title { flex: 1; font-weight: 500; }
.li-sub { color: var(--muted); font-size: 7.8pt; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.risk-rows .dim { flex: none; font-size: 8pt; }
.occurred { font-size: 8.8pt; line-height: 1.4; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
`;
}

/** The frame's styles, then the report's own. */
function styles(accent: string, assets: ReportAssets) {
  return `${frameStyles(accent, assets.fonts)}.cover-top { display: flex; justify-content: space-between; align-items: center; }
.cover-main { flex: 1; display: grid; grid-template-columns: 1.3fr 1fr; gap: 14mm; align-items: center; }
.dates { color: var(--muted); font-size: 11pt; }
.goal { margin-top: 8mm; padding: 4mm 5mm; border-left: 2px solid var(--accent); background: linear-gradient(90deg, var(--accent-soft), transparent); border-radius: 0 3mm 3mm 0; max-width: 140mm; }
.goal-label { font-size: 7.5pt; letter-spacing: 0.14em; text-transform: uppercase; color: var(--accent-text); margin-bottom: 1.5mm; }
.goal-text { font-size: 11.5pt; line-height: 1.5; }
.kpis { display: grid; grid-template-columns: 1fr 1fr; gap: 4mm; }
.kpi { padding: 5mm 5.5mm; border: 1px solid var(--line); border-radius: 4mm; background: color-mix(in srgb, var(--panel) 85%, transparent); backdrop-filter: blur(4px); }
.kpi-value { font-size: 26pt; font-weight: 600; letter-spacing: -0.03em; line-height: 1.1; }
.kpi-label { color: var(--muted); font-size: 8.5pt; margin-top: 1mm; }
.bar { height: 1.6mm; border-radius: 99px; background: rgba(255,255,255,0.08); overflow: hidden; margin-top: 3mm; }
.bar span { display: block; height: 100%; background: var(--accent); border-radius: 99px; }
.bar-lg { height: 2.4mm; }
.cover-bottom { display: flex; gap: 3mm; align-items: center; color: var(--muted); font-size: 9pt; }
.cover-bottom strong { color: var(--text); font-weight: 500; }
.page-head { margin-bottom: 7mm; }
.summary-grid { display: grid; grid-template-columns: 1.45fr 1fr; gap: 10mm; flex: 1; min-height: 0; align-items: start; }
.modules { display: grid; gap: 2.2mm; margin-top: 2mm; }
.module { display: grid; grid-template-columns: 1fr 34mm 10mm; gap: 3mm; align-items: center; font-size: 8.5pt; }
.module-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #e4e4e7; }
.module .bar { margin: 0; }
.module-pts { text-align: right; color: var(--muted); }
.lead { font-size: 12pt; line-height: 1.65; color: #e4e4e7; }
.block-label { font-size: 7.5pt; letter-spacing: 0.14em; text-transform: uppercase; color: var(--subtle); margin: 0 0 2.5mm; }
.block-label.space { margin-top: 6mm; }
.checks { list-style: none; padding: 0; margin: 0; display: grid; gap: 2.6mm; }
.checks li { display: flex; gap: 3mm; align-items: flex-start; font-size: 10.5pt; }
.check { flex: none; width: 4.2mm; height: 4.2mm; margin-top: 0.4mm; border-radius: 99px; background: var(--accent-soft); border: 1px solid var(--accent-line); position: relative; }
.check::after { content: ''; position: absolute; left: 1.35mm; top: 0.7mm; width: 1.1mm; height: 2mm; border: solid var(--accent-text); border-width: 0 0.45mm 0.45mm 0; transform: rotate(45deg); }
.card { border: 1px solid var(--line); background: var(--panel); border-radius: 4mm; padding: 5mm 5.5mm; }
.card-warn { border-color: color-mix(in srgb, var(--warn) 30%, transparent); background: color-mix(in srgb, var(--warn) 6%, var(--panel)); }
.card-warn .block-label { color: var(--warn); }
.progress-card .big { font-size: 34pt; font-weight: 500; letter-spacing: -0.03em; line-height: 1; }
.dots { display: flex; flex-wrap: wrap; gap: 1.6mm; }
.dot { display: inline-block; width: 3.2mm; height: 3.2mm; border-radius: 99px; background: rgba(255,255,255,0.1); }
.dot-done { background: var(--accent); }
.dot-current { background: #fff; box-shadow: 0 0 0 0.8mm var(--accent-line); }
.legend { display: flex; gap: 4mm; margin-top: 2.5mm; color: var(--subtle); }
.legend span { display: inline-flex; gap: 1.4mm; align-items: center; }
.legend .dot { width: 2.2mm; height: 2.2mm; }
.mini-stats { display: grid; grid-template-columns: 1fr 1fr; gap: 4mm; margin-top: 6mm; padding-top: 4mm; border-top: 1px solid var(--line); }
.mini-value { font-size: 15pt; }
.groups { display: grid; gap: 4mm; align-content: start; }
.group-title { height: 7.8mm; }
.group-title { display: flex; align-items: center; gap: 2.2mm; font-weight: 600; font-size: 10.5pt; margin-bottom: 2.2mm; }
.accent-dot { width: 2mm; height: 2mm; border-radius: 99px; background: var(--accent); }
.items { display: grid; grid-template-columns: 1fr 1fr; gap: 3mm; }
.item { border: 1px solid var(--line); background: var(--panel); border-radius: 3mm; padding: 3mm 4mm; height: 25mm; overflow: hidden; display: flex; flex-direction: column; }
.item-top { display: flex; gap: 2.5mm; align-items: center; font-size: 7.5pt; margin-bottom: 1.2mm; }
.chip { padding: 0.4mm 2mm; border-radius: 99px; border: 1px solid var(--line); color: var(--muted); }
.chip-story { border-color: var(--accent-line); color: var(--accent-text); background: var(--accent-soft); }
.key { margin-left: auto; color: var(--muted); }
.item-title { font-weight: 600; font-size: 9.5pt; line-height: 1.3; display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden; }
.item-desc { color: var(--muted); font-size: 8.3pt; line-height: 1.35; margin-top: 0.6mm; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.item-codes { color: var(--subtle); font-size: 7pt; margin-top: auto; padding-top: 0.8mm; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.link-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 5mm; margin-bottom: 5mm; }
.link-card { display: flex; gap: 5mm; align-items: center; }
.qr { flex: none; width: 30mm; height: 30mm; padding: 2.5mm; border-radius: 3mm; background: #fff; }
.qr svg { width: 100%; height: 100%; display: block; }
.link-title { font-size: 13pt; font-weight: 600; margin-bottom: 0.6mm; }
.url { display: block; margin: 2mm 0 1mm; color: var(--accent-text); font-size: 9pt; word-break: break-all; }
.access-grid { display: grid; grid-template-columns: 1.4fr 1fr; gap: 5mm; align-items: start; }
.access-grid:has(> :only-child) { grid-template-columns: 1fr; }
table.accounts { width: 100%; border-collapse: collapse; font-size: 9pt; }
.accounts th { text-align: left; font-weight: 500; color: var(--subtle); font-size: 7.5pt; letter-spacing: 0.08em; text-transform: uppercase; padding: 0 0 2mm; border-bottom: 1px solid var(--line); }
.accounts td { padding: 2.4mm 3mm 2.4mm 0; border-bottom: 1px solid var(--line); vertical-align: top; }
.accounts tr:last-child td { border-bottom: 0; }
.links { list-style: none; margin: 0; padding: 0; display: grid; gap: 2.5mm; }
.links li { display: flex; flex-direction: column; }
.links .url { margin: 0.5mm 0 0; }
.next-grid { display: grid; grid-template-columns: 1.2fr 1fr; gap: 6mm; flex: 1; min-height: 0; align-items: start; }
.next-goal { font-size: 12pt; line-height: 1.5; margin: 2.5mm 0 4mm; padding-left: 3.5mm; border-left: 2px solid var(--accent); }
.stack { display: grid; gap: 4mm; }
ul.plain { list-style: none; margin: 0; padding: 0; display: grid; gap: 1.8mm; }
ul.plain li { display: flex; justify-content: space-between; gap: 4mm; font-size: 9pt; padding-bottom: 1.8mm; border-bottom: 1px solid var(--line); }
ul.plain li:last-child { border-bottom: 0; padding-bottom: 0; }
.li-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
ul.plain li > .mono { flex: none; white-space: nowrap; }
.card > .muted.small + ul.plain { margin-top: 4mm; }
.prose { font-size: 9.5pt; line-height: 1.55; color: #e4e4e7; }
.clamp { display: -webkit-box; -webkit-line-clamp: 7; -webkit-box-orient: vertical; overflow: hidden; }
`;
}
