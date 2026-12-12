import 'server-only';
import { strToU8, zipSync, type Zippable } from 'fflate';
import type { z } from 'zod';
import type { Prisma } from '~/generated/prisma/client';
import { prisma } from '~/server/config/prisma';
import { HttpError, notFound, notReady, unprocessable } from '~/server/http/errors';
import { dodSchema, parseJson, presentDod, presentTestCase, riskScore, stringList } from '~/server/presenters';
import { getAi } from '~/server/modules/ai';
import type { TestCaseItem } from '~/server/modules/ai/types';
import { jobsService } from '~/server/modules/jobs/jobs.service';
import { planService } from '~/server/modules/plan/plan.service';
import { projectRoles, projectsService } from '~/server/modules/projects/projects.service';
import { specsService } from '~/server/modules/specs/specs.service';
import { itemTypeSchema, prioritySchema, requirementTypeSchema, type DraftTestCase, type Priority, type TestKind } from '~/lib/ai-schemas';
import { compareCodes } from '~/lib/format';
import { toIso } from '~/lib/planner/dates';
import { levelOf } from '~/lib/risk/risk-matrix';
import { applyDodEdit, dodOrDefaults } from '~/lib/tests/dod';
import { exitCriteria, type ExitCase, type ExitItem } from '~/lib/tests/exit-criteria';
import { clipCases, criteriaWithoutCase, defaultPriority, formatCodes, tiedRiskLevel, withoutTakenMains } from '~/lib/tests/test-cases';
import { BULK_NOTE, testCasesCsv, testCsvFileName } from '~/lib/tests/test-csv';
import { playwrightFiles, playwrightZipName } from '~/lib/tests/playwright-export';
import { planCounts, type CountCase, type CountItem } from '~/lib/tests/test-stats';
import { riskStatusSchema, type RiskLevel, type RiskStatus } from '~/schemas/risks';
import type { createTestCaseBody, DodInput, Language, recordResultsBody, testCasePatch, TestScope } from '~/schemas/tests';
import type { DodDto, SprintState, TestCaseDto, TestPlanDto, TestPlanItemDto } from '~/types';

/**
 * The test plan (test-plan spec §3.1–3.5): test cases drafted by Claude from
 * each acceptance criterion (job `TEST_CASES`), edited and reviewed by hand,
 * their last results per sprint, the Definition of Done and the CSV for QA.
 * Codes, priorities, clipping and exit criteria are decided by code
 * (`src/lib/tests`), never by the model.
 */

/** Items per AI call (test-plan spec §3.1). */
const CHUNK = 12;

/** Field lengths a drafted case is cut to, as the edit form allows (`src/schemas/tests.ts`). */
const MAX = { title: 200, text: 1000, step: 500, steps: 8 } as const;

/** Stored in `resultNote` when a reviewed case's steps or expected result change after a run (test-plan spec §3.1). */
const TEXT_CHANGED_NOTE = 'Text changed since the run';

const clip = (text: string, max: number) => text.trim().slice(0, max);

const stateOf = (start: string, end: string, today = toIso(Date.now())): SprintState => (today < start ? 'upcoming' : today > end ? 'ended' : 'active');

const RESULT_RESET = { result: 'NOT_RUN', resultNote: null, defectKey: null, resultSprint: null, resultAt: null } as const;

async function projectOf(projectId: string) {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw notFound('Project');
  return project;
}

async function assertAi() {
  try {
    return await getAi();
  } catch (error) {
    throw new HttpError(409, error instanceof Error ? error.message : 'The AI isn’t set up.', 'AI_NOT_CONFIGURED');
  }
}

/** Codes a case may cite: the requirements of the active spec version. */
async function assertKnownCodes(projectId: string, codes: string[]) {
  if (!codes.length) return;
  const { requirements } = await specsService.activeRequirements(projectId);
  const known = new Set(requirements.map((r) => r.code));
  const unknown = codes.filter((c) => !known.has(c));
  if (unknown.length) throw unprocessable(`No requirement has the code ${unknown.join(', ')}.`, { field: 'requirementCodes' });
}

function assertCriterion(index: number | null, criteria: string[]) {
  if (index !== null && index >= criteria.length) throw unprocessable('Pick one of the item’s acceptance criteria.', { field: 'criterionIndex' });
}

