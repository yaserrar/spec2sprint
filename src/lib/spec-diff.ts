/**
 * Spec v1 ↔ v2 (spec §3.8): match the requirements of two versions, then
 * classify them as added, removed, changed or unchanged. Matching uses the
 * spec's own code first (F-10 stays F-10), then text similarity for
 * requirements whose codes were generated (REQ-001…) or renumbered.
 */
export type DiffRequirement = { id: string; code: string; title: string; text: string; type: string; module: string };

export type ChangeKind = 'ADDED' | 'REMOVED' | 'CHANGED' | 'UNCHANGED';

export type RequirementChange = {
  kind: ChangeKind;
  /** The v1 requirement (null when added). */
  beforeId: string | null;
  /** The v2 requirement (null when removed). */
  afterId: string | null;
  /** How they were paired. */
  matchedBy: 'CODE' | 'TEXT' | null;
  similarity: number | null;
};

/** Codes Spec2Sprint generated when the spec had none: they carry no meaning across versions. */
export const isGeneratedCode = (code: string) => /^REQ-\d+$/i.test(code);

const STOP = new Set(['the', 'a', 'an', 'of', 'to', 'and', 'or', 'in', 'on', 'for', 'is', 'are', 'be', 'by', 'with', 'le', 'la', 'les', 'de', 'des', 'du', 'et', 'un', 'une', 'est']);

export function normalize(text: string) {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function tokens(text: string) {
  return new Set(normalize(text).split(' ').filter((w) => w && !STOP.has(w)));
}

/** Jaccard similarity of the meaningful words of two texts (0–1). */
export function similarity(a: string, b: string): number {
  const x = tokens(a);
  const y = tokens(b);
  if (!x.size && !y.size) return 1;
  let common = 0;
  for (const w of x) if (y.has(w)) common++;
  return common / (x.size + y.size - common);
}

const MATCH_THRESHOLD = 0.5;
const full = (r: DiffRequirement) => `${r.title} ${r.text}`;

export function diffRequirements(before: DiffRequirement[], after: DiffRequirement[]): RequirementChange[] {
  const changes: RequirementChange[] = [];
  const pairs: { b: DiffRequirement; a: DiffRequirement; by: 'CODE' | 'TEXT'; sim: number }[] = [];
  const usedBefore = new Set<string>();
  const usedAfter = new Set<string>();

  // 1. Same meaningful code.
  const beforeByCode = new Map(before.filter((r) => !isGeneratedCode(r.code)).map((r) => [r.code.toUpperCase(), r]));
  for (const a of after) {
    if (isGeneratedCode(a.code)) continue;
    const b = beforeByCode.get(a.code.toUpperCase());
    if (b && !usedBefore.has(b.id)) {
      pairs.push({ b, a, by: 'CODE', sim: similarity(full(b), full(a)) });
      usedBefore.add(b.id);
      usedAfter.add(a.id);
    }
  }

  // 2. Most similar text, best pairs first (deterministic tie-breaks).
  const candidates: { b: DiffRequirement; a: DiffRequirement; sim: number }[] = [];
  for (const b of before) {
    if (usedBefore.has(b.id)) continue;
    for (const a of after) {
      if (usedAfter.has(a.id)) continue;
      const sim = similarity(full(b), full(a));
      if (sim >= MATCH_THRESHOLD) candidates.push({ b, a, sim });
    }
  }
  candidates.sort((x, y) => y.sim - x.sim || x.b.code.localeCompare(y.b.code) || x.a.code.localeCompare(y.a.code));
  for (const c of candidates) {
    if (usedBefore.has(c.b.id) || usedAfter.has(c.a.id)) continue;
    pairs.push({ ...c, by: 'TEXT' });
    usedBefore.add(c.b.id);
    usedAfter.add(c.a.id);
  }

  for (const p of pairs) {
    const same = normalize(p.b.title) === normalize(p.a.title) && normalize(p.b.text) === normalize(p.a.text);
    changes.push({ kind: same ? 'UNCHANGED' : 'CHANGED', beforeId: p.b.id, afterId: p.a.id, matchedBy: p.by, similarity: round(p.sim) });
  }
  for (const b of before) if (!usedBefore.has(b.id)) changes.push({ kind: 'REMOVED', beforeId: b.id, afterId: null, matchedBy: null, similarity: null });
  for (const a of after) if (!usedAfter.has(a.id)) changes.push({ kind: 'ADDED', beforeId: null, afterId: a.id, matchedBy: null, similarity: null });

  // Stable order: the v2 order of the spec, removed ones where they were in v1.
  const afterPos = new Map(after.map((r, i) => [r.id, i]));
  const beforePos = new Map(before.map((r, i) => [r.id, i]));
  const pos = (c: RequirementChange) => (c.afterId ? afterPos.get(c.afterId)! : beforePos.get(c.beforeId!)! - 0.5);
  return changes.sort((x, y) => pos(x) - pos(y));
}

const round = (n: number) => Math.round(n * 100) / 100;

export type WordPart = { type: 'same' | 'add' | 'del'; text: string };

/** A word-level before/after diff (LCS), for showing what changed in a requirement. */
export function wordDiff(before: string, after: string): WordPart[] {
  const a = before.split(/(\s+)/).filter(Boolean);
  const b = after.split(/(\s+)/).filter(Boolean);
  if (a.length * b.length > 4_000_000) {
    return [
      { type: 'del', text: before },
      { type: 'add', text: after },
    ];
  }
  const dp: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  }
  const parts: WordPart[] = [];
  const push = (type: WordPart['type'], text: string) => {
    const last = parts[parts.length - 1];
    if (last && last.type === type) last.text += text;
    else parts.push({ type, text });
  };
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      push('same', a[i]!);
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) push('del', a[i++]!);
    else push('add', b[j++]!);
  }
  while (i < a.length) push('del', a[i++]!);
  while (j < b.length) push('add', b[j++]!);
  return parts;
}

