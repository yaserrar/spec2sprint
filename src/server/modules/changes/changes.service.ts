import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { prisma } from '~/server/config/prisma';
import { HttpError, notFound, notReady } from '~/server/http/errors';
import { appliedDeltaSchema, parseJson, presentRequirement, presentSpec, stringList, type AppliedDelta } from '~/server/presenters';
import { getAi } from '~/server/modules/ai';
import { jobsService } from '~/server/modules/jobs/jobs.service';
import { projectRoles, projectsService } from '~/server/modules/projects/projects.service';
import { planInputOf, weeksBetween } from '~/server/modules/plan/plan.service';
import { snapPoints } from '~/server/modules/backlog/backlog.service';
import { itemTypeSchema, prioritySchema } from '~/lib/ai-schemas';
import { matchTitle } from '~/lib/backlog-draft';
import { planSprints, type PlanItem } from '~/lib/planner/planner';
import { scopeGrowth } from '~/lib/risk/signals';
import { diffRequirements, remapCodes, wordDiff, type ChangeKind, type CodeChange } from '~/lib/spec-diff';
import type { ChangeImpactDto, ChangeRowDto, DraftedItemDto, ReestimateDto, RequirementDto } from '~/types';

/**
 * Spec v2 (spec §3.8). The diff and the impacted items are computed by code;
 * "Prepare" asks the AI for draft items covering added requirements and new
 * estimates for items whose requirements changed; the delta in points,
 * weeks and cost comes from re-running the planner. Nothing touches the
 * backlog until the user applies the changes. Applying also flags the test
 * cases of flagged items, re-maps and flags the requirement codes risks and
 * non-functional cases cite, and stores the scope delta (test-plan spec §3.9).
 */
const preparedSchema = z.object({
  basis: z.string(),
  drafts: z.array(
    z.object({
      key: z.string(),
      title: z.string(),
      type: itemTypeSchema,
      points: z.number(),
      role: z.string(),
      priority: prioritySchema,
      description: z.string(),
      acceptanceCriteria: z.array(z.string()),
      covers: z.array(z.string()),
      epicTitle: z.string(),
    }),
  ),
  reestimates: z.array(z.object({ itemId: z.string(), title: z.string(), before: z.number(), after: z.number(), rationale: z.string() })),
  descopeItemIds: z.array(z.string()),
  /** Added requirements delivered by items that already exist: linked on apply. */
  links: z.array(z.object({ itemId: z.string(), codes: z.array(z.string()) })).default([]),
});
type Prepared = z.infer<typeof preparedSchema>;

async function load(specId: string) {
  const spec = await prisma.specVersion.findUnique({ where: { id: specId }, include: { _count: { select: { requirements: true } }, project: true } });
  if (!spec) throw notFound('Spec');
  const active = await prisma.specVersion.findFirst({ where: { projectId: spec.projectId, isActive: true }, include: { _count: { select: { requirements: true } } } });
  if (!active) throw notReady('Review the first version of the spec before comparing versions.');
  if (active.id === spec.id && !spec.appliedAt) throw notReady('This is the version the backlog is linked to: upload a new version to compare.');
  // After applying, compare against the version it replaced.
  const base = spec.appliedAt
    ? await prisma.specVersion.findFirst({ where: { projectId: spec.projectId, version: { lt: spec.version } }, orderBy: { version: 'desc' }, include: { _count: { select: { requirements: true } } } })
    : active;
  if (!base) throw notFound('Previous version');
  const include = { links: { select: { itemId: true, item: { select: { status: true } } } } } as const;
  const [before, after] = await Promise.all([
    prisma.requirement.findMany({ where: { specVersionId: base.id }, orderBy: { position: 'asc' }, include }),
    prisma.requirement.findMany({ where: { specVersionId: spec.id }, orderBy: { position: 'asc' }, include }),
  ]);
  return { spec, base, before: before.map(presentRequirement), after: after.map(presentRequirement) };
}

