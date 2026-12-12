import type { Priority, TestKind } from '~/lib/ai-schemas';
import { isLiveRisk, LEVEL_RANK } from '~/lib/risk/risk-matrix';
import { normalize, similarity } from '~/lib/spec-diff';
import type { RiskLevel, RiskStatus } from '~/schemas/risks';
import type { TestPriority } from '~/schemas/tests';

/**
 * Test cases (test-plan spec §3.1): what code decides about them. Codes,
 * default priorities, the per-item cap after the model, which criterion a
 * case belongs to after the item's criteria were edited, and which expected
 * results are too vague to verify. Pure: no I/O, no AI.
 */

/**
 * `count` codes from `first`: `formatCodes('TC', 41, 3, 3)` → TC-041, TC-042, TC-043.
 * Numbers are padded to `width` and simply grow past it (TC-1000).
 */
export function formatCodes(prefix: string, first: number, count: number, width: number): string[] {
  return Array.from({ length: count }, (_, i) => `${prefix}-${String(first + i).padStart(width, '0')}`);
}

const ITEM_WIDE: readonly TestKind[] = ['MAIN', 'PERMISSION', 'NON_FUNCTIONAL'];
const LOWER: Record<TestPriority, TestPriority> = { HIGH: 'MEDIUM', MEDIUM: 'LOW', LOW: 'LOW' };
const BY_ITEM: Record<Priority, TestPriority> = { MUST: 'HIGH', SHOULD: 'MEDIUM', COULD: 'LOW' };

/** Risk levels that make an item's cases high priority (risk-based testing). */
const RAISING_LEVELS: readonly RiskLevel[] = ['HIGH', 'CRITICAL'];

/**
 * The highest level among the open (`OPEN`, `MITIGATING`) risks tied to an
 * item, through `Risk.relatedItemIds` or a `RiskAction`; null when none is open.
 */
export function tiedRiskLevel(risks: { status: RiskStatus; level: RiskLevel }[]): RiskLevel | null {
  let best: RiskLevel | null = null;
  for (const risk of risks) {
    if (!isLiveRisk(risk.status)) continue;
    if (!best || LEVEL_RANK[risk.level] > LEVEL_RANK[best]) best = risk.level;
  }
  return best;
}

/**
 * A new case's priority (test-plan spec §3.1): from the item's priority and
 * the case's kind, `EDGE` / `ERROR` one step lower. When the item is tied to
 * an open High or Critical risk (`riskLevel`, see `tiedRiskLevel`), main,
 * permission and non-functional cases become `HIGH` and edge / error cases
 * at least `MEDIUM`. Applied when cases are created only.
 */
export function defaultPriority(
  itemPriority: Priority,
  kind: TestKind,
  riskLevel: RiskLevel | null,
): TestPriority {
  const itemWide = ITEM_WIDE.includes(kind);
  const base = itemWide ? BY_ITEM[itemPriority] : LOWER[BY_ITEM[itemPriority]];
  if (!riskLevel || !RAISING_LEVELS.includes(riskLevel)) return base;
  if (itemWide) return 'HIGH';
  return base === 'LOW' ? 'MEDIUM' : base;
}

/** Extra cases one item keeps after the model (test-plan spec §3.1, rule 5); `MAIN` cases are never clipped. */
export const CASE_LIMITS = { edgeOrError: 3, permission: 2, nonFunctional: 2 } as const;

/** At most this many `E2E` cases per item (checked, not clipped: test-plan spec §6.2). */
export const MAX_E2E_PER_ITEM = 2;

function limitGroup(kind: TestKind): keyof typeof CASE_LIMITS | null {
  if (kind === 'EDGE' || kind === 'ERROR') return 'edgeOrError';
  if (kind === 'PERMISSION') return 'permission';
  if (kind === 'NON_FUNCTIONAL') return 'nonFunctional';
  return null;
}

/**
 * One item's cases cut to `criteria + 3 EDGE/ERROR + 2 PERMISSION + 2
 * NON_FUNCTIONAL`: extras are dropped in output order, and every `MAIN` case
 * is kept, so "one `MAIN` per criterion" holds even for 12 criteria.
 */
export function clipCases<T extends { kind: TestKind }>(cases: T[]): T[] {
  const used: Record<keyof typeof CASE_LIMITS, number> = { edgeOrError: 0, permission: 0, nonFunctional: 0 };
  return cases.filter((c) => {
    const group = limitGroup(c.kind);
    if (!group) return true;
    used[group]++;
    return used[group] <= CASE_LIMITS[group];
  });
}

type CriterionLink = { itemId: string; criterionIndex: number | null };

/**
 * New draft cases minus the `MAIN` ones whose criterion already has a `MAIN`
 * case in `existing` (reviewed or written by hand since the job started), so
 * one `MAIN` per criterion holds (test-plan spec §3.1).
 */