/**
 * The level of the highest open risk tied to each item, through
 * `Risk.relatedItemIds` or a `RiskAction` (risk-based testing, test-plan spec §3.1).
 */
async function riskLevels(projectId: string): Promise<(itemId: string) => RiskLevel | null> {
  const risks = await prisma.risk.findMany({
    where: { projectId, status: { in: ['OPEN', 'MITIGATING'] } },
    select: { status: true, probability: true, impact: true, relatedItemIds: true, actions: { select: { itemId: true } } },
  });
  const tied = new Map<string, { status: RiskStatus; level: RiskLevel }[]>();
  for (const risk of risks) {
    const entry = { status: riskStatusSchema.catch('OPEN').parse(risk.status), level: levelOf(riskScore(risk.probability), riskScore(risk.impact)) };
    const ids = new Set([...parseJson(risk.relatedItemIds, stringList, []), ...risk.actions.flatMap((a) => (a.itemId ? [a.itemId] : []))]);
    for (const id of ids) tied.set(id, [...(tied.get(id) ?? []), entry]);
  }
  return (itemId) => tiedRiskLevel(tied.get(itemId) ?? []);
}

/** An item the job drafts for, with what it keeps (reviewed and manual cases). */
type Target = {
  id: string;
  title: string;
  ai: Omit<TestCaseItem, 'ref'>;
  priority: Priority;
  criteria: string[];
  coveredCodes: Set<string>;
  /** Criteria that keep a `MAIN` case: no second one is added. */
  keptMains: Set<number>;
};

type NewCase = Omit<Prisma.TestCaseCreateManyInput, 'projectId' | 'code' | 'position' | 'kind' | 'criterionIndex'> & { kind: TestKind; criterionIndex: number | null };

/**
 * One item's drafted cases as rows (test-plan spec §6.1): criterion number →
 * index, `MAIN` cases for criteria that keep one dropped, the per-item cap
 * (`clipCases`, never a `MAIN`), `UNIT` forced `AUTOMATED`, requirement codes
 * only on non-functional cases and only the item's, field lengths, and the
 * priority from code.
 */
function rowsOf(cases: DraftTestCase[], target: Target, riskLevel: RiskLevel | null): NewCase[] {
  const linked = cases
    .map((c) => ({ ...c, index: c.criterion !== null && c.criterion >= 1 && c.criterion <= target.criteria.length ? c.criterion - 1 : null }))
    .filter((c) => !(c.kind === 'MAIN' && c.index !== null && target.keptMains.has(c.index)));
  return clipCases(linked).map((c) => ({
    itemId: target.id,
    title: clip(c.title, MAX.title),
    kind: c.kind,
    level: c.level,
    mode: c.level === 'UNIT' ? 'AUTOMATED' : c.mode,
    priority: defaultPriority(target.priority, c.kind, riskLevel),
    criterionIndex: c.index,
    criterionText: c.index !== null ? target.criteria[c.index]! : '',
    requirementCodes: JSON.stringify(c.kind === 'NON_FUNCTIONAL' ? [...new Set(c.requirementCodes)].filter((code) => target.coveredCodes.has(code)) : []),
    preconditions: clip(c.preconditions, MAX.text),
    steps: JSON.stringify(c.steps.map((s) => clip(s, MAX.step)).filter(Boolean).slice(0, MAX.steps)),
    expected: clip(c.expected, MAX.text),
    testData: clip(c.testData, MAX.text),
    status: 'DRAFT',
    source: 'AI',
  }));
}

/**
 * Replaces the AI drafts of `itemIds` with `rows`, in one transaction that
 * takes the codes from `Project.testCaseSeq` (only goes up, test-plan spec
 * §3.1). Items deleted while the job ran are skipped.
 */
