import 'server-only';
import type { Prisma } from '~/generated/prisma/client';
import { prisma } from '~/server/config/prisma';
import { HttpError, notFound, notReady, unprocessable } from '~/server/http/errors';
import { itemInclude, parseJson, presentItem, stringList } from '~/server/presenters';
import { getAi } from '~/server/modules/ai';
import { jobsService } from '~/server/modules/jobs/jobs.service';
import { projectRoles, projectsService } from '~/server/modules/projects/projects.service';
import { specsService } from '~/server/modules/specs/specs.service';
import { POINTS, type BacklogDraft, type DraftItem } from '~/lib/ai-schemas';
import { draftOrder, matchTitle } from '~/lib/backlog-draft';
import { compareCodes } from '~/lib/format';
import { orderItems } from '~/lib/planner/planner';
import { hasLoss, lossGrew, lossMessage } from '~/lib/tests/regenerate-loss';
import { relinkCriteria, type RelinkCase } from '~/lib/tests/test-cases';
import type { ItemInput, ItemPatch, RegenerateLoss } from '~/schemas/backlog';
import type { BacklogDto, EpicDto } from '~/types';
import { foundationItems } from './foundation';

/**
 * The backlog (spec §3.2): epics and items, drafted by the AI one module at a
 * time from the reviewed requirements, then edited by hand. Dependencies
 * given by title are resolved to items; unresolved ones are kept and shown.
 * Every change that would create a dependency cycle is refused.
 */
export const snapPoints = (n: number) => POINTS.find((p) => p >= n) ?? 13;

type ModuleDraft = { module: string; epic: BacklogDraft['epic']; items: DraftItem[]; alsoCovers: BacklogDraft['alsoCovers'] };

async function projectOf(projectId: string) {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw notFound('Project');
  return project;
}

async function itemOrThrow(itemId: string) {
  const item = await prisma.item.findUnique({ where: { id: itemId }, include: { epic: true } });
  if (!item) throw notFound('Item');
  return item;
}

/** Refuses dependencies that would loop, naming the items. */
async function assertNoCycle(projectId: string, change: { itemId: string; dependsOn: string[] }) {
  const items = await prisma.item.findMany({ where: { epic: { projectId } }, include: { dependsOn: { select: { toId: true } } } });
  const graph = items.map((i) => ({
    id: i.id,
    title: i.title,
    points: 1,
    role: 'x',
    priority: 'SHOULD' as const,
    epicOrder: 0,
    position: 0,
    dependsOn: i.id === change.itemId ? change.dependsOn : i.dependsOn.map((d) => d.toId),
  }));
  const result = orderItems(graph);
  if ('cycle' in result) {
    const titles = new Map(items.map((i) => [i.id, i.title]));
    throw unprocessable(`That makes items wait for each other: ${result.cycle.map((id) => `“${titles.get(id)}”`).join(' → ')}.`, { field: 'dependsOn' });
  }
}

type Tx = Prisma.TransactionClient;

const criteriaOf = (json: string) => parseJson(json, stringList, []);

/**
 * Re-attaches test cases after their item's criteria changed (test-plan spec
 * §3.1): same text → new index, reworded → best match and flagged, removed →
 * no criterion and flagged. Nothing is deleted.
 */
async function relinkCases(tx: Tx, cases: RelinkCase[], before: string[], after: string[], cut: string[] = []) {
  for (const change of relinkCriteria(before, after, cases, cut)) {
    await tx.testCase.update({
      where: { id: change.id },
      data: {
        criterionIndex: change.criterionIndex,
        criterionText: change.criterionText,
        ...(change.reviewNote ? { needsReview: true, reviewNote: change.reviewNote } : {}),
      },
    });
  }
}

const relinkSelect = { id: true, itemId: true, criterionIndex: true, criterionText: true } as const;

