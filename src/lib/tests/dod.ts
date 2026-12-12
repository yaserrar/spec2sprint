/**
 * The project's Definition of Done (test-plan spec §3.2): a team-wide
 * commitment, stored on the project. Null means the defaults, so later
 * changes to the defaults reach projects that never edited theirs.
 */
export type DodEntry = { id: string; text: string };

export const DEFAULT_DOD: readonly DodEntry[] = [
  { id: 'dod-1', text: 'Code reviewed and merged' },
  { id: 'dod-2', text: 'Unit and API tests written and green in CI' },
  { id: 'dod-3', text: 'End-to-end tests updated for critical journeys' },
  { id: 'dod-4', text: 'Every acceptance criterion verified (its test cases passed)' },
  { id: 'dod-5', text: 'No open blocker or critical bug' },
  { id: 'dod-6', text: 'Security and accessibility checks done' },
  { id: 'dod-7', text: 'Deployed to staging' },
  { id: 'dod-8', text: 'Accepted by the product owner' },
  { id: 'dod-9', text: 'Documentation and changelog updated' },
];

/** The list in force: the project's own, or the defaults while it's null. */
export function dodOrDefaults(own: DodEntry[] | null): DodEntry[] {
  return own ? own : DEFAULT_DOD.map((entry) => ({ ...entry }));
}

const ID = /^dod-(\d+)$/;

/**
 * What to store after an edit: null for "Reset to defaults", else the
 * entries in the given order. An entry keeps its id when it names one of the
 * current list (a rename or a move); a new entry, or a repeated or unknown
 * id, gets `dod-<n>` after the highest number in use.
 */
export function applyDodEdit(
  current: DodEntry[],
  input: { id?: string; text: string }[] | null,
): DodEntry[] | null {
  if (input === null) return null;
  const known = new Set(current.map((entry) => entry.id));
  let next = Math.max(0, ...current.map((entry) => Number(ID.exec(entry.id)?.[1] ?? 0))) + 1;
  const used = new Set<string>();
  return input.map((entry) => {
    const text = entry.text.trim();
    if (entry.id && known.has(entry.id) && !used.has(entry.id)) {
      used.add(entry.id);
      return { id: entry.id, text };
    }
    return { id: `dod-${next++}`, text };
  });
}
