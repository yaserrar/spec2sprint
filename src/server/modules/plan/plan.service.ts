import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { prisma } from '~/server/config/prisma';
import { HttpError, notFound, notReady } from '~/server/http/errors';
import { parseJson } from '~/server/presenters';
import { getAi } from '~/server/modules/ai';
import { jobsService } from '~/server/modules/jobs/jobs.service';
import { projectRoles, projectsService } from '~/server/modules/projects/projects.service';
import { prioritySchema } from '~/lib/ai-schemas';
import { addDays, parseIso, toIso, weekday } from '~/lib/planner/dates';
import { planSprints, type PlanInput, type PlanItem } from '~/lib/planner/planner';
import { whatIf } from '~/lib/planner/what-if';
import { matchNames, type SavedSprintName } from '~/lib/sprint-names';
import type { TeamInput } from '~/schemas/plan';
import type { PlanDto, SprintName, TeamDto } from '~/types';

/**
 * Team, capacity and the sprint plan (spec §3.3–3.5). The plan itself comes
 * from the pure planner; this service only gathers its input, stores each
 * new result (keyed by a hash of the input), and keeps the sprint names.
 */
const namesSchema = z.record(z.string(), z.object({ name: z.string(), goal: z.string(), itemIds: z.array(z.string()).optional() }));
const dateList = z.array(z.string());

/** The Monday after today: a sensible first sprint. */
export function nextMonday(today = toIso(Date.now())) {
  const offset = (8 - weekday(today)) % 7 || 7;
  return addDays(today, offset);
}