/** What regenerating the backlog would delete (test-plan spec §3.1); draft AI cases can be drafted again, so they don't count. */
async function regenerateLoss(db: Tx, projectId: string): Promise<RegenerateLoss> {
  return {
    reviewedCases: await db.testCase.count({ where: { projectId, status: 'REVIEWED' } }),
    manualCases: await db.testCase.count({ where: { projectId, source: 'MANUAL' } }),
    casesWithResult: await db.testCase.count({ where: { projectId, result: { not: 'NOT_RUN' } } }),
    linkedActions: await db.riskAction.count({ where: { risk: { projectId }, itemId: { not: null } } }),
  };
}

/** Positions 0, 1, 2… in the given order. */
async function reindex(epicId: string, orderedIds: string[]) {
  await prisma.$transaction(orderedIds.map((id, position) => prisma.item.update({ where: { id }, data: { position, epicId } })));
}

export const backlogService = {
  async get(projectId: string): Promise<BacklogDto> {
    const project = await projectOf(projectId);
    const epics = await prisma.epic.findMany({
      where: { projectId },
      orderBy: { position: 'asc' },
      include: { items: { orderBy: { position: 'asc' }, include: itemInclude } },
    });
    const byRole: Record<string, number> = {};
    let points = 0;
    let items = 0;
    let descoped = 0;
    const dtos: EpicDto[] = epics.map((e) => {
      const list = e.items.map(presentItem);
      let epicPoints = 0;
      for (const i of list) {
        if (i.status === 'DESCOPED') {
          descoped++;
          continue;
        }
        items++;
        points += i.points;
        epicPoints += i.points;
        byRole[i.role] = (byRole[i.role] ?? 0) + i.points;
      }
      return { id: e.id, title: e.title, description: e.description, module: e.module, position: e.position, items: list, points: epicPoints };
    });
    return { epics: dtos, totals: { items, points, byRole, descoped }, roles: projectRoles(project.rolesJson) };
  },

  /**
   * Drafts the whole backlog from the reviewed requirements (replaces the
   * current one). When that would delete reviewed work (test cases, results,
   * mitigation items) it answers 409 `CONFIRMATION_REQUIRED` with the counts,
   * unless `confirmLoss` (test-plan spec §3.1).
   */
  async generate(projectId: string, input: { confirmLoss: boolean }) {
    const project = await projectOf(projectId);
    const { active, requirements } = await specsService.activeRequirements(projectId);
    if (!active) throw notReady('Review the requirements of the spec first.');
    try {
      await getAi();
    } catch (error) {
      throw new HttpError(409, error instanceof Error ? error.message : 'The AI isn’t set up.', 'AI_NOT_CONFIGURED');
    }
    const roles = projectRoles(project.rolesJson);
    const isOut = (r: { status: string; type: string }) => r.status === 'OUT_OF_SCOPE' || r.type === 'OUT_OF_SCOPE';
    const inScope = requirements.filter((r) => !isOut(r));
    const outOfScope = requirements.filter(isOut).map((r) => ({ code: r.code, title: r.title }));
    const modules = [...new Set(inScope.map((r) => r.module))];
    if (!modules.length) throw notReady('Every requirement is out of scope: there is nothing to plan.');
    // What the user agreed to lose (nothing, unless confirmed): the job checks again before deleting.
    const loss = await regenerateLoss(prisma, projectId);
    if (!input.confirmLoss && hasLoss(loss)) throw new HttpError(409, `Regenerating replaces the whole backlog: ${lossMessage(loss)}`, 'CONFIRMATION_REQUIRED', loss);

    return jobsService.start({ projectId, kind: 'BACKLOG' }, async ({ progress }) => {
      const ai = await getAi();
      const context = { name: project.name, clientName: project.clientName, context: project.context, roles };
      // Features first: modules that only constrain (assumptions, stack…) then link to their items.
      const order = draftOrder(modules, inScope);
      const existingItems = foundationItems(roles).map((i) => ({ epic: 'Foundation', title: i.title, role: i.role, covers: [] as string[] }));
      const drafts = new Map<string, ModuleDraft>();
      for (const [i, module] of order.entries()) {
        await progress(`Drafting “${module}”`, i, order.length);
        const reqs = inScope.filter((r) => r.module === module);
        const draft = await ai.draftBacklog({
          project: context,
          module,
          requirements: reqs.map((r) => ({ code: r.code, type: r.type, title: r.title, text: r.text })),
          existingItems,
          outOfScope,
        });
        drafts.set(module, { module, ...draft });
        for (const item of draft.items) existingItems.push({ epic: draft.epic.title, title: item.title, role: item.role, covers: item.covers });
      }
      await progress('Linking items and dependencies', order.length, order.length);
      // Epics in the spec's order, whatever order they were drafted in.
      await this.replaceWithDrafts(projectId, modules.map((m) => drafts.get(m)!), roles, loss);
      void projectsService.touch(projectId);
    });
  },

  /**
   * Writes drafted epics (after the foundation epic), links requirements by
   * code, resolves dependencies and links to existing items by title. A
   * module whose requirements all went to existing items gets no epic.
   * Refuses (409 `CONFIRMATION_REQUIRED`, nothing replaced) when more reviewed
   * work would go than `confirmed`, the loss agreed to when the job started:
   * work done while the AI drafted is never deleted unasked (test-plan spec §3.1).
   */
  async replaceWithDrafts(projectId: string, drafts: ModuleDraft[], roles: string[], confirmed: RegenerateLoss) {
    const { requirements } = await specsService.activeRequirements(projectId);
    const reqByCode = new Map(requirements.map((r) => [r.code.toUpperCase(), r.id]));
    const foundation = foundationItems(roles);

    await prisma.$transaction(async (tx) => {
      const loss = await regenerateLoss(tx, projectId);
      if (lossGrew(confirmed, loss)) {
        throw new HttpError(409, `Work was added while the backlog was drafted: ${lossMessage(loss)} Nothing was replaced: generate again to confirm.`, 'CONFIRMATION_REQUIRED', loss);
      }
      // Test cases go with their items (cascade; Project.testCaseSeq keeps going). Risks lose their
      // links to items: actions show "Item removed" and offer "Add to backlog" again (test-plan spec §3.1).
      await tx.riskAction.updateMany({ where: { risk: { projectId }, itemId: { not: null } }, data: { itemId: null } });
      await tx.risk.updateMany({ where: { projectId }, data: { relatedItemIds: '[]' } });
      await tx.epic.deleteMany({ where: { projectId } });
      const created: { id: string; title: string; deps: string[] }[] = [];
      const epics = [
        { module: null as string | null, epic: { title: 'Foundation', description: 'Work most projects need before and around the features. Remove what doesn’t apply.' }, items: foundation, template: true },
        ...drafts.filter((d) => d.items.length).map((d) => ({ ...d, template: false })),
      ];
      const linked = new Set<string>();
      const link = async (itemId: string, codes: string[]) => {
        const reqIds = [...new Set(codes.map((c) => reqByCode.get(c.toUpperCase())).filter((id): id is string => Boolean(id)))].filter((id) => !linked.has(`${itemId}:${id}`));
        for (const id of reqIds) linked.add(`${itemId}:${id}`);
        if (reqIds.length) await tx.itemRequirement.createMany({ data: reqIds.map((requirementId) => ({ itemId, requirementId })) });
      };
      for (const [position, d] of epics.entries()) {
        const epic = await tx.epic.create({ data: { projectId, title: d.epic.title, description: d.epic.description, module: d.module, position } });
        for (const [n, item] of d.items.entries()) {
          const row = await tx.item.create({
            data: {
              epicId: epic.id,
              type: item.type,
              title: item.title.slice(0, 200),
              description: item.description.slice(0, 8000),
              acceptanceCriteria: JSON.stringify(item.acceptanceCriteria.slice(0, 12)),
              points: snapPoints(item.points),
              pointsRationale: item.pointsRationale || null,
              role: roles.includes(item.role) ? item.role : roles[0]!,
              priority: item.priority,
              isTemplate: d.template,
              position: n,
            },
          });
          await link(row.id, item.covers);
          created.push({ id: row.id, title: row.title, deps: item.dependsOn });
        }
      }
      // Requirements given to items that already existed when the module was drafted.
      for (const d of drafts) {
        for (const l of d.alsoCovers) {
          const target = matchTitle(l.item, created);
          if (target) await link(target.id, l.covers);
        }
      }
      // Dependencies by title: exact (case and punctuation aside), else the most similar title.
      for (const c of created) {
        const resolved = new Set<string>();
        const unresolved: string[] = [];
        for (const title of c.deps) {
          const close = matchTitle(title, created)?.id;
          if (close && close !== c.id) resolved.add(close);
          else unresolved.push(title);
        }
        if (resolved.size) await tx.dependency.createMany({ data: [...resolved].map((toId) => ({ fromId: c.id, toId })) });
        if (unresolved.length) await tx.item.update({ where: { id: c.id }, data: { unresolvedDeps: JSON.stringify(unresolved) } });
      }
    });
    // An AI answer could still loop: drop the dependencies that close a cycle.
    await this.breakCycles(projectId);
  },

  async breakCycles(projectId: string) {
    for (let guard = 0; guard < 50; guard++) {
      const items = await prisma.item.findMany({ where: { epic: { projectId } }, include: { dependsOn: { select: { toId: true } } } });
      const result = orderItems(
        items.map((i) => ({ id: i.id, title: i.title, points: 1, role: 'x', priority: 'SHOULD' as const, epicOrder: 0, position: 0, dependsOn: i.dependsOn.map((d) => d.toId) })),
      );
      if (!('cycle' in result)) return;
      const [from, to] = [result.cycle[result.cycle.length - 1]!, result.cycle[0]!];
      await prisma.dependency.deleteMany({ where: { fromId: from, toId: to } });
    }
  },

  async createEpic(projectId: string, input: { title: string; description: string }) {
    await projectOf(projectId);
    const last = await prisma.epic.aggregate({ where: { projectId }, _max: { position: true } });
    await prisma.epic.create({ data: { projectId, title: input.title, description: input.description, position: (last._max.position ?? -1) + 1 } });
    return this.get(projectId);
  },

  async updateEpic(epicId: string, input: { title?: string; description?: string; position?: number }) {
    const epic = await prisma.epic.findUnique({ where: { id: epicId } });
    if (!epic) throw notFound('Epic');
    if (input.position !== undefined) {
      const epics = await prisma.epic.findMany({ where: { projectId: epic.projectId }, orderBy: { position: 'asc' }, select: { id: true } });
      const ids = epics.map((e) => e.id).filter((id) => id !== epicId);
      ids.splice(Math.max(0, Math.min(ids.length, Math.round(input.position))), 0, epicId);
      await prisma.$transaction(ids.map((id, position) => prisma.epic.update({ where: { id }, data: { position } })));
    }
    await prisma.epic.update({ where: { id: epicId }, data: { ...(input.title !== undefined ? { title: input.title } : {}), ...(input.description !== undefined ? { description: input.description } : {}) } });
    return this.get(epic.projectId);
  },

  async removeEpic(epicId: string) {
    const epic = await prisma.epic.findUnique({ where: { id: epicId } });
    if (!epic) throw notFound('Epic');
    await prisma.epic.delete({ where: { id: epicId } });
    return this.get(epic.projectId);
  },

  async createItem(input: ItemInput) {
    const epic = await prisma.epic.findUnique({ where: { id: input.epicId } });
    if (!epic) throw notFound('Epic');
    const last = await prisma.item.aggregate({ where: { epicId: epic.id }, _max: { position: true } });
    const item = await prisma.item.create({
      data: {
        epicId: epic.id,
        type: input.type,
        title: input.title,
        description: input.description,
        acceptanceCriteria: JSON.stringify(input.acceptanceCriteria),
        points: input.points,
        pointsRationale: input.pointsRationale,
        role: input.role,
        priority: input.priority,
        position: (last._max.position ?? -1) + 1,
      },
    });
    await this.setLinks(epic.projectId, item.id, input.requirementIds, input.dependsOn);
    return this.get(epic.projectId);
  },

  async updateItem(itemId: string, input: ItemPatch) {
    const item = await itemOrThrow(itemId);
    const projectId = item.epic.projectId;
    if (input.epicId && input.epicId !== item.epicId) {
      const target = await prisma.epic.findUnique({ where: { id: input.epicId } });
      if (!target || target.projectId !== projectId) throw notFound('Epic');
    }
    const before = criteriaOf(item.acceptanceCriteria);
    const after = input.acceptanceCriteria;
    const criteriaChanged = after !== undefined && JSON.stringify(after) !== JSON.stringify(before);
    await prisma.$transaction(async (tx) => {
      await tx.item.update({
        where: { id: itemId },
        data: {
          ...(input.epicId !== undefined ? { epicId: input.epicId } : {}),
          ...(input.type !== undefined ? { type: input.type } : {}),
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.acceptanceCriteria !== undefined ? { acceptanceCriteria: JSON.stringify(input.acceptanceCriteria) } : {}),
          ...(input.points !== undefined ? { points: input.points } : {}),
          ...(input.pointsRationale !== undefined ? { pointsRationale: input.pointsRationale } : {}),
          ...(input.role !== undefined ? { role: input.role } : {}),
          ...(input.priority !== undefined ? { priority: input.priority } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.needsReview !== undefined ? { needsReview: input.needsReview, ...(input.needsReview ? {} : { reviewNote: null }) } : {}),
        },
      });
      if (criteriaChanged) await relinkCases(tx, await tx.testCase.findMany({ where: { itemId }, select: relinkSelect }), before, after);
    });
    if (input.requirementIds !== undefined || input.dependsOn !== undefined) {
      await this.setLinks(projectId, itemId, input.requirementIds, input.dependsOn);
    }
    return this.get(projectId);
  },

  /** Requirements covered and dependencies (validated: same project, no cycle). */
  async setLinks(projectId: string, itemId: string, requirementIds?: string[], dependsOn?: string[]) {
    if (requirementIds) {
      const { active } = await specsService.activeRequirements(projectId);
      const valid = active
        ? await prisma.requirement.findMany({ where: { id: { in: requirementIds }, specVersionId: active.id }, select: { id: true } })
        : [];
      await prisma.$transaction([
        prisma.itemRequirement.deleteMany({ where: { itemId } }),
        prisma.itemRequirement.createMany({ data: valid.map((r) => ({ itemId, requirementId: r.id })) }),
      ]);
    }
    if (dependsOn) {
      const deps = [...new Set(dependsOn)].filter((d) => d !== itemId);
      const valid = await prisma.item.findMany({ where: { id: { in: deps }, epic: { projectId } }, select: { id: true } });
      await assertNoCycle(projectId, { itemId, dependsOn: valid.map((v) => v.id) });
      await prisma.$transaction([
        prisma.dependency.deleteMany({ where: { fromId: itemId } }),
        prisma.dependency.createMany({ data: valid.map((v) => ({ fromId: itemId, toId: v.id })) }),
        prisma.item.update({ where: { id: itemId }, data: { unresolvedDeps: '[]' } }),
      ]);
    }
  },

  async removeItem(itemId: string) {
    const item = await itemOrThrow(itemId);
    await prisma.item.delete({ where: { id: itemId } });
    return this.get(item.epic.projectId);
  },

  /** Drag and drop: to an epic, at an index. */
  async moveItem(itemId: string, input: { epicId: string; position: number }) {
    const item = await itemOrThrow(itemId);
    const target = await prisma.epic.findUnique({ where: { id: input.epicId } });
    if (!target || target.projectId !== item.epic.projectId) throw notFound('Epic');
    const siblings = await prisma.item.findMany({ where: { epicId: target.id, id: { not: itemId } }, orderBy: { position: 'asc' }, select: { id: true } });
    const ids = siblings.map((s) => s.id);
    ids.splice(Math.max(0, Math.min(ids.length, Math.round(input.position))), 0, itemId);
    await reindex(target.id, ids);
    if (item.epicId !== target.id) {
      const old = await prisma.item.findMany({ where: { epicId: item.epicId }, orderBy: { position: 'asc' }, select: { id: true } });
      await reindex(item.epicId, old.map((o) => o.id));
    }
    return this.get(item.epic.projectId);
  },

  /** One item becomes several: same epic, role, priority and requirements; the parts chain (each waits for the previous). */
  async splitItem(itemId: string, parts: { title: string; points: number }[]) {
    const item = await prisma.item.findUnique({ where: { id: itemId }, include: { epic: true, requirements: true, requiredBy: true } });
    if (!item) throw notFound('Item');
    await prisma.$transaction(async (tx) => {
      await tx.item.updateMany({ where: { epicId: item.epicId, position: { gt: item.position } }, data: { position: { increment: parts.length - 1 } } });
      await tx.item.update({ where: { id: itemId }, data: { title: parts[0]!.title, points: parts[0]!.points } });
      let previous = itemId;
      for (const [n, part] of parts.slice(1).entries()) {
        const row = await tx.item.create({
          data: {
            epicId: item.epicId,
            type: item.type,
            title: part.title,
            description: item.description,
            acceptanceCriteria: item.acceptanceCriteria,
            points: part.points,
            role: item.role,
            priority: item.priority,
            position: item.position + n + 1,
          },
        });
        await tx.itemRequirement.createMany({ data: item.requirements.map((r) => ({ itemId: row.id, requirementId: r.requirementId })) });
        await tx.dependency.create({ data: { fromId: row.id, toId: previous } });
        previous = row.id;
      }
      // Whoever waited for the item now waits for its last part.
      if (previous !== itemId) {
        for (const d of item.requiredBy) {
          await tx.dependency.delete({ where: { fromId_toId: { fromId: d.fromId, toId: itemId } } });
          await tx.dependency.upsert({ where: { fromId_toId: { fromId: d.fromId, toId: previous } }, create: { fromId: d.fromId, toId: previous }, update: {} });
        }
      }
    });
    return this.get(item.epic.projectId);
  },

  /** Several items become the first one: points added (snapped), criteria, requirements and dependencies combined. */
  async mergeItems(ids: string[]) {
    const items = await prisma.item.findMany({
      where: { id: { in: ids } },
      include: { epic: true, requirements: true, dependsOn: true, requiredBy: true },
      orderBy: [{ epic: { position: 'asc' } }, { position: 'asc' }],
    });
    if (items.length !== ids.length) throw notFound('Item');
    const projectId = items[0]!.epic.projectId;
    if (items.some((i) => i.epic.projectId !== projectId)) throw unprocessable('Pick items of the same project.');
    const [keep, ...rest] = items;
    const restIds = new Set(rest.map((r) => r.id));
    const combined = items.flatMap((i) => criteriaOf(i.acceptanceCriteria));
    const criteria = combined.slice(0, 12);
    const cut = combined.slice(12);
    const points = snapPoints(items.reduce((n, i) => n + i.points, 0));
    if (points > 13) throw unprocessable('Together they’re over 13 points: too big for one item.');
    // An item mitigates at most one risk action (RiskAction.itemId is unique): two can't become one.
    const actions = await prisma.riskAction.findMany({ where: { itemId: { in: ids } }, select: { id: true, itemId: true, risk: { select: { code: true } } } });
    if (actions.length > 1) {
      const codes = [...new Set(actions.map((a) => a.risk.code))].sort(compareCodes);
      const named = codes.length === 1 ? `${codes[0]} is` : `${codes.slice(0, -1).join(', ')} and ${codes.at(-1)} are`;
      throw unprocessable(`${named} mitigated by ${actions.length === 2 ? 'two' : actions.length} of these items: merge refused.`);
    }
    const cases = await prisma.testCase.findMany({ where: { itemId: { in: ids } }, select: relinkSelect });
    await prisma.$transaction(async (tx) => {
      // test-plan spec §3.1, before the merged-away items are deleted: the mitigation link, the test cases
      // (codes unchanged), their criteria over the combined list, and the risks' related items move to the kept item.
      const moved = actions.find((a) => a.itemId !== keep!.id);
      if (moved) await tx.riskAction.update({ where: { id: moved.id }, data: { itemId: keep!.id } });
      await tx.testCase.updateMany({ where: { itemId: { in: [...restIds] } }, data: { itemId: keep!.id } });
      // Cases whose criterion fell past the 12 lose their link and are flagged removed.
      for (const item of items) await relinkCases(tx, cases.filter((c) => c.itemId === item.id), criteriaOf(item.acceptanceCriteria), criteria, cut);
      const risks = await tx.risk.findMany({ where: { projectId }, select: { id: true, relatedItemIds: true } });
      for (const risk of risks) {
        const related = parseJson(risk.relatedItemIds, stringList, []);
        if (!related.some((id) => restIds.has(id))) continue;
        const next = [...new Set(related.map((id) => (restIds.has(id) ? keep!.id : id)))];
        await tx.risk.update({ where: { id: risk.id }, data: { relatedItemIds: JSON.stringify(next) } });
      }
      await tx.item.update({
        where: { id: keep!.id },
        data: { points, acceptanceCriteria: JSON.stringify(criteria), description: items.map((i) => i.description).filter(Boolean).join('\n\n').slice(0, 8000) },
      });
      const reqs = new Set(items.flatMap((i) => i.requirements.map((r) => r.requirementId)));
      const deps = new Set(items.flatMap((i) => i.dependsOn.map((d) => d.toId)).filter((d) => d !== keep!.id && !restIds.has(d)));
      const waiters = new Set(items.flatMap((i) => i.requiredBy.map((d) => d.fromId)).filter((d) => d !== keep!.id && !restIds.has(d)));
      await tx.item.deleteMany({ where: { id: { in: [...restIds] } } });
      await tx.itemRequirement.deleteMany({ where: { itemId: keep!.id } });
      await tx.itemRequirement.createMany({ data: [...reqs].map((requirementId) => ({ itemId: keep!.id, requirementId })) });
      await tx.dependency.deleteMany({ where: { OR: [{ fromId: keep!.id }, { toId: keep!.id }] } });
      await tx.dependency.createMany({ data: [...deps].map((toId) => ({ fromId: keep!.id, toId })) });
      await tx.dependency.createMany({ data: [...waiters].map((fromId) => ({ fromId, toId: keep!.id })) });
    });
    await this.breakCycles(projectId);
    return this.get(projectId);
  },

  /** Asks the AI for a new estimate (not saved: the editor shows it, the user applies it). */
  async estimate(itemId: string) {
    const item = await prisma.item.findUnique({ where: { id: itemId }, include: { epic: { include: { project: true } }, requirements: { include: { requirement: true } } } });
    if (!item) throw notFound('Item');
    const project = item.epic.project;
    const ai = await getAi().catch((error: unknown) => {
      throw new HttpError(409, error instanceof Error ? error.message : 'The AI isn’t set up.', 'AI_NOT_CONFIGURED');
    });
    const result = await ai
      .estimate({
        project: { name: project.name, clientName: project.clientName, context: project.context, roles: projectRoles(project.rolesJson) },
        item: { title: item.title, description: item.description, acceptanceCriteria: JSON.parse(item.acceptanceCriteria) as string[], role: item.role, points: item.points },
        requirements: item.requirements.map((r) => ({ code: r.requirement.code, title: r.requirement.title, text: r.requirement.text })),
      })
      .catch((error: unknown) => {
        throw new HttpError(502, error instanceof Error ? error.message : 'The estimate failed.', 'AI_ERROR');
      });
    return { points: snapPoints(result.points), rationale: result.rationale };
  },
};
