import { addDays, lastWorkingDayOnOrBefore, workingDaysBetween, type IsoDate } from './dates';

/**
 * The sprint planner (spec §3.4): plain code, no AI, no I/O. The same input
 * always gives the same plan, so it can be tested, explained and trusted.
 *
 *   1. Validate: no dependency cycle, every role has people, no item bigger
 *      than one sprint of its role.
 *   2. Order the items topologically; ties go to priority (must → should →
 *      could), then epic order, then bigger items first. An item inherits
 *      the highest priority of the items waiting on it, so a "could" that a
 *      "must" needs isn't scheduled last.
 *   3. Fill sprints one by one: an item goes in when all its dependencies
 *      sit in earlier sprints and its role still has room.
 *   4. Items moved by hand (pinned) stay where they were put; the plan warns
 *      when that breaks a dependency or overloads a role.
 *
 * A role can help others (`alsoDoes`, e.g. a full-stack developer taking
 * backend and mobile work): an item goes to its own role first, and to a
 * helping role only when its own role is full that sprint.
 */
export const PRIORITIES = ['MUST', 'SHOULD', 'COULD'] as const;
export type Priority = (typeof PRIORITIES)[number];

export type PlanItem = {
  id: string;
  title: string;
  points: number;
  role: string;
  priority: Priority;
  /** Order of the item's epic in the backlog. */
  epicOrder: number;
  /** Order of the item inside its epic. */
  position: number;
  /** Ids of the items it waits for. Unknown ids are ignored. */
  dependsOn: string[];
  /** Moved here by hand (0-based sprint index). */
  pinnedSprint?: number | null;
};

export type PlanRole = {
  role: string;
  people: number;
  velocity: number;
  /** Other roles' items this role picks up when their own role is full. */
  alsoDoes?: string[];
};

export type PlanConfig = {
  sprintWeeks: number;
  startDate: IsoDate;
  /** 0–1: share of the time spent on planned work (meetings, reviews and bugs take the rest). */
  focusFactor: number;
  nonWorkingDays: IsoDate[];
  deadline?: IsoDate | null;
};

export type PlanInput = { items: PlanItem[]; roles: PlanRole[]; config: PlanConfig };

export type RoleLoad = { used: number; capacity: number };

export type SprintPlan = {
  index: number;
  start: IsoDate;
  end: IsoDate;
  workingDays: number;
  itemIds: string[];
  load: Record<string, RoleLoad>;
};

export type PlanWarning =
  | { kind: 'OVERLOADED'; sprint: number; role: string; used: number; capacity: number; message: string }
  | { kind: 'PIN_BEFORE_DEPENDENCY'; itemId: string; dependencyId: string; sprint: number; message: string }
  | { kind: 'IDLE_ROLE'; role: string; utilization: number; message: string }
  | { kind: 'LONG_CHAIN'; itemIds: string[]; message: string };

export type PlanError =
  | { kind: 'NO_ITEMS'; message: string }
  | { kind: 'CYCLE'; itemIds: string[]; message: string }
  | { kind: 'NO_PEOPLE'; role: string; itemIds: string[]; message: string }
  | { kind: 'TOO_BIG'; itemId: string; role: string; points: number; capacity: number; message: string };

export type Plan = {
  ok: true;
  sprints: SprintPlan[];
  /** Item id → sprint index. */
  placement: Record<string, number>;
  /** Item id → the helping role that does it, when not its own role. */
  helpedBy: Record<string, string>;
  startDate: IsoDate;
  endDate: IsoDate;
  totalPoints: number;
  /** Team capacity per sprint (a full sprint, no days off), by role and in total. */
  capacityPerSprint: Record<string, number>;
  teamVelocity: number;
  /** The longest chain of dependent items: it needs at least this many sprints. */
  criticalPath: string[];
  warnings: PlanWarning[];
  deadline: { date: IsoDate; met: boolean; daysLate: number } | null;
};

export type PlanFailure = { ok: false; errors: PlanError[] };
export type PlanResult = Plan | PlanFailure;

const RANK: Record<Priority, number> = { MUST: 0, SHOULD: 1, COULD: 2 };
const MAX_SPRINTS = 400;

/** Points a role delivers in a sprint with this many working days. */
export function roleCapacity(role: PlanRole, config: PlanConfig, workingDays = config.sprintWeeks * 5) {
  const nominal = config.sprintWeeks * 5;
  return Math.floor(role.people * role.velocity * config.focusFactor * (workingDays / nominal));
}