export function withoutTakenMains<T extends CriterionLink & { kind: TestKind }>(rows: T[], existing: CriterionLink[]): T[] {
  const taken = new Set(existing.flatMap((c) => (c.criterionIndex === null ? [] : [`${c.itemId}:${c.criterionIndex}`])));
  return rows.filter((r) => !(r.kind === 'MAIN' && r.criterionIndex !== null && taken.has(`${r.itemId}:${r.criterionIndex}`)));
}

/** 0-based indexes of an item's criteria that no case checks. */
export function criteriaWithoutCase(
  criteriaCount: number,
  cases: { criterionIndex: number | null }[],
): number[] {
  const checked = new Set(cases.map((c) => c.criterionIndex));
  return Array.from({ length: criteriaCount }, (_, i) => i).filter((i) => !checked.has(i));
}

/** A best match at or above this similarity re-attaches a case to a reworded criterion. */
export const RELINK_THRESHOLD = 0.5;

export const RELINK_NOTES = { reworded: 'Criterion reworded', removed: 'Criterion removed' } as const;

export type RelinkCase = { id: string; criterionIndex: number | null; criterionText: string };

/**
 * A case whose link changed. `reviewNote` set means the case must be flagged
 * `needsReview` with that note; null means it only moved (same text).
 */
export type Relink = {
  id: string;
  criterionIndex: number | null;
  criterionText: string;
  reviewNote: string | null;
};

const NOTE_QUOTE_MAX = 120;
const quote = (text: string) =>
  text.length > NOTE_QUOTE_MAX ? `${text.slice(0, NOTE_QUOTE_MAX - 1)}…` : text;

/**
 * Re-attaches cases after an item's criteria changed (edit, reorder, merge;
 * test-plan spec §3.1). Each linked case is matched by its stored text
 * (`before[criterionIndex]` when it has none): the same text → its new index;
 * else the most similar criterion when `similarity()` ≥ 0.5 → that index,
 * flagged "Criterion reworded"; else no criterion, flagged "Criterion
 * removed". Item-wide cases are left alone, nothing is deleted. Returns only
 * the cases that changed. A merge passes the combined criteria, already cut
 * at 12, as `after`, and the criteria it cut as `cut`: a case whose criterion
 * was cut loses its link and is flagged removed, never re-attached to a
 * similar criterion that stayed.
 */
export function relinkCriteria(
  before: string[],
  after: string[],
  cases: RelinkCase[],
  cut: string[] = [],
): Relink[] {
  const exact = new Map<string, number[]>();
  after.forEach((text, i) => {
    const key = normalize(text);
    exact.set(key, [...(exact.get(key) ?? []), i]);
  });
  const dropped = new Set(cut.map(normalize));
  const changes: Relink[] = [];
  for (const c of cases) {
    if (c.criterionIndex === null) continue;
    const text = c.criterionText || before[c.criterionIndex] || '';
    const same = exact.get(normalize(text));
    if (text && same) {
      const index = same.includes(c.criterionIndex) ? c.criterionIndex : same[0]!;
      if (index !== c.criterionIndex || after[index] !== c.criterionText) {
        changes.push({ id: c.id, criterionIndex: index, criterionText: after[index]!, reviewNote: null });
      }
      continue;
    }
    let best = -1;
    let score = 0;
    if (text && !dropped.has(normalize(text))) {
      after.forEach((candidate, i) => {
        const s = similarity(text, candidate);
        if (s > score) {
          score = s;
          best = i;
        }
      });
    }
    if (best >= 0 && score >= RELINK_THRESHOLD) {
      changes.push({
        id: c.id,
        criterionIndex: best,
        criterionText: after[best]!,
        reviewNote: RELINK_NOTES.reworded,
      });
    } else {
      const note = text ? `${RELINK_NOTES.removed}: "${quote(text)}"` : RELINK_NOTES.removed;
      changes.push({ id: c.id, criterionIndex: null, criterionText: '', reviewNote: note });
    }
  }
  return changes;
}

/** An expected result must be observable (test-plan spec §6.2): no shorter than this. */
export const MIN_EXPECTED_LENGTH = 12;

const VAGUE = [
  'works correctly',
  'work correctly',
  'works as expected',
  'as expected',
  'as intended',
  'fonctionne correctement',
  'fonctionnent correctement',
  'comme prevu',
  'comme attendu',
];

/** False for "works correctly", "as expected", "fonctionne correctement", "comme prévu"… and texts under 12 characters. */
export function isVerifiable(expected: string): boolean {
  const text = expected.trim();
  if (text.length < MIN_EXPECTED_LENGTH) return false;
  const words = ` ${normalize(text)} `;
  return !VAGUE.some((phrase) => words.includes(` ${phrase} `));
}