async function writeDrafts(projectId: string, itemIds: string[], rows: NewCase[]) {
  await prisma.$transaction(async (tx) => {
    const alive = new Set((await tx.item.findMany({ where: { id: { in: itemIds } }, select: { id: true } })).map((i) => i.id));
    await tx.testCase.deleteMany({ where: { itemId: { in: [...alive] }, status: 'DRAFT', source: 'AI' } });
    // Read again here: a draft reviewed (or a case written by hand) since the job started keeps its
    // criterion, so one MAIN per criterion holds (test-plan spec §3.1).
    const mains = await tx.testCase.findMany({ where: { itemId: { in: [...alive] }, kind: 'MAIN', criterionIndex: { not: null } }, select: { itemId: true, criterionIndex: true } });
    const kept = withoutTakenMains(rows.filter((r) => alive.has(r.itemId)), mains);
    if (!kept.length) return;
    const { testCaseSeq } = await tx.project.update({ where: { id: projectId }, data: { testCaseSeq: { increment: kept.length } }, select: { testCaseSeq: true } });
    const codes = formatCodes('TC', testCaseSeq - kept.length + 1, kept.length, 3);
    const last = await tx.testCase.groupBy({ by: ['itemId'], where: { itemId: { in: [...alive] } }, _max: { position: true } });
    const next = new Map(last.map((l) => [l.itemId, (l._max.position ?? -1) + 1]));
    await tx.testCase.createMany({
      data: kept.map((row, i) => {
        const position = next.get(row.itemId) ?? 0;
        next.set(row.itemId, position + 1);
        return { ...row, projectId, code: codes[i]!, position };
      }),
    });
  });
}

const planInclude = {
  requirements: { select: { requirement: { select: { code: true } } } },
  riskAction: { select: { risk: { select: { code: true } } } },
  testCases: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] },
} as const satisfies Prisma.ItemInclude;

