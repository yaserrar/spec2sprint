/**
 * The landscape A4 page frame shared by every printed document (sprint
 * reports, the risk map): fonts, page size, the dark background with the
 * accent glow, the brand (logo or name) and the footer with the page number.
 * Pure: every text is escaped here or by the caller (test-plan spec §4).
 */

/** Base64 woff2 files. */
export type FrameFonts = { inter400: string; inter500: string; inter600: string; inter700: string; mono400: string; mono500: string };

/** Who the document is for: the project's name, colour (#rrggbb) and logo (a data URL, or null for its name). */
export type FrameBrand = { projectName: string; accent: string; logo: string | null };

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

/** Free text as escaped paragraphs: a blank line starts a new one, a line break stays. */
export const paragraphs = (text: string) =>
  text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`)
    .join('');

/** Two digits: page numbers, sprint numbers. */
export const pad = (n: number) => String(n).padStart(2, '0');

/** The logo, or a monogram and the project's name. */
export function brand(b: Pick<FrameBrand, 'projectName' | 'logo'>, size: 'lg' | 'sm') {
  if (b.logo) return `<img class="logo logo-${size}" src="${b.logo}" alt="${esc(b.projectName)}">`;
  const initial = esc(b.projectName.trim().charAt(0).toUpperCase() || '·');
  return `<span class="wordmark wordmark-${size}"><span class="monogram">${initial}</span>${esc(b.projectName)}</span>`;
}

/** One page: the glow, the body, and a footer with the brand, the document's label and "n / total". */
export function framePage(b: FrameBrand & { footerLabel: string }, body: string, n: number, total: number, extraClass = '') {
  return `<section class="page ${extraClass}">
  <div class="glow"></div>
  ${body}
  <footer class="footer">
    <div class="footer-left">${brand(b, 'sm')}<span class="sep"></span><span>${esc(b.footerLabel)}</span></div>
    <div class="footer-right mono">${pad(n)} / ${pad(total)}</div>
  </footer>
</section>`;
}

/** The whole document: the pages, with the frame's styles followed by the document's own. */
export function frameDocument(input: { language: string; title: string; styles: string; pages: string }) {
  return `<!doctype html>
<html lang="${input.language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=1123">
<title>${esc(input.title)}</title>
<style>${input.styles}</style>
</head>
<body>
${input.pages}
</body>
</html>`;
}

/** Fonts, page size, colours, the page, its glow and footer, the brand, eyebrows and headings. */
export function frameStyles(accent: string, fonts: FrameFonts) {
  const font = (family: string, weight: number, data: string) => `@font-face{font-family:'${family}';font-weight:${weight};font-style:normal;src:url(data:font/woff2;base64,${data}) format('woff2');}`;
  return `
${font('Inter', 400, fonts.inter400)}${font('Inter', 500, fonts.inter500)}${font('Inter', 600, fonts.inter600)}${font('Inter', 700, fonts.inter700)}
${font('Geist Mono', 400, fonts.mono400)}${font('Geist Mono', 500, fonts.mono500)}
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
`;
}