function teamOf(roles: PlanRole[]) {
  const map = new Map<string, PlanRole>();
  for (const r of roles) if (r.people > 0 && r.velocity > 0) map.set(r.role, r);
  return map;
}

/** Roles that can do an item of `role`: the role itself first, then the roles that help with it (by name). */
function rolesFor(role: string, team: Map<string, PlanRole>): string[] {
  const helpers = [...team.values()]
    .filter((r) => r.role !== role && r.alsoDoes?.includes(role))
    .map((r) => r.role)
    .sort();
  return team.has(role) ? [role, ...helpers] : helpers;
}

/** Dependencies limited to items in the plan, without duplicates or self-references. */
function cleanDeps(items: PlanItem[]) {
  const ids = new Set(items.map((i) => i.id));
  return new Map(items.map((i) => [i.id, [...new Set(i.dependsOn)].filter((d) => d !== i.id && ids.has(d)).sort()]));
}

/** A cycle among `ids` (the nodes Kahn's algorithm couldn't order), for the error message. */
function findCycle(ids: string[], deps: Map<string, string[]>): string[] {
  const left = new Set(ids);
  const start = [...left].sort()[0]!;
  const path: string[] = [];
  const seen = new Map<string, number>();
  let node = start;
  while (!seen.has(node)) {
    seen.set(node, path.length);
    path.push(node);
    node = (deps.get(node) ?? []).find((d) => left.has(d)) ?? start;
  }
  return path.slice(seen.get(node));
}

/**
 * Topological order with deterministic tie-breaks. Returns null (with the
 * cycle) when the dependencies loop.
 */
export function orderItems(items: PlanItem[], deps = cleanDeps(items)): { order: PlanItem[] } | { cycle: string[] } {
  const byId = new Map(items.map((i) => [i.id, i]));
  const dependents = new Map<string, string[]>(items.map((i) => [i.id, []]));
  for (const [id, ds] of deps) for (const d of ds) dependents.get(d)!.push(id);

  // Priority inheritance: an item is as urgent as the most urgent item waiting on it.
  const rank = new Map<string, number>();
  const visiting = new Set<string>();
  const effective = (id: string): number => {
    const known = rank.get(id);
    if (known !== undefined) return known;
    if (visiting.has(id)) return RANK[byId.get(id)!.priority];
    visiting.add(id);
    let r = RANK[byId.get(id)!.priority];
    for (const w of dependents.get(id)!) r = Math.min(r, effective(w));
    visiting.delete(id);
    rank.set(id, r);
    return r;
  };
  for (const i of items) effective(i.id);

  const compare = (a: PlanItem, b: PlanItem) =>
    rank.get(a.id)! - rank.get(b.id)! ||
    a.epicOrder - b.epicOrder ||
    b.points - a.points ||
    a.position - b.position ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

  const waiting = new Map(items.map((i) => [i.id, deps.get(i.id)!.length]));
  const ready = items.filter((i) => waiting.get(i.id) === 0).sort(compare);
  const order: PlanItem[] = [];
  while (ready.length) {
    const next = ready.shift()!;
    order.push(next);
    for (const w of dependents.get(next.id)!) {
      const n = waiting.get(w)! - 1;
      waiting.set(w, n);
      if (n === 0) {
        ready.push(byId.get(w)!);
        ready.sort(compare);
      }
    }
  }
  if (order.length < items.length) {
    const left = items.filter((i) => !order.includes(i)).map((i) => i.id);
    return { cycle: findCycle(left, deps) };
  }
  return { order };
}

/** The longest chain of dependent items (by count, then points). */
export function criticalPath(items: PlanItem[], deps = cleanDeps(items)): string[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const memo = new Map<string, { len: number; points: number; chain: string[] }>();
  const visit = (id: string, stack: Set<string>): { len: number; points: number; chain: string[] } => {
    const hit = memo.get(id);
    if (hit) return hit;
    if (stack.has(id)) return { len: 0, points: 0, chain: [] };
    stack.add(id);
    let best = { len: 0, points: 0, chain: [] as string[] };
    for (const d of deps.get(id) ?? []) {
      const r = visit(d, stack);
      if (r.len > best.len || (r.len === best.len && r.points > best.points)) best = r;
    }
    stack.delete(id);
    const own = { len: best.len + 1, points: best.points + byId.get(id)!.points, chain: [...best.chain, id] };
    memo.set(id, own);
    return own;
  };
  let longest = { len: 0, points: 0, chain: [] as string[] };
  for (const i of [...items].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const r = visit(i.id, new Set());
    if (r.len > longest.len || (r.len === longest.len && r.points > longest.points)) longest = r;
  }
  return longest.chain;
}