/** Same requirements on both sides → same basis: a prepared impact is still valid. */
const basisOf = (before: RequirementDto[], after: RequirementDto[]) =>
  createHash('sha256')
    .update(JSON.stringify([before.map((r) => [r.id, r.code, r.title, r.text, r.status]), after.map((r) => [r.id, r.code, r.title, r.text, r.status])]))
    .digest('hex')
    .slice(0, 16);

function rowsOf(before: RequirementDto[], after: RequirementDto[]) {
  const b = new Map(before.map((r) => [r.id, r]));
  const a = new Map(after.map((r) => [r.id, r]));
  const changes = diffRequirements(before, after);
  const rows: ChangeRowDto[] = changes.map((c) => {
    const old = c.beforeId ? b.get(c.beforeId)! : null;
    const next = c.afterId ? a.get(c.afterId)! : null;
    return {
      kind: c.kind,
      before: old,
      after: next,
      diff: c.kind === 'CHANGED' && old && next ? wordDiff(`${old.title}: ${old.text}`, `${next.title}: ${next.text}`) : null,
      impactedItemIds: c.kind === 'CHANGED' || c.kind === 'REMOVED' ? (old?.itemIds ?? []) : [],
    };
  });
  const counts: Record<ChangeKind, number> = { ADDED: 0, REMOVED: 0, CHANGED: 0, UNCHANGED: 0 };
  for (const r of rows) counts[r.kind]++;
  return { rows, counts, changes };
}

/** The diff rows as codes, for re-mapping what risks and test cases cite (test-plan spec §3.9). */
const codeChanges = (rows: ChangeRowDto[]): CodeChange[] => rows.map((r) => ({ kind: r.kind, before: r.before?.code ?? null, after: r.after?.code ?? null }));

/** Notes for the codes a re-map flags: "F-20 changed in version 2". */
const codeNotes = (remap: ReturnType<typeof remapCodes>, version: number) => [
  ...remap.changed.map((code) => `${code} changed in version ${version}`),
  ...remap.removed.map((code) => `${code} was removed in version ${version}`),
];

/** Items applying flags for a look: they cover a changed or removed requirement, or newly cover an added one; descoped ones aside. */
function flaggedItemIds(rows: ChangeRowDto[], prepared: Prepared) {
  const descoped = new Set(prepared.descopeItemIds);
  const newCodes = new Set(rows.flatMap((r) => (r.after ? [r.after.code.toUpperCase()] : [])));
  const linked = prepared.links.filter((l) => l.codes.some((c) => newCodes.has(c.toUpperCase()))).map((l) => l.itemId);
  const ids = [...rows.flatMap((r) => r.impactedItemIds), ...linked];
  return [...new Set(ids)].filter((id) => !descoped.has(id));
}

