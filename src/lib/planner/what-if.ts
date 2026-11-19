import { planSprints, type Plan, type PlanInput, type PlanItem } from './planner';

/**
 * "Can we make this deadline?" (spec §3.5). Every option is computed by
 * re-running the planner, never guessed:
 *
 *   A. Add capacity: per role, the fewest extra people that bring the end
 *      date before the deadline (and, if no single role is enough, the
 *      fewest extra people in every role at once).
 *   B. Cut scope: the smallest set of "could", then "should" items to drop
 *      (never "must", never an item another item still needs).
 *   C. Move the date: the end date with the current team.
 */
export type CapacityOption = {
  /** null = one more person in every role. */
  role: string | null;
  extraPeople: number;
  endDate: string;
};

export type CutOption = { itemIds: string[]; points: number; endDate: string };

export type WhatIf = {
  deadline: string;
  endDate: string;
  met: boolean;
  addCapacity: CapacityOption[];
  cutScope: CutOption | null;
  /** Why cutting scope can't make it (only must items left, or dependencies). */
  cutScopeBlocked: string | null;
};

const MAX_EXTRA_PEOPLE = 5;

const endOf = (input: PlanInput): Plan | null => {
  const plan = planSprints(input);
  return plan.ok ? plan : null;
};

export function whatIf(input: PlanInput): WhatIf | null {
  const deadline = input.config.deadline;
  if (!deadline) return null;
  const base = endOf(input);
  if (!base) return null;
  const result: WhatIf = { deadline, endDate: base.endDate, met: base.endDate <= deadline, addCapacity: [], cutScope: null, cutScopeBlocked: null };
  if (result.met) return result;

  // A. More people.
  const usedRoles = [...new Set(input.items.map((i) => i.role))].sort();
  for (const role of usedRoles) {
    for (let k = 1; k <= MAX_EXTRA_PEOPLE; k++) {
      const plan = endOf({ ...input, roles: input.roles.map((r) => (r.role === role ? { ...r, people: r.people + k } : r)) });
      if (plan && plan.endDate <= deadline) {
        result.addCapacity.push({ role, extraPeople: k, endDate: plan.endDate });
        break;
      }
    }
  }
  if (!result.addCapacity.length) {
    for (let k = 1; k <= MAX_EXTRA_PEOPLE; k++) {
      const plan = endOf({ ...input, roles: input.roles.map((r) => (usedRoles.includes(r.role) ? { ...r, people: r.people + k } : r)) });
      if (plan && plan.endDate <= deadline) {
        result.addCapacity.push({ role: null, extraPeople: k, endDate: plan.endDate });
        break;
      }
    }
  }
  result.addCapacity.sort((a, b) => a.extraPeople - b.extraPeople || a.endDate.localeCompare(b.endDate) || (a.role ?? '').localeCompare(b.role ?? ''));

  // B. Less scope.
  const cut = cutScope(input, deadline);
  if ('blocked' in cut) result.cutScopeBlocked = cut.blocked;
  else result.cutScope = cut;
  return result;
}

const withoutItems = (input: PlanInput, removed: ReadonlySet<string>): PlanInput => ({
  ...input,
  items: input.items.filter((i) => !removed.has(i.id)).map((i) => ({ ...i, dependsOn: i.dependsOn.filter((d) => !removed.has(d)) })),
});

function cutScope(input: PlanInput, deadline: string): CutOption | { blocked: string } {
  const candidates = input.items
    .filter((i) => i.priority !== 'MUST')
    .sort((a, b) => rankOf(b) - rankOf(a) || b.points - a.points || a.epicOrder - b.epicOrder || a.position - b.position || a.id.localeCompare(b.id));
  if (!candidates.length) return { blocked: 'Every item is a must: there is nothing to cut.' };

  const removed = new Set<string>();
  const neededBy = (id: string) => input.items.some((i) => !removed.has(i.id) && i.dependsOn.includes(id));
  let plan = endOf(input);

  // Greedy: drop the least important, biggest items first until the plan fits.
  for (let pass = 0; pass < candidates.length && !(plan && plan.endDate <= deadline); pass++) {
    const next = candidates.find((c) => !removed.has(c.id) && !neededBy(c.id));
    if (!next) break;
    removed.add(next.id);
    plan = endOf(withoutItems(input, removed));
  }
  if (!plan || plan.endDate > deadline) {
    return { blocked: 'Even without every could and should item that nothing depends on, the plan ends after the deadline.' };
  }

  // Then put back what isn't needed to fit, most important first.
  const dropped = candidates.filter((c) => removed.has(c.id)).reverse();
  for (const item of dropped) {
    removed.delete(item.id);
    const trial = endOf(withoutItems(input, removed));
    if (!trial || trial.endDate > deadline) removed.add(item.id);
    else plan = trial;
  }

  const items = input.items.filter((i) => removed.has(i.id));
  return { itemIds: items.map((i) => i.id), points: items.reduce((n, i) => n + i.points, 0), endDate: plan.endDate };
}

const rankOf = (i: PlanItem) => (i.priority === 'COULD' ? 2 : i.priority === 'SHOULD' ? 1 : 0);
