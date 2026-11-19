/**
 * Sprint names and goals are written for the items a sprint holds. When the
 * plan changes, "sprint 7" may hold other work: a name only stays on its
 * sprint while the sprint still holds mostly the same items (spec §3.4).
 */
export type SavedSprintName = { name: string; goal: string; itemIds?: string[] };
export type SprintName = { name: string; goal: string };

/** Share of items a sprint must still share with its name's items (Jaccard). */
export const NAME_MATCH = 0.5;

export function overlap(a: string[], b: string[]): number {
  if (!a.length && !b.length) return 1;
  const left = new Set(a);
  const right = new Set(b);
  let both = 0;
  for (const id of left) if (right.has(id)) both++;
  return both / (left.size + right.size - both);
}

/** The names that still fit their sprint, and how many no longer do. */
export function matchNames(saved: Record<string, SavedSprintName>, sprints: { index: number; itemIds: string[] }[]) {
  const names: Record<number, SprintName> = {};
  let stale = 0;
  for (const [key, value] of Object.entries(saved)) {
    const sprint = sprints[Number(key)];
    if (sprint && value.itemIds && overlap(value.itemIds, sprint.itemIds) >= NAME_MATCH) names[sprint.index] = { name: value.name, goal: value.goal };
    else stale++;
  }
  return { names, stale };
}
