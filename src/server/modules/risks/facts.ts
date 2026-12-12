import 'server-only';
import { z } from 'zod';
import { prisma } from '~/server/config/prisma';
import { notFound } from '~/server/http/errors';
import { appliedDeltaSchema, parseJson, stringList } from '~/server/presenters';
import { planService } from '~/server/modules/plan/plan.service';
import { projectRoles } from '~/server/modules/projects/projects.service';
import { prioritySchema, requirementTypeSchema, type RequirementType } from '~/lib/ai-schemas';
import { computeCoverage } from '~/lib/coverage';
import type { Plan, PlanConfig, PlanRole } from '~/lib/planner/planner';
import { planFacts, type ItemFact, type RiskFacts } from '~/lib/risk/signals';
import { computeTraceability } from '~/lib/tests/traceability';
import { testResultSchema, testStatusSchema } from '~/schemas/tests';

/**
 * What the computed risks read (test-plan spec §3.7 a), gathered from the
 * current plan, the team, the backlog, coverage, traceability and the
 * applied spec versions. Read-only: the rules themselves are the pure
 * `computeRiskSignals` in src/lib/risk/signals.ts.
 */

const dateList = z.array(z.string());

const isOutOfScope = (r: { status: string; type: string }) => r.status === 'OUT_OF_SCOPE' || r.type === 'OUT_OF_SCOPE';

export type GatheredFacts = {
  facts: RiskFacts;
  /** The project's roles (what an owner and a mitigation item's role can be). */
  roles: string[];
  /** The team with its velocity, and the plan settings: what sizes a buffer (test-plan spec §3.8). */
  team: PlanRole[];
  config: PlanConfig | null;
  /** The current plan; null when it can't be computed. */
  plan: Plan | null;
  /** The active spec version's in-scope requirements, for the AI call. */
  requirements: { code: string; type: RequirementType; module: string; title: string; text: string }[];
  /** Epics with their active items, for the AI call. */
  epics: { title: string; items: { title: string; points: number }[] }[];
};

export async function gatherRiskFacts(projectId: string): Promise<GatheredFacts> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: { team: { orderBy: { position: 'asc' } }, settings: true },
  });
  if (!project) throw notFound('Project');

  const [active, epics, caseRows, versions, plan] = await Promise.all([
    prisma.specVersion.findFirst({
      where: { projectId, isActive: true },
      include: { requirements: { orderBy: { position: 'asc' }, select: { id: true, code: true, title: true, text: true, type: true, module: true, status: true, outOfScopeReason: true } } },
    }),
    prisma.epic.findMany({
      where: { projectId },
      orderBy: { position: 'asc' },
      include: {
        items: {
          orderBy: { position: 'asc' },
          include: { requirements: { select: { requirementId: true } }, riskAction: { select: { id: true } } },
        },
      },
    }),
    prisma.testCase.findMany({
      where: { projectId },
      select: { id: true, itemId: true, status: true, criterionIndex: true, requirementCodes: true, result: true },
    }),
    prisma.specVersion.findMany({
      where: { projectId, version: { gt: 1 }, appliedAt: { not: null } },
      orderBy: { version: 'asc' },
      select: { version: true, appliedDelta: true },
    }),
    planService.plan(projectId),
  ]);

  const items = epics.flatMap((e) => e.items);
  const requirements = active?.requirements ?? [];
  const coverage = computeCoverage(
    requirements,
    items.map((i) => ({ id: i.id, title: i.title, status: i.status, requirementIds: i.requirements.map((r) => r.requirementId) })),
  );
  const codeOf = new Map(requirements.map((r) => [r.id, r.code]));
  const uncoveredCodes = coverage.rows.filter((row) => row.status === 'UNCOVERED').map((row) => codeOf.get(row.requirementId)!);

  // "A test plan exists": the project has at least one test case.
  const testPlan = caseRows.length
    ? {
        untestedCodes: computeTraceability(
          requirements.map((r) => ({ id: r.id, code: r.code, type: r.type })),
          items.map((i) => ({
            id: i.id,
            status: i.status,
            isTemplate: i.isTemplate,
            isMitigation: i.riskAction !== null,
            criteriaCount: parseJson(i.acceptanceCriteria, stringList, []).length,
          })),
          caseRows.map((c) => ({
            id: c.id,
            itemId: c.itemId,
            status: testStatusSchema.catch('DRAFT').parse(c.status),
            criterionIndex: c.criterionIndex,
            requirementCodes: parseJson(c.requirementCodes, stringList, []),
            result: testResultSchema.catch('NOT_RUN').parse(c.result),
          })),
          coverage,
        )
          .rows.filter((row) => row.design === 'NONE')
          .map((row) => codeOf.get(row.requirementId)!),
      }
    : null;

  const itemFacts: ItemFact[] = items.map((i) => ({
    id: i.id,
    title: i.title,
    points: i.points,
    role: i.role,
    priority: prioritySchema.catch('SHOULD').parse(i.priority),
    status: i.status === 'DESCOPED' ? 'DESCOPED' : 'ACTIVE',
    needsReview: i.needsReview,
    unresolvedDeps: parseJson(i.unresolvedDeps, stringList, []).length,
    isMitigation: i.riskAction !== null,
  }));

  const team: PlanRole[] = project.team.map((t) => ({ role: t.role, people: t.people, velocity: t.velocity, alsoDoes: parseJson(t.alsoDoes, stringList, []) }));
  const settings = project.settings;
  const config: PlanConfig | null = settings
    ? {
        sprintWeeks: settings.sprintWeeks,
        startDate: settings.startDate,
        focusFactor: settings.focusFactor,
        nonWorkingDays: parseJson(settings.nonWorkingDays, dateList, []),
        deadline: settings.deadline,
      }
    : null;
  const current = plan.state === 'ok' ? plan.plan : null;

  return {
    facts: {
      plan: current && config ? planFacts(current, config) : null,
      team: team.map((t) => ({ role: t.role, people: t.people, alsoDoes: t.alsoDoes ?? [] })),
      items: itemFacts,
      uncoveredCodes,
      testPlan,
      specVersions: versions.map((v) => ({ version: v.version, appliedDelta: parseJson(v.appliedDelta, appliedDeltaSchema.nullable(), null) })),
    },
    roles: projectRoles(project.rolesJson),
    team,
    config,
    plan: current,
    requirements: requirements
      .filter((r) => !isOutOfScope(r))
      .map((r) => ({ code: r.code, type: requirementTypeSchema.catch('FEATURE').parse(r.type), module: r.module, title: r.title, text: r.text })),
    epics: epics.map((e) => ({ title: e.title, items: e.items.filter((i) => i.status === 'ACTIVE').map((i) => ({ title: i.title, points: i.points })) })),
  };
}