export const testsService = {
  async get(projectId: string): Promise<TestPlanDto> {
    const project = await projectOf(projectId);
    const [epics, mappings, plan, levelOfItem] = await Promise.all([
      prisma.epic.findMany({ where: { projectId }, orderBy: { position: 'asc' }, include: { items: { orderBy: { position: 'asc' }, include: planInclude } } }),
      prisma.jiraMapping.findMany({ where: { projectId, localType: 'ITEM' }, select: { localId: true, jiraKey: true } }),
      planService.plan(projectId),
      riskLevels(projectId),
    ]);
    const keys = new Map(mappings.map((m) => [m.localId, m.jiraKey]));
    const placement = plan.state === 'ok' ? plan.plan.placement : {};

    const items: TestPlanItemDto[] = [];
    const dtos: TestPlanDto['epics'] = epics.map((epic) => {
      const list = epic.items.map((row): TestPlanItemDto => {
        const criteria = parseJson(row.acceptanceCriteria, stringList, []);
        const cases = row.testCases.map(presentTestCase);
        const status = row.status === 'DESCOPED' ? 'DESCOPED' : 'ACTIVE';
        return {
          id: row.id,
          title: row.title,
          type: itemTypeSchema.catch('STORY').parse(row.type),
          priority: prioritySchema.catch('SHOULD').parse(row.priority),
          role: row.role,
          isTemplate: row.isTemplate,
          riskCode: row.riskAction?.risk.code ?? null,
          riskLevel: levelOfItem(row.id),
          status,
          jiraKey: keys.get(row.id) ?? null,
          sprintIndex: status === 'ACTIVE' ? (placement[row.id] ?? null) : null,
          acceptanceCriteria: criteria,
          requirementCodes: [...new Set(row.requirements.map((l) => l.requirement.code))].sort(compareCodes),
          uncoveredCriteria: criteriaWithoutCase(criteria.length, cases),
          cases,
        };
      });
      items.push(...list);
      const live = list.filter((i) => i.status === 'ACTIVE').flatMap((i) => i.cases);
      return {
        id: epic.id,
        title: epic.title,
        read: { seen: live.filter((c) => c.seenAt !== null).length, total: live.length },
        // Items with nothing to test and no case are listed apart (noCriteria) or not at all.
        items: list.filter((i) => i.acceptanceCriteria.length > 0 || i.cases.length > 0),
      };
    });

    const testable = (i: TestPlanItemDto) => i.status === 'ACTIVE' && !i.isTemplate && i.riskCode === null;
    const cases = items.flatMap((i) => i.cases);
    const countItems: (CountItem & ExitItem)[] = items.map((i) => ({
      id: i.id,
      priority: i.priority,
      status: i.status,
      isTemplate: i.isTemplate,
      isMitigation: i.riskCode !== null,
      criteriaCount: i.acceptanceCriteria.length,
    }));
    const countCases: (CountCase & ExitCase)[] = cases.map((c) => ({
      itemId: c.itemId,
      status: c.status,
      priority: c.priority,
      result: c.result,
      criterionIndex: c.criterionIndex,
      seen: c.seenAt !== null,
      needsReview: c.needsReview,
    }));
    const sprints = plan.state === 'ok' ? plan.plan.sprints : [];
    return {
      epics: dtos.filter((e) => e.items.length > 0),
      noCriteria: items.filter((i) => testable(i) && !i.acceptanceCriteria.length).map((i) => ({ id: i.id, title: i.title, priority: i.priority, riskLevel: i.riskLevel })),
      dod: presentDod(project.dodJson, dodOrDefaults(null)),
      exit: Object.fromEntries(
        sprints.map((s) => {
          const ids = new Set(s.itemIds);
          return [s.index, exitCriteria({ items: countItems.filter((i) => ids.has(i.id)), cases: countCases.filter((c) => ids.has(c.itemId)) })];
        }),
      ),
      counts: planCounts(countItems, countCases),
      sprints: sprints.map((s) => ({
        index: s.index,
        name: plan.state === 'ok' ? (plan.names[s.index]?.name ?? '') : '',
        start: s.start,
        end: s.end,
        state: stateOf(s.start, s.end),
      })),
    };
  },

  /**
   * "Draft test cases" (test-plan spec §3.1): one AI call per epic, items
   * chunked by 12. Only active, non-template, non-mitigation items with
   * criteria go in; `missing` takes those with no case, `must` the MUST ones
   * of those, `all` every one. `itemIds` narrows the run to these items
   * ("Draft cases for this item"), still within the scope. A run replaces
   * only the AI drafts of the items it covers.
   */
  async generate(projectId: string, input: { scope: TestScope; itemIds?: string[] | undefined }) {
    const project = await projectOf(projectId);
    if (!(await prisma.item.count({ where: { epic: { projectId } } }))) throw notReady('Generate the backlog first.');
    if (input.itemIds) {
      const picked = await prisma.item.findMany({
        where: { id: { in: input.itemIds }, epic: { projectId } },
        select: { title: true, status: true, isTemplate: true, acceptanceCriteria: true, riskAction: { select: { id: true } } },
      });
      if (picked.length !== new Set(input.itemIds).size) throw notFound('Item');
      for (const item of picked) {
        if (item.status === 'DESCOPED') throw unprocessable(`“${item.title}” is descoped: bring it back first.`);
        if (item.isTemplate) throw unprocessable(`“${item.title}” is a template item: write its cases by hand.`);
        if (item.riskAction) throw unprocessable(`“${item.title}” is mitigation work: write its cases by hand.`);
        if (!parseJson(item.acceptanceCriteria, stringList, []).length) throw unprocessable(`“${item.title}” has no acceptance criteria: add some, or write cases by hand.`);
      }
    }
    await assertAi();
    const roles = projectRoles(project.rolesJson);
    const only = input.itemIds ? new Set(input.itemIds) : null;

    return jobsService.start({ projectId, kind: 'TEST_CASES', targetId: input.itemIds?.length === 1 ? input.itemIds[0]! : null }, async ({ progress }) => {
      const ai = await getAi();
      const levelOfItem = await riskLevels(projectId);
      const epics = await prisma.epic.findMany({
        where: { projectId },
        orderBy: { position: 'asc' },
        include: {
          items: {
            orderBy: { position: 'asc' },
            include: {
              requirements: { select: { requirement: { select: { code: true, type: true, text: true } } } },
              riskAction: { select: { id: true } },
              testCases: { select: { kind: true, status: true, source: true, criterionIndex: true, requirementCodes: true } },
            },
          },
        },
      });
      const replaced = (c: { status: string; source: string }) => c.status === 'DRAFT' && c.source === 'AI';
      const work = epics.flatMap((epic) => {
        const targets: Target[] = epic.items.flatMap((item) => {
          const criteria = parseJson(item.acceptanceCriteria, stringList, []);
          const priority = prioritySchema.catch('SHOULD').parse(item.priority);
          const eligible = item.status === 'ACTIVE' && !item.isTemplate && !item.riskAction && criteria.length > 0;
          const inScope = input.scope === 'all' || (!item.testCases.length && (input.scope === 'missing' || priority === 'MUST'));
          if (!eligible || !inScope || (only && !only.has(item.id))) return [];
          const requirements = [...new Map(item.requirements.map((l) => [l.requirement.code, l.requirement])).values()];
          return [
            {
              id: item.id,
              title: item.title,
              priority,
              criteria,
              coveredCodes: new Set(requirements.map((r) => r.code)),
              keptMains: new Set(item.testCases.filter((c) => !replaced(c) && c.kind === 'MAIN' && c.criterionIndex !== null).map((c) => c.criterionIndex!)),
              ai: {
                type: itemTypeSchema.catch('STORY').parse(item.type),
                title: item.title,
                description: item.description,
                role: item.role,
                acceptanceCriteria: criteria,
                requirements: requirements.map((r) => ({ code: r.code, type: requirementTypeSchema.catch('FEATURE').parse(r.type), text: r.text })),
              },
            },
          ];
        });
        if (!targets.length) return [];
        const targetIds = new Set(targets.map((t) => t.id));
        // Non-functional codes the epic's kept cases already check: no second case for them.
        const checked = new Set(
          epic.items.flatMap((item) =>
            item.testCases.filter((c) => c.kind === 'NON_FUNCTIONAL' && !(targetIds.has(item.id) && replaced(c))).flatMap((c) => parseJson(c.requirementCodes, stringList, [])),
          ),
        );
        const chunks = Array.from({ length: Math.ceil(targets.length / CHUNK) }, (_, n) => targets.slice(n * CHUNK, (n + 1) * CHUNK));
        return chunks.map((chunk) => ({ epic: epic.title, chunk, checked }));
      });

      const context = { name: project.name, clientName: project.clientName, context: project.context, roles };
      for (const [n, { epic, chunk, checked }] of work.entries()) {
        await progress(`Drafting test cases for “${epic}”`, n, work.length);
        const refs = chunk.map((target, i) => ({ ref: `I${i + 1}`, target }));
        const draft = await ai.draftTestCases({
          project: context,
          epic,
          items: refs.map(({ ref, target }) => ({ ref, ...target.ai })),
          checkedCodes: [...checked],
        });
        const byRef = new Map(draft.items.map((entry) => [entry.ref, entry.cases]));
        const rows = refs.flatMap(({ ref, target }) => rowsOf(byRef.get(ref) ?? [], target, levelOfItem(target.id)));
        for (const row of rows) if (row.kind === 'NON_FUNCTIONAL') for (const code of parseJson(row.requirementCodes, stringList, [])) checked.add(code);
        await writeDrafts(projectId, chunk.map((t) => t.id), rows);
      }
      void projectsService.touch(projectId);
    });
  },

  /** A case written by hand (source `MANUAL`): its code comes from the same counter as the job's. */
  async createCase(input: z.output<typeof createTestCaseBody>): Promise<TestCaseDto> {
    const item = await prisma.item.findUnique({ where: { id: input.itemId }, select: { id: true, acceptanceCriteria: true, epic: { select: { projectId: true } } } });
    if (!item) throw notFound('Item');
    const projectId = item.epic.projectId;
    const criteria = parseJson(item.acceptanceCriteria, stringList, []);
    assertCriterion(input.criterionIndex, criteria);
    await assertKnownCodes(projectId, input.requirementCodes);
    const row = await prisma.$transaction(async (tx) => {
      const { testCaseSeq } = await tx.project.update({ where: { id: projectId }, data: { testCaseSeq: { increment: 1 } }, select: { testCaseSeq: true } });
      const last = await tx.testCase.aggregate({ where: { itemId: item.id }, _max: { position: true } });
      return tx.testCase.create({
        data: {
          projectId,
          itemId: item.id,
          code: formatCodes('TC', testCaseSeq, 1, 3)[0]!,
          title: input.title,
          kind: input.kind,
          level: input.level,
          mode: input.level === 'UNIT' ? 'AUTOMATED' : input.mode,
          priority: input.priority,
          criterionIndex: input.criterionIndex,
          criterionText: input.criterionIndex !== null ? criteria[input.criterionIndex]! : '',
          requirementCodes: JSON.stringify(input.requirementCodes),
          preconditions: input.preconditions,
          steps: JSON.stringify(input.steps),
          expected: input.expected,
          testData: input.testData,
          source: 'MANUAL',
          // Whoever wrote it has read it.
          seenAt: new Date(),
          position: (last._max.position ?? -1) + 1,
        },
      });
    });
    void projectsService.touch(projectId);
    return presentTestCase(row);
  },

  /**
   * Edits a case (test-plan spec §3.1). A reviewed case stays reviewed;
   * changing its steps or expected result after a run resets the result
   * ("Text changed since the run"). Back to draft resets the result too.
   */
  async updateCase(caseId: string, patch: z.output<typeof testCasePatch>): Promise<TestCaseDto> {
    const current = await prisma.testCase.findUnique({ where: { id: caseId }, include: { item: { select: { acceptanceCriteria: true } } } });
    if (!current) throw notFound('Test case');
    const kind = patch.kind ?? current.kind;
    const level = patch.level ?? current.level;
    if (level === 'UNIT' && patch.mode === 'MANUAL') throw unprocessable('Unit tests are automated', { field: 'mode' });
    if (kind !== 'NON_FUNCTIONAL' && patch.requirementCodes?.length) throw unprocessable('Only non-functional cases cite requirements', { field: 'requirementCodes' });
    if (patch.requirementCodes) await assertKnownCodes(current.projectId, patch.requirementCodes);
    const criteria = parseJson(current.item.acceptanceCriteria, stringList, []);
    if (patch.criterionIndex !== undefined) assertCriterion(patch.criterionIndex, criteria);

    const status = patch.status ?? current.status;
    const steps = patch.steps ? JSON.stringify(patch.steps) : current.steps;
    const expected = patch.expected ?? current.expected;
    const textChanged = steps !== current.steps || expected !== current.expected;

    const data: Prisma.TestCaseUpdateInput = {
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
      ...(patch.level !== undefined ? { level: patch.level } : {}),
      ...(patch.mode !== undefined ? { mode: patch.mode } : {}),
      ...(level === 'UNIT' ? { mode: 'AUTOMATED' } : {}),
      ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
      ...(patch.requirementCodes !== undefined ? { requirementCodes: JSON.stringify(patch.requirementCodes) } : {}),
      ...(kind !== 'NON_FUNCTIONAL' ? { requirementCodes: '[]' } : {}),
      ...(patch.criterionIndex !== undefined
        ? { criterionIndex: patch.criterionIndex, criterionText: patch.criterionIndex !== null ? criteria[patch.criterionIndex]! : '' }
        : {}),
      ...(patch.preconditions !== undefined ? { preconditions: patch.preconditions } : {}),
      ...(patch.steps !== undefined ? { steps } : {}),
      ...(patch.expected !== undefined ? { expected } : {}),
      ...(patch.testData !== undefined ? { testData: patch.testData } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.seen && !current.seenAt ? { seenAt: new Date() } : {}),
      ...(patch.needsReview !== undefined ? { needsReview: patch.needsReview, ...(patch.needsReview ? {} : { reviewNote: null }) } : {}),
      // Only a reviewed case has a result; a new text means the old run checked another case.
      ...(status === 'DRAFT' && current.result !== 'NOT_RUN' ? RESULT_RESET : {}),
      ...(status === 'REVIEWED' && textChanged && current.result !== 'NOT_RUN' ? { ...RESULT_RESET, resultNote: TEXT_CHANGED_NOTE } : {}),
    };
    const row = await prisma.testCase.update({ where: { id: caseId }, data });
    return presentTestCase(row);
  },

  async removeCase(caseId: string) {
    const row = await prisma.testCase.findUnique({ where: { id: caseId }, select: { id: true } });
    if (!row) throw notFound('Test case');
    // Codes are never reused: Project.testCaseSeq doesn't go down.
    await prisma.testCase.delete({ where: { id: caseId } });
  },

  /** "Mark reviewed" for one or many cases: drafts become reviewed. */
  async review(ids: string[]) {
    const { count } = await prisma.testCase.updateMany({ where: { id: { in: ids }, status: 'DRAFT' }, data: { status: 'REVIEWED' } });
    return { count };
  },

  /**
   * Results of a sprint's run (test-plan spec §3.5). Reviewed cases only (422
   * for a draft). A defect key and a note are kept for failed and blocked
   * cases; `bulk` ("Mark the rest as passed") stores its own note so exports
   * don't pass it off as a case-by-case run.
   */
  async recordResults(input: z.output<typeof recordResultsBody>) {
    const ids = [...new Set(input.results.map((r) => r.id))];
    const cases = await prisma.testCase.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, status: true, result: true, projectId: true } });
    if (cases.length !== ids.length) throw notFound('Test case');
    if (new Set(cases.map((c) => c.projectId)).size > 1) throw unprocessable('Record results for one project at a time.');
    const drafts = cases.filter((c) => c.status !== 'REVIEWED').map((c) => c.code).sort(compareCodes);
    if (drafts.length) {
      throw unprocessable(
        `${drafts.join(', ')} ${drafts.length === 1 ? 'is still a draft: review it' : 'are still drafts: review them'} before recording a result.`,
        { codes: drafts },
      );
    }
    if (input.details) {
      // A note or a defect fixed later: the run stays in the sprint and at the time it was recorded.
      const byId = new Map(cases.map((c) => [c.id, c]));
      const moved = input.results.filter((r) => (r.result !== 'FAILED' && r.result !== 'BLOCKED') || byId.get(r.id)!.result !== r.result);
      if (moved.length) throw unprocessable(`The result of ${moved.map((r) => byId.get(r.id)!.code).join(', ')} changed since: record it again.`);
    }
    const at = new Date();
    await prisma.$transaction(
      input.results.map((r) => {
        const flagged = r.result === 'FAILED' || r.result === 'BLOCKED';
        const data: Prisma.TestCaseUpdateInput = input.details
          ? { resultNote: r.note || null, defectKey: r.defectKey ?? null }
          : r.result === 'NOT_RUN'
            ? RESULT_RESET
            : {
                result: r.result,
                resultNote: input.bulk && r.result === 'PASSED' ? BULK_NOTE : flagged ? r.note || null : null,
                defectKey: flagged ? (r.defectKey ?? null) : null,
                resultSprint: input.sprintIndex,
                resultAt: at,
              };
        return prisma.testCase.update({ where: { id: r.id }, data });
      }),
    );
    void projectsService.touch(cases[0]!.projectId);
    return { count: input.results.length };
  },

  /** Saves the Definition of Done (test-plan spec §3.2); null goes back to the defaults. */
  async saveDod(projectId: string, input: DodInput): Promise<DodDto> {
    const project = await projectOf(projectId);
    const own = parseJson(project.dodJson, dodSchema.nullable(), null);
    const next = applyDodEdit(dodOrDefaults(own), input.criteria);
    const dodJson = next ? JSON.stringify(next) : null;
    await prisma.project.update({ where: { id: projectId }, data: { dodJson } });
    return presentDod(dodJson, dodOrDefaults(null));
  },

  /** The CSV for QA (test-plan spec §3.4): the *cahier de recette* in French. */
  async csv(projectId: string, lang: Language, drafts: boolean) {
    const project = await projectOf(projectId);
    const plan = await this.get(projectId);
    const body = `﻿${testCasesCsv(plan, lang, { drafts })}`; // BOM: Excel reads UTF-8 correctly
    return { body, fileName: testCsvFileName(project.name, lang) };
  },

  /**
   * The Playwright skeletons as a zip (test-plan spec §3.4, wave 5c): one
   * `e2e/<nn>-<epic>.spec.ts` per epic with reviewed automated E2E cases.
   */
  async playwright(projectId: string) {
    const project = await projectOf(projectId);
    const plan = await this.get(projectId);
    const files = playwrightFiles({ projectName: project.name, date: toIso(Date.now()), epics: plan.epics });
    if (!files.length) throw notReady('No reviewed automated end-to-end case to export: review one first.');
    const zippable: Zippable = Object.fromEntries(files.map((f) => [f.path, strToU8(f.content)]));
    return { body: zipSync(zippable), fileName: playwrightZipName(project.name) };
  },
};
