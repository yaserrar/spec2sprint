import 'server-only';

/**
 * Reads spec PDFs on the server with pdf.js (legacy build, Node): the page
 * count at upload, and the text of each page for the offline provider.
 */
type TextItem = { str: string; transform: number[]; hasEOL?: boolean };

async function open(data: Uint8Array) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  // A copy: pdf.js transfers the buffer it gets.
  const task = pdfjs.getDocument({ data: new Uint8Array(data), useSystemFonts: true, verbosity: 0 });
  return { doc: await task.promise, close: () => task.destroy() };
}

export async function pdfPageCount(data: Uint8Array): Promise<number> {
  const { doc, close } = await open(data);
  try {
    return doc.numPages;
  } finally {
    await close();
  }
}

/** The text of every page, as lines (items grouped by their vertical position). */
export async function pdfPagesText(data: Uint8Array): Promise<string[][]> {
  const { doc, close } = await open(data);
  try {
    const pages: string[][] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const lines: { y: number; parts: { x: number; str: string }[] }[] = [];
      for (const raw of content.items as TextItem[]) {
        if (!('str' in raw) || !raw.str.trim()) continue;
        const x = raw.transform[4] ?? 0;
        const y = Math.round(raw.transform[5] ?? 0);
        const line = lines.find((l) => Math.abs(l.y - y) <= 2);
        if (line) line.parts.push({ x, str: raw.str });
        else lines.push({ y, parts: [{ x, str: raw.str }] });
      }
      lines.sort((a, b) => b.y - a.y);
      pages.push(lines.map((l) => l.parts.sort((a, b) => a.x - b.x).map((p) => p.str).join(' ').replace(/\s+/g, ' ').trim()));
      page.cleanup();
    }
    return pages;
  } finally {
    await close();
  }
}
