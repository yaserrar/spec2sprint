import { formatDay, LABELS, paginateDelivered, type DeliveredGroup, type Labels, type ReportData, type ReportItem } from './report-data';

/**
 * The sprint report as one HTML document of fixed landscape A4 pages
 * (297 × 210 mm), dark, in the project's colours. Chrome prints it to PDF
 * as is; the app shows the same document as the preview. Every text from
 * the user or the backlog is escaped; links keep to http(s).
 */
export type ReportAssets = {
  /** Base64 woff2 files. */
  fonts: { inter400: string; inter500: string; inter600: string; inter700: string; mono400: string; mono500: string };
  /** The project's logo as a data URL, or null for its name. */
  logo: string | null;
  /** QR codes as inline SVG (made by the server from the links). */
  qr: { demo: string | null; staging: string | null };
};

export const esc = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** Only http(s) links are kept. */
export const safeUrl = (value: string | null | undefined): string | null => {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
};

const shortUrl = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '');
const paragraphs = (text: string) =>
  text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
const pad = (n: number) => String(n).padStart(2, '0');

function brand(data: ReportData, assets: ReportAssets, size: 'lg' | 'sm') {
  if (assets.logo) return `<img class="logo logo-${size}" src="${assets.logo}" alt="${esc(data.project.name)}">`;
  const initial = esc(data.project.name.trim().charAt(0).toUpperCase() || '·');
  return `<span class="wordmark wordmark-${size}"><span class="monogram">${initial}</span>${esc(data.project.name)}</span>`;
}

function page(data: ReportData, assets: ReportAssets, L: Labels, body: string, n: number, total: number, extraClass = '') {
  return `<section class="page ${extraClass}">
  <div class="glow"></div>
  ${body}
  <footer class="footer">
    <div class="footer-left">${brand(data, assets, 'sm')}<span class="sep"></span><span>${esc(L.report)} · ${esc(L.sprint)} ${data.sprint.number}</span></div>
    <div class="footer-right mono">${pad(n)} / ${pad(total)}</div>
  </footer>
</section>`;
}

function cover(data: ReportData, assets: ReportAssets, L: Labels) {
  const { sprint, stats } = data;
  const progress = stats.projectPoints ? Math.round((stats.projectDonePoints / stats.projectPoints) * 100) : 0;
  const kpi = (value: string, label: string, extra = '') => `<div class="kpi"><div class="kpi-value">${value}</div><div class="kpi-label">${esc(label)}</div>${extra}</div>`;
  return `<header class="cover-top">
    ${brand(data, assets, 'lg')}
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
      <div class="mini-stats">
        <div><div class="mini-value mono">${stats.deliveredPoints}</div><div class="muted small">${esc(L.pointsDelivered)}</div></div>
        <div><div class="mini-value mono">${stats.deliveredItems}/${stats.plannedItems}</div><div class="muted small">${esc(L.itemsDelivered)}</div></div>
      </div>
      ${modules.length ? `<div class="block-label space">${esc(L.byModule)}</div><div class="modules">${modules.map((m) => `<div class="module"><span class="module-name">${esc(m.epic)}</span><span class="bar"><span style="width:${Math.round((m.points / maxModule) * 100)}%"></span></span><span class="module-pts mono">${m.points}</span></div>`).join('')}</div>` : ''}
    </aside>
  </div>`;
}

