import type { ExtractedRequirement } from './ai-schemas';
import { similarity } from './spec-diff';

/**
 * Long specs are read page range by page range (spec §3.1); this merges the
 * results. Same code = same requirement (pages combined, longest text kept).
 * Requirements without a code are folded together when nearly identical
 * (cut by a range boundary), then numbered REQ-001… without colliding with
 * the spec's own codes.
 */
const cleanModule = (m: string) => m.replace(/^\s*(?:chapter|section)?\s*[\d.]+\s*[-–:.)]?\s*/i, '').trim() || 'General';

export function mergeExtracted(chunks: ExtractedRequirement[][], pageCount: number) {
  const merged: (ExtractedRequirement & { code: string | null })[] = [];
  const byCode = new Map<string, ExtractedRequirement>();
  for (const r of chunks.flat()) {
    const pages = [...new Set(r.sourcePages.filter((p) => p >= 1 && p <= pageCount))].sort((a, b) => a - b);
    const item = { ...r, code: r.code?.trim() || null, module: cleanModule(r.module), title: r.title.trim(), text: r.text.trim(), sourcePages: pages };
    if (item.code) {
      const key = item.code.toUpperCase();
      const seen = byCode.get(key);
      if (seen) {
        seen.sourcePages = [...new Set([...seen.sourcePages, ...pages])].sort((a, b) => a - b);
        if (item.text.length > seen.text.length) seen.text = item.text;
        continue;
      }
      byCode.set(key, item);
      merged.push(item);
      continue;
    }
    // No code: fold near-duplicates (a requirement cut by a page range boundary).
    const twin = merged.find((m) => !m.code && m.module === item.module && similarity(`${m.title} ${m.text}`, `${item.title} ${item.text}`) >= 0.85);
    if (twin) {
      twin.sourcePages = [...new Set([...twin.sourcePages, ...pages])].sort((a, b) => a - b);
      continue;
    }
    merged.push(item);
  }
  let n = 0;
  const taken = new Set(merged.flatMap((m) => (m.code ? [m.code.toUpperCase()] : [])));
  const next = () => {
    let code: string;
    do code = `REQ-${String(++n).padStart(3, '0')}`;
    while (taken.has(code));
    taken.add(code);
    return code;
  };
  return merged.map((m) => ({ ...m, code: m.code ?? next() }));
}