function validate(input: PlanInput, deps: Map<string, string[]>): PlanError[] {
  const errors: PlanError[] = [];
  if (!input.items.length) return [{ kind: 'NO_ITEMS', message: 'The backlog has no items to plan.' }];
  const team = teamOf(input.roles);

  const missing = new Map<string, string[]>();
  for (const item of input.items) {
    if (!rolesFor(item.role, team).length) missing.set(item.role, [...(missing.get(item.role) ?? []), item.id]);
  }
  for (const [role, itemIds] of [...missing].sort(([a], [b]) => a.localeCompare(b))) {
    errors.push({
      kind: 'NO_PEOPLE',
      role,
      itemIds,
      message: `No one on the team does ${role} work, and ${itemIds.length} item${itemIds.length === 1 ? ' needs' : 's need'} it. Add the role to the team, or reassign the items.`,
    });
  }

  for (const item of input.items) {
    const able = rolesFor(item.role, team);
    if (!able.length) continue;
    const capacity = Math.max(...able.map((r) => roleCapacity(team.get(r)!, input.config)));
    if (item.points > capacity) {
      errors.push({
        kind: 'TOO_BIG',
        itemId: item.id,
        role: item.role,
        points: item.points,
        capacity,
        message: `“${item.title}” (${item.points} points) is bigger than one sprint of ${item.role} work (${capacity} points). Split it, or raise the ${item.role} velocity in Team.`,
      });
    }
  }

  const ordered = orderItems(input.items, deps);
  if ('cycle' in ordered) {
    const titles = new Map(input.items.map((i) => [i.id, i.title]));
    errors.push({
      kind: 'CYCLE',
      itemIds: ordered.cycle,
      message: `These items wait for each other: ${ordered.cycle.map((id) => `“${titles.get(id)}”`).join(' → ')} → back to the first. Remove one dependency.`,
    });
  }
  return errors;
}