/** Stable JSON (sorted keys) so the same input always hashes the same. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as object)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((value as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

export const inputHash = (input: PlanInput) => createHash('sha256').update(stable({ ...input, items: [...input.items].sort((a, b) => a.id.localeCompare(b.id)) })).digest('hex').slice(0, 16);

async function gather(projectId: string) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      team: { orderBy: { position: 'asc' } },
      settings: true,
      epics: {
        orderBy: { position: 'asc' },
        include: {
          items: {
            where: { status: 'ACTIVE' },
            orderBy: { position: 'asc' },
            include: { dependsOn: { select: { toId: true } }, requirements: { select: { requirementId: true } } },
          },
        },
      },
    },
  });
  if (!project) throw notFound('Project');
  return project;
}

type Gathered = Awaited<ReturnType<typeof gather>>;

const roleList = z.array(z.string());
const teamRoleOf = (r: Gathered['team'][number]) => ({
  role: r.role,
  people: r.people,
  velocity: r.velocity,
  alsoDoes: parseJson(r.alsoDoes, roleList, []),
});

export function planInputOf(project: Gathered): PlanInput | null {
  if (!project.settings || !project.team.length) return null;
  const items: PlanItem[] = project.epics.flatMap((epic) =>
    epic.items.map((i) => ({
      id: i.id,
      title: i.title,
      points: i.points,
      role: i.role,
      priority: prioritySchema.catch('SHOULD').parse(i.priority),
      epicOrder: epic.position,
      position: i.position,
      dependsOn: i.dependsOn.map((d) => d.toId),
      pinnedSprint: i.pinnedSprint,
    })),
  );
  return {
    items,
    roles: project.team.map(teamRoleOf),
    config: {
      sprintWeeks: project.settings.sprintWeeks,
      startDate: project.settings.startDate,
      focusFactor: project.settings.focusFactor,
      nonWorkingDays: parseJson(project.settings.nonWorkingDays, dateList, []),
      deadline: project.settings.deadline,
    },
  };
}

export const planService = {
  async team(projectId: string): Promise<TeamDto> {
    const project = await gather(projectId);
    const s = project.settings;
    return {
      roles: project.team.map(teamRoleOf),
      settings: s
        ? { sprintWeeks: s.sprintWeeks, startDate: s.startDate, focusFactor: s.focusFactor, deadline: s.deadline, nonWorkingDays: parseJson(s.nonWorkingDays, dateList, []) }
        : null,
      projectRoles: projectRoles(project.rolesJson),
    };
  },

  /**
   * Saving a team that changes the sprints (capacity or calendar) clears the
   * items moved by hand: "sprint 25" means something else in the new plan,
   * and a stale pin would silently stretch it.
   */
  async saveTeam(projectId: string, input: TeamInput) {
    const project = await prisma.project.findUnique({ where: { id: projectId } });
    if (!project) throw notFound('Project');
    const before = await gather(projectId).then(planInputOf);
    const roles = input.roles.map((r) => {
      const role = r.role.trim().toLowerCase();
      return { ...r, role, alsoDoes: [...new Set((r.alsoDoes ?? []).map((a) => a.trim().toLowerCase()))].filter((a) => a && a !== role).sort() };
    });
    // Roles added here become roles items can be assigned to.
    const known = projectRoles(project.rolesJson);
    const allRoles = [...known, ...roles.map((r) => r.role).filter((r) => !known.includes(r))];
    await prisma.$transaction([
      prisma.teamRole.deleteMany({ where: { projectId } }),
      prisma.teamRole.createMany({ data: roles.map((r, position) => ({ projectId, role: r.role, people: r.people, velocity: r.velocity, alsoDoes: JSON.stringify(r.alsoDoes), position })) }),
      prisma.planSettings.upsert({
        where: { projectId },
        create: {
          projectId,
          sprintWeeks: input.sprintWeeks,
          startDate: input.startDate,
          focusFactor: input.focusFactor,
          deadline: input.deadline,
          nonWorkingDays: JSON.stringify([...new Set(input.nonWorkingDays)].sort()),
        },
        update: {
          sprintWeeks: input.sprintWeeks,
          startDate: input.startDate,
          focusFactor: input.focusFactor,
          deadline: input.deadline,
          nonWorkingDays: JSON.stringify([...new Set(input.nonWorkingDays)].sort()),
        },
      }),
      prisma.project.update({ where: { id: projectId }, data: { rolesJson: JSON.stringify(allRoles) } }),
    ]);
    const after = await gather(projectId).then(planInputOf);
    const shape = (i: PlanInput | null) => (i ? stable({ roles: i.roles, config: { ...i.config, deadline: null } }) : null);
    let clearedMoves = 0;
    if (before && shape(before) !== shape(after)) {
      ({ count: clearedMoves } = await prisma.item.updateMany({ where: { epic: { projectId }, pinnedSprint: { not: null } }, data: { pinnedSprint: null } }));
    }
    return { ...(await this.team(projectId)), clearedMoves };
  },

  async plan(projectId: string): Promise<PlanDto> {
    const project = await gather(projectId);
    const input = planInputOf(project);
    if (!input) return { state: 'not-ready', reason: 'Describe the team first: roles, people, velocity and the sprint calendar.' };
    if (!input.items.length) return { state: 'not-ready', reason: 'The backlog is empty: generate it first.' };

    const plan = planSprints(input);
    if (!plan.ok) return { state: 'invalid', errors: plan.errors };

    const hash = inputHash(input);
    const current = await prisma.planRun.findFirst({ where: { projectId, isCurrent: true } });
    if (current?.inputHash !== hash) {
      await prisma.$transaction([
        prisma.planRun.updateMany({ where: { projectId, isCurrent: true }, data: { isCurrent: false } }),
        prisma.planRun.create({ data: { projectId, inputHash: hash, result: JSON.stringify(plan), isCurrent: true } }),
      ]);
      // Keep the last 20 runs.
      const old = await prisma.planRun.findMany({ where: { projectId }, orderBy: { createdAt: 'desc' }, skip: 20, select: { id: true } });
      if (old.length) await prisma.planRun.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
    }

    const items: Extract<PlanDto, { state: 'ok' }>['items'] = {};
    const coversOf = new Map<string, string[]>();
    for (const epic of project.epics) {
      for (const i of epic.items) {
        items[i.id] = { id: i.id, title: i.title, points: i.points, role: i.role, priority: prioritySchema.catch('SHOULD').parse(i.priority), epic: epic.title, type: i.type === 'TASK' ? 'TASK' : 'STORY', pinned: i.pinnedSprint !== null };
        coversOf.set(i.id, i.requirements.map((r) => r.requirementId));
      }
    }

    // Requirements the cut would leave uncovered.
    const what = whatIf(input);
    let uncoveredByCut: { code: string; title: string }[] = [];
    if (what?.cutScope) {
      const cut = new Set(what.cutScope.itemIds);
      const lost = new Set(what.cutScope.itemIds.flatMap((id) => coversOf.get(id) ?? []));
      for (const [id, reqs] of coversOf) if (!cut.has(id)) for (const r of reqs) lost.delete(r);
      if (lost.size) {
        const rows = await prisma.requirement.findMany({ where: { id: { in: [...lost] } }, select: { code: true, title: true }, orderBy: { position: 'asc' } });
        uncoveredByCut = rows;
      }
    }

    // A name stays on its sprint only while the sprint holds mostly the same items.
    const { names, stale } = matchNames(parseJson(project.settings!.sprintNames, namesSchema, {}), plan.sprints);
    return {
      state: 'ok',
      plan,
      names,
      staleNames: stale,
      whatIf: what ? { ...what, uncoveredByCut } : null,
      items,
      sprintWeeks: input.config.sprintWeeks,
      inputHash: hash,
    };
  },

  /** One small AI call names each sprint and writes its goal (editable afterwards). */
  async nameSprints(projectId: string) {
    const dto = await this.plan(projectId);
    if (dto.state !== 'ok') throw notReady(dto.state === 'not-ready' ? dto.reason : 'Fix the plan first.');
    try {
      await getAi();
    } catch (error) {
      throw new HttpError(409, error instanceof Error ? error.message : 'The AI isn’t set up.', 'AI_NOT_CONFIGURED');
    }
    const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
    return jobsService.start({ projectId, kind: 'NAME_SPRINTS' }, async ({ progress }) => {
      await progress(`Naming ${dto.plan.sprints.length} sprints`, 0, 1);
      const ai = await getAi();
      const result = await ai.nameSprints({
        project: { name: project.name, clientName: project.clientName, context: project.context, roles: projectRoles(project.rolesJson) },
        sprints: dto.plan.sprints.map((s) => ({ index: s.index, items: s.itemIds.map((id) => ({ title: dto.items[id]!.title, epic: dto.items[id]!.epic, type: dto.items[id]!.type })) })),
      });
      const names: Record<string, SavedSprintName> = {};
      for (const s of result.sprints) {
        const sprint = dto.plan.sprints[s.index];
        if (sprint) names[String(s.index)] = { name: s.name.slice(0, 80), goal: s.goal.slice(0, 400), itemIds: sprint.itemIds };
      }
      await prisma.planSettings.update({ where: { projectId }, data: { sprintNames: JSON.stringify(names) } });
      void projectsService.touch(projectId);
    });
  },

  async renameSprint(projectId: string, index: number, value: SprintName) {
    const settings = await prisma.planSettings.findUnique({ where: { projectId } });
    if (!settings) throw notReady('Describe the team first.');
    const dto = await this.plan(projectId);
    if (dto.state !== 'ok' || !dto.plan.sprints[index]) throw notReady('That sprint isn’t in the plan.');
    const names = parseJson(settings.sprintNames, namesSchema, {});
    names[String(index)] = { ...value, itemIds: dto.plan.sprints[index].itemIds };
    await prisma.planSettings.update({ where: { projectId }, data: { sprintNames: JSON.stringify(names) } });
    return this.plan(projectId);
  },

  /** Drag an item to a sprint (null = let the planner place it). The plan warns, but allows it. */
  async pin(itemId: string, sprint: number | null) {
    const item = await prisma.item.findUnique({ where: { id: itemId }, include: { epic: true } });
    if (!item) throw notFound('Item');
    await prisma.item.update({ where: { id: itemId }, data: { pinnedSprint: sprint } });
    return this.plan(item.epic.projectId);
  },

  async unpinAll(projectId: string) {
    await prisma.item.updateMany({ where: { epic: { projectId }, pinnedSprint: { not: null } }, data: { pinnedSprint: null } });
    return this.plan(projectId);
  },
};

export const weeksBetween = (from: string, to: string) => Math.round(((parseIso(to) - parseIso(from)) / (7 * 86_400_000)) * 10) / 10;