/** One diff row as codes: the requirement's code in each version (null on the side it's missing from). */
export type CodeChange = { kind: ChangeKind; before: string | null; after: string | null };

/**
 * Re-maps requirement codes a risk or a test case cites through the diff rows
 * (test-plan spec §3.9): a code matching a row's `before` becomes its `after`,
 * all at once, so swapped generated codes (REQ-007 ↔ REQ-009, paired by text)
 * can't chain. A removed code is kept, never merged into a live one: when
 * another requirement now carries the same code (generated codes renumbered),
 * it's kept as `REQ-009 (v1)`, `previousVersion` naming the version it came
 * from. Returns the codes, those whose requirement changed (new code) and
 * those removed (as kept).
 */
export function remapCodes(
  codes: string[],
  changes: CodeChange[],
  previousVersion: number,
): { codes: string[]; changed: string[]; removed: string[] } {
  const byBefore = new Map<string, CodeChange>();
  for (const c of changes) {
    if (c.before && !byBefore.has(c.before.toUpperCase())) byBefore.set(c.before.toUpperCase(), c);
  }
  const live = new Set(changes.flatMap((c) => (c.after ? [c.after.toUpperCase()] : [])));
  const out: string[] = [];
  const changed: string[] = [];
  const removed: string[] = [];
  for (const code of codes) {
    const change = byBefore.get(code.toUpperCase());
    let next = change?.after ?? code;
    if (change?.kind === 'CHANGED') changed.push(next);
    if (change?.kind === 'REMOVED') {
      if (live.has(code.toUpperCase())) next = `${code} (v${previousVersion})`;
      removed.push(next);
    }
    if (!out.includes(next)) out.push(next);
  }
  return { codes: out, changed: [...new Set(changed)], removed: [...new Set(removed)] };
}