export const changesService = {
  async impact(specId: string): Promise<ChangeImpactDto> {
    const { spec, base, before, after } = await load(specId);
    const { rows, counts } = rowsOf(before, after);
    const itemRows = await prisma.item.findMany({
      where: { epic: { projectId: spec.projectId } },
      select: { id: true, title: true, points: true, role: true, status: true, _count: { select: { testCases: true } } },
    });
    const items = Object.fromEntries(itemRows.map(({ _count, ...i }) => [i.id, { ...i, tests: _count.testCases }]));
    const stored = parseJson(spec.diffJson, preparedSchema, null as unknown as Prepared);
    const prepared = stored && stored.basis === basisOf(before, after) && !spec.appliedAt ? await this.delta(spec.projectId, stored, spec.project, rows, base.version) : null;
    if (prepared) {
      prepared.summary = changeSummary({ project: spec.project, from: base.version, to: spec.version, rows, delta: prepared.delta });
    }
    return {
      from: presentSpec(base),
      to: presentSpec(spec),
      rows,
      counts,
      items,
      prepared,
      applied: Boolean(spec.appliedAt),
    };
  },

  /**
   * The impact in points, weeks and money, from re-running the planner with the
   * changes; the test cases and risks applying would flag, and the scope growth
   * it would add (test-plan spec §3.9).
   */
  async delta(
    projectId: string,
    prepared: Prepared,
    project: { dayRate: number | null; currency: string; name: string },
    rows: ChangeRowDto[],
    baseVersion: number,
  ): Promise<NonNullable<ChangeImpactDto['prepared']>> {
    const full = await prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      include: {
        team: { orderBy: { position: 'asc' } },
        settings: true,
        epics: {
          orderBy: { position: 'asc' },
          include: { items: { where: { status: 'ACTIVE' }, orderBy: { position: 'asc' }, include: { dependsOn: { select: { toId: true } }, requirements: { select: { requirementId: true } } } } },
        },
      },
    });
    const pointsAdded = prepared.drafts.reduce((n, d) => n + d.points, 0);
    const descoped = new Set(prepared.descopeItemIds);
    const allItems = full.epics.flatMap((e) => e.items);
    const pointsRemoved = allItems.filter((i) => descoped.has(i.id)).reduce((n, i) => n + i.points, 0);
    const pointsChanged = prepared.reestimates.reduce((n, r) => n + (r.after - r.before), 0);
    const net = pointsAdded - pointsRemoved + pointsChanged;

    let endBefore: string | null = null;
    let endAfter: string | null = null;
    let personDays: number | null = null;
    const input = planInputOf(full);
    if (input && input.items.length) {
      const before = planSprints(input);
      const newPoints = new Map(prepared.reestimates.map((r) => [r.itemId, r.after]));
      const drafts: PlanItem[] = prepared.drafts.map((d, n) => ({
        id: `draft:${d.key}`,
        title: d.title,
        points: d.points,
        role: d.role,
        priority: d.priority,
        epicOrder: 999,
        position: n,
        dependsOn: [],
      }));
      const after = planSprints({
        ...input,
        items: [...input.items.filter((i) => !descoped.has(i.id)).map((i) => ({ ...i, points: newPoints.get(i.id) ?? i.points, dependsOn: i.dependsOn.filter((d) => !descoped.has(d)) })), ...drafts],
      });
      if (before.ok) endBefore = before.endDate;
      if (after.ok) endAfter = after.endDate;
      // Person-days: points ÷ (points per person-day of their role).
      const focus = input.config.focusFactor;
      const days = input.config.sprintWeeks * 5;
      const velocity = new Map(input.roles.map((r) => [r.role, r.velocity]));
      const perRole = new Map<string, number>();
      for (const d of prepared.drafts) perRole.set(d.role, (perRole.get(d.role) ?? 0) + d.points);
      for (const i of allItems.filter((x) => descoped.has(x.id))) perRole.set(i.role, (perRole.get(i.role) ?? 0) - i.points);
      for (const r of prepared.reestimates) {
        const role = allItems.find((i) => i.id === r.itemId)?.role;
        if (role) perRole.set(role, (perRole.get(role) ?? 0) + (r.after - r.before));
      }
      personDays = 0;
      for (const [role, points] of perRole) {
        const v = velocity.get(role) ?? input.roles[0]?.velocity ?? 8;
        personDays += (points * days) / (v * focus);
      }
      personDays = Math.round(personDays * 10) / 10;
    }
    const weeks = endBefore && endAfter ? weeksBetween(endBefore, endAfter) : null;
    const cost = personDays !== null && project.dayRate ? Math.round(personDays * project.dayRate) : null;
    const delta = { pointsAdded, pointsRemoved, pointsChanged, net, endBefore, endAfter, weeks, personDays, cost };

    const changes = codeChanges(rows);
    const flagged = flaggedItemIds(rows, prepared);
    const [cases, risks, applied] = await Promise.all([
      prisma.testCase.findMany({
        where: { projectId, item: { status: 'ACTIVE' }, OR: [{ itemId: { in: flagged } }, { requirementCodes: { not: '[]' } }] },
        select: { itemId: true, requirementCodes: true },
      }),
      prisma.risk.findMany({ where: { projectId }, select: { relatedCodes: true } }),
      prisma.specVersion.findMany({ where: { projectId, version: { gt: 1 }, appliedAt: { not: null } }, orderBy: { version: 'asc' }, select: { appliedDelta: true } }),
    ]);
    // What apply flags: the cases of flagged items, and non-functional cases citing a changed or removed code.
    const citesChange = (json: string) => {
      const remap = remapCodes(parseJson(json, stringList, []), changes, baseVersion);
      return remap.changed.length + remap.removed.length > 0;
    };
    const flaggedItems = new Set(flagged);
    const testCasesToReview = cases.filter((c) => flaggedItems.has(c.itemId) || citesChange(c.requirementCodes)).length;
    const risksToReview = risks.filter((r) => citesChange(r.relatedCodes)).length;
    const pointsBefore = allItems.reduce((n, i) => n + i.points, 0);
    const growth = scopeGrowth([
      ...applied.map((v) => ({ appliedDelta: parseJson(v.appliedDelta, appliedDeltaSchema.nullable(), null) })),
      { appliedDelta: { pointsAdded, pointsRemoved, net, pointsBefore } },
    ]);
    return {
      drafts: prepared.drafts,
      reestimates: prepared.reestimates,
      descopeItemIds: prepared.descopeItemIds,
      delta,
      testCasesToReview,
      risksToReview,
      scopeGrowth: { net, pointsBefore, share: pointsBefore > 0 ? net / pointsBefore : null, cumulativeShare: growth?.ratio ?? null },
      summary: '',
    };
  },

  /** AI: draft items for added requirements, re-estimate items whose requirements changed. */
  async prepare(specId: string) {
    const { spec, before, after } = await load(specId);
    if (spec.appliedAt) throw notReady('These changes are applied already.');
    if (spec.status !== 'REVIEWED') throw notReady('Review the requirements of this version first.');
    try {
      await getAi();
    } catch (error) {
      throw new HttpError(409, error instanceof Error ? error.message : 'The AI isn’t set up.', 'AI_NOT_CONFIGURED');
    }
    const { rows } = rowsOf(before, after);
    const project = spec.project;
    const roles = projectRoles(project.rolesJson);
    const context = { name: project.name, clientName: project.clientName, context: project.context, roles };

    return jobsService.start({ projectId: spec.projectId, kind: 'CHANGE_IMPACT', targetId: specId }, async ({ progress }) => {
      const ai = await getAi();
      const epics = await prisma.epic.findMany({ where: { projectId: spec.projectId }, orderBy: { position: 'asc' } });
      const added = rows.filter((r) => r.kind === 'ADDED' && r.after && r.after.type !== 'OUT_OF_SCOPE' && r.after.status !== 'OUT_OF_SCOPE').map((r) => r.after!);
      const modules = [...new Set(added.map((r) => r.module))];
      const changedItems = [...new Set(rows.filter((r) => r.kind === 'CHANGED').flatMap((r) => r.impactedItemIds))];
      const steps = modules.length + changedItems.length;
      let done = 0;

      const current = await prisma.item.findMany({
        where: { epic: { projectId: spec.projectId }, status: 'ACTIVE' },
        include: { epic: true, requirements: { include: { requirement: { select: { code: true } } } } },
      });
      const existingItems = current.map((i) => ({ epic: i.epic.title, title: i.title, role: i.role, covers: i.requirements.map((l) => l.requirement.code) }));
      const outOfScope = after.filter((r) => r.type === 'OUT_OF_SCOPE' || r.status === 'OUT_OF_SCOPE').map((r) => ({ code: r.code, title: r.title }));
      const links: Prepared['links'] = [];

      const drafts: DraftedItemDto[] = [];
      for (const section of modules) {
        await progress(`Drafting items for “${section}”`, done++, steps);
        const reqs = added.filter((r) => r.module === section);
        const draft = await ai.draftBacklog({ project: context, module: section, requirements: reqs.map((r) => ({ code: r.code, type: r.type, title: r.title, text: r.text })), existingItems, outOfScope });
        for (const l of draft.alsoCovers) {
          const target = matchTitle(l.item, current);
          if (target) links.push({ itemId: target.id, codes: l.covers });
        }
        const existing = epics.find((e) => e.module === section || e.title === section);
        draft.items.forEach((i, n) =>
          drafts.push({
            key: `${section}-${n}`,
            title: i.title,
            type: i.type,
            points: snapPoints(i.points),
            role: roles.includes(i.role) ? i.role : roles[0]!,
            priority: i.priority,
            description: i.description,
            acceptanceCriteria: i.acceptanceCriteria,
            covers: i.covers,
            epicTitle: existing?.title ?? draft.epic.title,
          }),
        );
      }

      // New estimates for items covering changed requirements, with the new text.
      const reestimates: ReestimateDto[] = [];
      const afterById = new Map(rows.filter((r) => r.before && r.after).map((r) => [r.before!.id, r.after!]));
      for (const itemId of changedItems) {
        const item = await prisma.item.findUnique({ where: { id: itemId }, include: { requirements: { include: { requirement: true } } } });
        if (!item || item.status === 'DESCOPED') continue;
        await progress(`Estimating “${item.title}” again`, done++, steps);
        const result = await ai.estimate({
          project: context,
          item: { title: item.title, description: item.description, acceptanceCriteria: parseJson(item.acceptanceCriteria, stringList, []), role: item.role, points: item.points },
          requirements: item.requirements.map((l) => {
            const next = afterById.get(l.requirementId);
            return next ? { code: next.code, title: next.title, text: next.text } : { code: l.requirement.code, title: l.requirement.title, text: l.requirement.text };
          }),
        });
        const points = snapPoints(result.points);
        if (points !== item.points) reestimates.push({ itemId, title: item.title, before: item.points, after: points, rationale: result.rationale });
      }

      // Items whose every requirement was removed.
      const removed = new Set(rows.filter((r) => r.kind === 'REMOVED').map((r) => r.before!.id));
      const candidates = [...new Set(rows.filter((r) => r.kind === 'REMOVED').flatMap((r) => r.impactedItemIds))];
      const descopeItemIds: string[] = [];
      for (const id of candidates) {
        const links = await prisma.itemRequirement.findMany({ where: { itemId: id } });
        if (links.length && links.every((l) => removed.has(l.requirementId))) descopeItemIds.push(id);
      }

      const prepared: Prepared = { basis: basisOf(before, after), drafts, reestimates, descopeItemIds, links };
      await prisma.specVersion.update({ where: { id: specId }, data: { diffJson: JSON.stringify(prepared) } });
    });
  },

  /** Applies the prepared changes: links move to the new version, which becomes the active one. */
  async apply(specId: string) {
    const { spec, base, before, after } = await load(specId);
    if (spec.appliedAt) throw notReady('These changes are applied already.');
    const stored = parseJson(spec.diffJson, preparedSchema, null as unknown as Prepared);
    if (!stored || stored.basis !== basisOf(before, after)) throw notReady('Prepare the changes first (the requirements changed since).');
    const { rows } = rowsOf(before, after);
    const roles = projectRoles(spec.project.rolesJson);
    const afterByCode = new Map(after.map((r) => [r.code.toUpperCase(), r.id]));
    const changes = codeChanges(rows);
    // What applying does to the active points, for SCOPE_GROWTH (test-plan spec §3.9).
    const { delta, scopeGrowth: growth } = await this.delta(spec.projectId, stored, spec.project, rows, base.version);
    const appliedDelta: AppliedDelta = { pointsAdded: delta.pointsAdded, pointsRemoved: delta.pointsRemoved, net: delta.net, pointsBefore: growth.pointsBefore };

    await prisma.$transaction(async (tx) => {
      // Requirement codes risks and non-functional cases cite follow the diff rows; changed or removed ones are flagged.
      const risks = await tx.risk.findMany({ where: { projectId: spec.projectId }, select: { id: true, relatedCodes: true } });
      for (const risk of risks) {
        const codes = parseJson(risk.relatedCodes, stringList, []);
        const remap = remapCodes(codes, changes, base.version);
        const notes = codeNotes(remap, spec.version);
        if (!notes.length && remap.codes.join('\n') === codes.join('\n')) continue;
        await tx.risk.update({
          where: { id: risk.id },
          data: { relatedCodes: JSON.stringify(remap.codes), ...(notes.length ? { needsReview: true, reviewNote: `${notes.join('; ')}.` } : {}) },
        });
      }
      const citing = await tx.testCase.findMany({ where: { projectId: spec.projectId, requirementCodes: { not: '[]' } }, select: { id: true, requirementCodes: true } });
      for (const testCase of citing) {
        const codes = parseJson(testCase.requirementCodes, stringList, []);
        const remap = remapCodes(codes, changes, base.version);
        const notes = codeNotes(remap, spec.version);
        if (!notes.length && remap.codes.join('\n') === codes.join('\n')) continue;
        await tx.testCase.update({
          where: { id: testCase.id },
          data: { requirementCodes: JSON.stringify(remap.codes), ...(notes.length ? { needsReview: true, reviewNote: `${notes.join('; ')}.` } : {}) },
        });
      }

      // Items flagged below, and their test cases with the same note (test-plan spec §3.9).
      const flag = async (itemIds: string[], reviewNote: string, activeOnly: boolean) => {
        const status = activeOnly ? { status: 'ACTIVE' } : {};
        await tx.item.updateMany({ where: { id: { in: itemIds }, ...status }, data: { needsReview: true, reviewNote } });
        await tx.testCase.updateMany({ where: { itemId: { in: itemIds }, item: status }, data: { needsReview: true, reviewNote } });
      };

      for (const row of rows) {
        if (!row.before) continue;
        const links = await tx.itemRequirement.findMany({ where: { requirementId: row.before.id } });
        if (row.after) {
          // Same requirement in the new version: the item now covers that one.
          for (const l of links) {
            await tx.itemRequirement.upsert({
              where: { itemId_requirementId: { itemId: l.itemId, requirementId: row.after.id } },
              create: { itemId: l.itemId, requirementId: row.after.id },
              update: {},
            });
          }
          if (row.kind === 'CHANGED' && links.length) {
            await flag(
              links.map((l) => l.itemId),
              `${row.after.code} changed in version ${spec.version}: check the acceptance criteria.`,
              false,
            );
          }
        } else if (links.length) {
          await flag(
            links.map((l) => l.itemId),
            `${row.before.code} was removed in version ${spec.version}.`,
            true,
          );
        }
      }
      for (const r of stored.reestimates) {
        await tx.item.update({ where: { id: r.itemId }, data: { points: r.after, pointsRationale: r.rationale } }).catch(() => undefined);
      }
      if (stored.descopeItemIds.length) {
        await tx.item.updateMany({
          where: { id: { in: stored.descopeItemIds } },
          data: { status: 'DESCOPED', needsReview: false, reviewNote: `Descoped: its requirements were removed in version ${spec.version}.` },
        });
      }
      // Added requirements that existing items deliver: link them, and ask for a look.
      for (const l of stored.links) {
        const reqIds = [...new Set(l.codes.map((c) => afterByCode.get(c.toUpperCase())).filter((id): id is string => Boolean(id)))];
        for (const requirementId of reqIds) {
          await tx.itemRequirement.upsert({ where: { itemId_requirementId: { itemId: l.itemId, requirementId } }, create: { itemId: l.itemId, requirementId }, update: {} });
        }
        if (reqIds.length) {
          await flag([l.itemId], `Now also covers ${l.codes.join(', ')} (new in version ${spec.version}): check the acceptance criteria.`, true);
        }
      }
      // New items, in the epic of their module (or a new epic).
      const epics = await tx.epic.findMany({ where: { projectId: spec.projectId }, orderBy: { position: 'asc' } });
      let nextEpicPosition = (epics.at(-1)?.position ?? -1) + 1;
      for (const d of stored.drafts) {
        let epic = epics.find((e) => e.title === d.epicTitle);
        if (!epic) {
          epic = await tx.epic.create({ data: { projectId: spec.projectId, title: d.epicTitle, description: `Added with version ${spec.version} of the spec.`, position: nextEpicPosition++ } });
          epics.push(epic);
        }
        const last = await tx.item.aggregate({ where: { epicId: epic.id }, _max: { position: true } });
        const item = await tx.item.create({
          data: {
            epicId: epic.id,
            type: d.type,
            title: d.title,
            description: d.description,
            acceptanceCriteria: JSON.stringify(d.acceptanceCriteria),
            points: d.points,
            role: roles.includes(d.role) ? d.role : roles[0]!,
            priority: d.priority,
            position: (last._max.position ?? -1) + 1,
            reviewNote: `New in version ${spec.version}.`,
          },
        });
        const reqIds = [...new Set(d.covers.map((c) => afterByCode.get(c.toUpperCase())).filter((id): id is string => Boolean(id)))];
        if (reqIds.length) await tx.itemRequirement.createMany({ data: reqIds.map((requirementId) => ({ itemId: item.id, requirementId })) });
      }
      // Links to the old version go: the new version is now the reference.
      await tx.itemRequirement.deleteMany({ where: { requirement: { specVersionId: base.id } } });
      await tx.specVersion.update({ where: { id: base.id }, data: { isActive: false } });
      await tx.specVersion.update({ where: { id: specId }, data: { isActive: true, appliedAt: new Date(), appliedDelta: JSON.stringify(appliedDelta) } });
    });
    void projectsService.touch(spec.projectId);
    return this.impact(specId);
  },
};