function itemCard(item: ReportItem, L: Labels) {
  const codes = item.codes.slice(0, 4).join(' · ') + (item.codes.length > 4 ? ` +${item.codes.length - 4}` : '');
  return `<article class="item">
    <div class="item-top"><span class="chip ${item.type === 'STORY' ? 'chip-story' : ''}">${esc(item.type === 'STORY' ? L.story : L.task)}</span><span class="mono dim">${item.points} ${esc(L.points)}</span>${item.jiraKey ? `<span class="mono key">${esc(item.jiraKey)}</span>` : ''}</div>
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

export function renderReportHtml(data: ReportData, assets: ReportAssets): string {
  const L = LABELS[data.language];
  const access = Boolean(safeUrl(data.access.demoUrl) || safeUrl(data.access.stagingUrl) || data.access.accounts.some((a) => a.login || a.password) || data.access.links.some((l) => safeUrl(l.url)));
  const delivered = paginateDelivered(data.delivered);
  const bodies: { html: string; cls?: string }[] = [
    { html: cover(data, assets, L), cls: 'cover' },
    { html: summaryPage(data, L) },
    ...delivered.map((groups, i) => ({ html: deliveredPage(data, L, groups, i === 0) })),
    ...(access ? [{ html: accessPage(data, assets, L) }] : []),
    { html: nextPage(data, L) },
  ];
  const pages = bodies.map((b, i) => page(data, assets, L, b.html, i + 1, bodies.length, b.cls)).join('\n');
  return `<!doctype html>
<html lang="${data.language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=1123">
<title>${esc(`${data.project.name} · ${L.report} ${data.sprint.number}`)}</title>
<style>${styles(data.project.accent, assets)}</style>
</head>
<body>
${pages}
</body>
</html>`;
}

function styles(accent: string, assets: ReportAssets) {
  const font = (family: string, weight: number, data: string) => `@font-face{font-family:'${family}';font-weight:${weight};font-style:normal;src:url(data:font/woff2;base64,${data}) format('woff2');}`;
  return `
${font('Inter', 400, assets.fonts.inter400)}${font('Inter', 500, assets.fonts.inter500)}${font('Inter', 600, assets.fonts.inter600)}${font('Inter', 700, assets.fonts.inter700)}
${font('Geist Mono', 400, assets.fonts.mono400)}${font('Geist Mono', 500, assets.fonts.mono500)}
@page { size: 297mm 210mm; margin: 0; }
:root {
  --accent: ${accent};
  --accent-soft: color-mix(in srgb, var(--accent) 16%, transparent);
  --accent-line: color-mix(in srgb, var(--accent) 45%, transparent);
  --accent-text: color-mix(in srgb, var(--accent) 55%, white);
  --bg: #08090b; --panel: #111215; --panel-2: #16171b; --line: rgba(255,255,255,0.08);
  --text: #f4f4f5; --muted: #a1a1aa; --subtle: #6b6b74; --warn: #f5b84b;
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: var(--bg); }
body { font-family: 'Inter', system-ui, sans-serif; color: var(--text); -webkit-print-color-adjust: exact; print-color-adjust: exact; font-size: 10pt; line-height: 1.45; }
.mono { font-family: 'Geist Mono', ui-monospace, monospace; }
.dim { color: var(--subtle); }
.muted { color: var(--muted); }
.small { font-size: 8.5pt; }
p { margin: 0 0 3mm; }
a { color: inherit; text-decoration: none; }
.page { position: relative; width: 297mm; height: 210mm; overflow: hidden; padding: 15mm 18mm 20mm; background: var(--bg); break-after: page; display: flex; flex-direction: column; }
.page:last-child { break-after: auto; }
.glow { position: absolute; inset: 0; pointer-events: none;
  background:
    radial-gradient(70% 60% at 100% 0%, color-mix(in srgb, var(--accent) 14%, transparent), transparent 70%),
    linear-gradient(rgba(255,255,255,0.025) 1px, transparent 1px) 0 0 / 12mm 12mm,
    linear-gradient(90deg, rgba(255,255,255,0.025) 1px, transparent 1px) 0 0 / 12mm 12mm;
  mask-image: linear-gradient(180deg, #000 0%, transparent 75%); }
.cover .glow { background:
    radial-gradient(60% 75% at 92% 8%, color-mix(in srgb, var(--accent) 34%, transparent), transparent 70%),
    radial-gradient(40% 50% at 0% 100%, color-mix(in srgb, var(--accent) 12%, transparent), transparent 70%),
    linear-gradient(rgba(255,255,255,0.03) 1px, transparent 1px) 0 0 / 12mm 12mm,
    linear-gradient(90deg, rgba(255,255,255,0.03) 1px, transparent 1px) 0 0 / 12mm 12mm; mask-image: none; }
.page > *:not(.glow) { position: relative; }
.footer { position: absolute !important; left: 18mm; right: 18mm; bottom: 8mm; display: flex; justify-content: space-between; align-items: center; color: var(--subtle); font-size: 8pt; border-top: 1px solid var(--line); padding-top: 3mm; }
.footer-left { display: flex; align-items: center; gap: 3mm; }
.sep { width: 1px; height: 3mm; background: var(--line); display: inline-block; }
.logo-lg { max-height: 13mm; max-width: 60mm; object-fit: contain; }
.logo-sm { max-height: 4.5mm; max-width: 22mm; object-fit: contain; opacity: 0.85; }
.wordmark { display: inline-flex; align-items: center; gap: 2.5mm; font-weight: 600; letter-spacing: -0.01em; }
.wordmark-lg { font-size: 16pt; }
.wordmark-sm { font-size: 8pt; gap: 1.5mm; color: var(--muted); }
.monogram { display: inline-grid; place-items: center; width: 1.6em; height: 1.6em; border-radius: 0.4em; background: var(--accent); color: #fff; font-weight: 700; font-size: 0.9em; }
.wordmark-sm .monogram { border-radius: 0.3em; }
.pill { font-size: 7.5pt; letter-spacing: 0.18em; padding: 1.6mm 3.2mm; border: 1px solid var(--accent-line); border-radius: 99px; color: var(--accent-text); background: var(--accent-soft); }
.eyebrow { font-size: 8pt; letter-spacing: 0.18em; color: var(--accent-text); }
h1 { font-size: 38pt; line-height: 1.05; letter-spacing: -0.03em; margin: 4mm 0 4mm; font-weight: 700; max-width: 150mm; }
h2 { font-size: 22pt; line-height: 1.15; letter-spacing: -0.02em; margin: 2.5mm 0 0; font-weight: 600; max-width: 230mm; }
.h2-small { font-size: 15pt; }
.cover-top { display: flex; justify-content: space-between; align-items: center; }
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