export function planSprints(input: PlanInput): PlanResult {
  const { items, config } = input;
  const deps = cleanDeps(items);
  const errors = validate(input, deps);
  if (errors.length) return { ok: false, errors };

  const team = teamOf(input.roles);
  const roles = [...team.keys()].sort();
  const nonWorking = new Set(config.nonWorkingDays);
  const ordered = orderItems(items, deps);
  if ('cycle' in ordered) return { ok: false, errors }; // unreachable: validated above
  const byId = new Map(items.map((i) => [i.id, i]));

  const sprints: SprintPlan[] = [];
  const sprintAt = (index: number): SprintPlan => {
    while (sprints.length <= index) {
      const i = sprints.length;
      const start = addDays(config.startDate, i * config.sprintWeeks * 7);
      const end = addDays(start, config.sprintWeeks * 7 - 1);
      const workingDays = workingDaysBetween(start, end, nonWorking);
      const load: Record<string, RoleLoad> = {};
      for (const role of roles) load[role] = { used: 0, capacity: roleCapacity(team.get(role)!, config, workingDays) };
      sprints.push({ index: i, start, end, workingDays, itemIds: [], load });
    }
    return sprints[index]!;
  };

  const placement: Record<string, number> = {};
  const helpedBy: Record<string, string> = {};
  const able = new Map(items.map((i) => [i.id, rolesFor(i.role, team)]));
  /** The first role with room for the item in this sprint, if any. */
  const roomFor = (item: PlanItem, sprint: SprintPlan) =>
    able.get(item.id)!.find((r) => sprint.load[r]!.used + item.points <= sprint.load[r]!.capacity);
  const put = (item: PlanItem, index: number, role: string) => {
    const sprint = sprintAt(index);
    sprint.itemIds.push(item.id);
    sprint.load[role]!.used += item.points;
    placement[item.id] = index;
    if (role !== item.role) helpedBy[item.id] = role;
  };

  // Items moved by hand stay where they were put.
  const pinned = ordered.order.filter((i) => i.pinnedSprint !== null && i.pinnedSprint !== undefined && i.pinnedSprint >= 0);
  for (const item of pinned) {
    const index = Math.min(item.pinnedSprint!, MAX_SPRINTS - 1);
    put(item, index, roomFor(item, sprintAt(index)) ?? able.get(item.id)![0]!);
  }

  let remaining = ordered.order.filter((i) => placement[i.id] === undefined);
  for (let s = 0; remaining.length && s < MAX_SPRINTS; s++) {
    const sprint = sprintAt(s);
    const next: PlanItem[] = [];
    for (const item of remaining) {
      const depsDone = deps.get(item.id)!.every((d) => placement[d] !== undefined && placement[d]! < s);
      const role = depsDone ? roomFor(item, sprint) : undefined;
      if (role) put(item, s, role);
      else next.push(item);
    }
    remaining = next;
  }
  if (remaining.length) {
    // Only reachable when holidays cover every sprint for a role: report it plainly.
    return {
      ok: false,
      errors: remaining.slice(0, 1).map((i) => ({
        kind: 'TOO_BIG' as const,
        itemId: i.id,
        role: i.role,
        points: i.points,
        capacity: 0,
        message: `“${i.title}” never fits in a sprint. Check the non-working days and the ${i.role} capacity.`,
      })),
    };
  }

  // Keep each sprint's items in plan order (pins first in their own order).
  const rankInOrder = new Map(ordered.order.map((i, n) => [i.id, n]));
  for (const sprint of sprints) sprint.itemIds.sort((a, b) => rankInOrder.get(a)! - rankInOrder.get(b)!);

  const warnings: PlanWarning[] = [];
  for (const sprint of sprints) {
    for (const role of roles) {
      const { used, capacity } = sprint.load[role]!;
      if (used > capacity) {
        warnings.push({
          kind: 'OVERLOADED',
          sprint: sprint.index,
          role,
          used,
          capacity,
          message: `Sprint ${sprint.index + 1} has ${used} points of ${role} work for ${capacity} of capacity.`,
        });
      }
    }
  }
  for (const item of pinned) {
    for (const d of deps.get(item.id)!) {
      if (placement[d]! >= placement[item.id]!) {
        warnings.push({
          kind: 'PIN_BEFORE_DEPENDENCY',
          itemId: item.id,
          dependencyId: d,
          sprint: placement[item.id]!,
          message: `“${item.title}” is in sprint ${placement[item.id]! + 1}, but it waits for “${byId.get(d)!.title}” in sprint ${placement[d]! + 1}.`,
        });
      }
    }
  }
  // A role busy less than half the time (the last sprint is usually partial: left out).
  const counted = sprints.length > 2 ? sprints.slice(0, -1) : [];
  for (const role of roles) {
    const capacity = counted.reduce((n, s) => n + s.load[role]!.capacity, 0);
    if (!capacity) continue;
    const used = counted.reduce((n, s) => n + s.load[role]!.used, 0);
    const utilization = used / capacity;
    if (utilization < 0.5) {
      warnings.push({
        kind: 'IDLE_ROLE',
        role,
        utilization,
        message: `${capitalize(role)} is busy only ${Math.round(utilization * 100)}% of the time: fewer people, or let them help another role (Team → Also does).`,
      });
    }
  }
  const chain = criticalPath(items, deps);
  if (chain.length >= 3 && chain.length >= Math.ceil(sprints.length * 0.6)) {
    warnings.push({
      kind: 'LONG_CHAIN',
      itemIds: chain,
      message: `A chain of ${chain.length} dependent items needs at least ${chain.length} sprints on its own: it sets the end date. Shorten it by removing dependencies.`,
    });
  }

  const last = sprints[sprints.length - 1]!;
  const endDate = lastWorkingDayOnOrBefore(last.end, nonWorking, last.start);
  const capacityPerSprint: Record<string, number> = {};
  for (const role of roles) capacityPerSprint[role] = roleCapacity(team.get(role)!, config);
  const deadline = config.deadline
    ? {
        date: config.deadline,
        met: endDate <= config.deadline,
        daysLate: endDate <= config.deadline ? 0 : workingDaysBetween(addDays(config.deadline, 1), endDate, nonWorking),
      }
    : null;

  return {
    ok: true,
    sprints,
    placement,
    helpedBy,
    startDate: config.startDate,
    endDate,
    totalPoints: items.reduce((n, i) => n + i.points, 0),
    capacityPerSprint,
    teamVelocity: Object.values(capacityPerSprint).reduce((n, c) => n + c, 0),
    criticalPath: chain,
    warnings,
    deadline,
  };
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