/** The text to send the client: what changed and what it costs. */
export function changeSummary(input: {
  project: { name: string; currency: string; dayRate: number | null };
  from: number;
  to: number;
  rows: ChangeRowDto[];
  delta: NonNullable<ChangeImpactDto['prepared']>['delta'];
}) {
  const list = (kind: ChangeKind, label: string) => {
    const rows = input.rows.filter((r) => r.kind === kind);
    if (!rows.length) return [];
    return [`${label}:`, ...rows.map((r) => `- ${(r.after ?? r.before)!.code} ${(r.after ?? r.before)!.title}`), ''];
  };
  const d = input.delta;
  const sign = (n: number) => (n > 0 ? `+${n}` : String(n));
  const money = d.cost !== null ? new Intl.NumberFormat('en', { style: 'currency', currency: input.project.currency, maximumFractionDigits: 0 }).format(d.cost) : null;
  return [
    `${input.project.name}: changes between version ${input.from} and version ${input.to} of the specification`,
    '',
    ...list('ADDED', 'New requirements'),
    ...list('CHANGED', 'Changed requirements'),
    ...list('REMOVED', 'Removed requirements'),
    'Impact on the plan:',
    `- Scope: ${sign(d.net)} story points (${d.pointsAdded} added, ${d.pointsRemoved} removed, ${sign(d.pointsChanged)} from new estimates).`,
    d.endBefore && d.endAfter
      ? `- Delivery: ${d.endAfter === d.endBefore ? 'no change to the end date' : `from ${d.endBefore} to ${d.endAfter}`}${d.weeks ? ` (${sign(d.weeks)} weeks)` : ''}, with the same team.`
      : null,
    d.personDays !== null ? `- Effort: ${sign(d.personDays)} person-days.` : null,
    money ? `- Cost at the agreed day rate: ${d.cost! > 0 ? '+' : ''}${money}.` : null,
  ]
    .filter((l) => l !== null)
    .join('\n');
}
