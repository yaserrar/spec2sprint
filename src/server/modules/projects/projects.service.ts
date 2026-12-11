import 'server-only';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { z } from 'zod';
import { prisma } from '~/server/config/prisma';
import { env } from '~/server/config/env';
import { notFound } from '~/server/http/errors';
import { parseJson, presentSpec, stringList } from '~/server/presenters';
import type { Plan } from '~/lib/planner/planner';
import type { ProjectInput } from '~/schemas/project';
import type { ProjectDto, StepState } from '~/types';

/** Where uploaded spec PDFs live: data/specs/<project>/<spec>.pdf. */
export function specsRoot() {
  return env.SPECS_DIR ?? path.join(process.cwd(), 'data', 'specs');
}

export const projectRoles = (rolesJson: string) => parseJson(rolesJson, stringList, ['backend', 'frontend', 'qa']);

const planEnd = z.object({ sprints: z.array(z.unknown()), endDate: z.string() }).partial();

async function present(projectId: string): Promise<ProjectDto> {
  const row = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      specs: { orderBy: { version: 'desc' }, include: { _count: { select: { requirements: true } } } },
      team: { select: { id: true } },
      settings: { select: { projectId: true } },
      plans: { where: { isCurrent: true }, take: 1, select: { result: true } },
      jira: { select: { lastPush: true } },
      reports: { select: { sprintIndex: true, generatedAt: true } },
    },
  });
  if (!row) throw notFound('Project');

  const active = row.specs.find((s) => s.isActive) ?? null;
  const latest = row.specs[0] ?? null;
  const [items, uncovered, tests, risks] = await Promise.all([
    prisma.item.aggregate({ where: { epic: { projectId }, status: 'ACTIVE' }, _count: true, _sum: { points: true } }),
    active
      ? prisma.requirement.count({
          where: {
            specVersionId: active.id,
            status: { not: 'OUT_OF_SCOPE' },
            type: { not: 'OUT_OF_SCOPE' },
            links: { none: { item: { status: 'ACTIVE' } } },
          },
        })
      : Promise.resolve(0),
    testsFacts(projectId),
    risksFacts(projectId),
  ]);
  const plan = parseJson(row.plans[0]?.result, planEnd, {}) as Partial<Plan>;

  const hasItems = items._count > 0;
  const teamSet = row.team.length > 0 && Boolean(row.settings);
  const newer = latest && active && latest.version > active.version ? latest : null;
  const steps: ProjectDto['steps'] = {
    spec: latest ? (latest.status === 'FAILED' ? 'attention' : 'done') : 'ready',
    requirements: active ? 'done' : latest && (latest.status === 'REVIEW' || latest.status === 'EXTRACTING') ? 'ready' : 'todo',
    backlog: hasItems ? 'done' : active ? 'ready' : 'todo',
    team: teamSet ? 'done' : hasItems ? 'ready' : 'todo',
    plan: (plan.sprints ? 'done' : hasItems && teamSet ? 'ready' : 'todo') as StepState,
    tests: !hasItems ? 'todo' : tests.attention ? 'attention' : tests.withoutCase ? 'ready' : 'done',
    coverage: !hasItems ? 'todo' : uncovered ? 'attention' : 'done',
    risks: !active ? 'todo' : risks.attention ? 'attention' : !risks.reviewed ? 'ready' : 'done',
    jira: jiraStep(row.jira?.lastPush ?? null, hasItems),
    reports: reportsStep(row.plans[0]?.result ?? null, row.reports),
    changes: newer ? 'ready' : active?.appliedAt ? 'done' : 'todo',
  };

  return {
    id: row.id,
    name: row.name,
    clientName: row.clientName,
    context: row.context,
    roles: projectRoles(row.rolesJson),
    dayRate: row.dayRate,
    currency: row.currency,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    activeSpec: active ? presentSpec(active) : null,
    latestSpec: latest ? presentSpec(latest) : null,
    stats: {
      requirements: active?._count.requirements ?? 0,
      items: items._count,
      points: items._sum.points ?? 0,
      sprints: plan.sprints?.length ?? null,
      endDate: plan.endDate ?? null,
    },
    steps,
  };
}

/**
 * The test plan's state (test-plan spec §3.9), from stored data only: attention
 * for a case to review again or a failed result; ready while an active,
 * non-template, non-mitigation item with criteria has no reviewed case.
 */
async function testsFacts(projectId: string) {
  const active = { epic: { projectId }, status: 'ACTIVE' };
  const [attention, withoutCase] = await Promise.all([
    prisma.testCase.count({ where: { projectId, item: active, OR: [{ needsReview: true }, { result: 'FAILED' }] } }),
    prisma.item.count({
      where: { ...active, isTemplate: false, riskAction: { is: null }, acceptanceCriteria: { not: '[]' }, testCases: { none: { status: 'REVIEWED' } } },
    }),
  ]);
  return { attention: attention > 0, withoutCase: withoutCase > 0 };
}

/**
 * The risk map's state (test-plan spec §3.9): attention for a risk to review
 * again, or an open Critical risk with no action. Critical is the top-right of
 * the level grid (test-plan spec §3.6): P4 × I3, P4 × I4 and P3 × I4.
 */
async function risksFacts(projectId: string) {
  const [reviewed, attention] = await Promise.all([
    prisma.risk.count({ where: { projectId, status: { not: 'DRAFT' } } }),
    prisma.risk.count({
      where: {
        projectId,
        OR: [
          { needsReview: true },
          {
            status: { in: ['OPEN', 'MITIGATING'] },
            actions: { none: {} },
            OR: [{ probability: 4, impact: { gte: 3 } }, { probability: 3, impact: 4 }],
          },
        ],
      },
    }),
  ]);
  return { reviewed: reviewed > 0, attention: attention > 0 };
}

/** Ready when a sprint has ended without a generated report; done when every ended sprint has one. */
function reportsStep(planResult: string | null, reports: { sprintIndex: number; generatedAt: Date | null }[]): StepState {
  const sprints = parseJson(planResult, z.object({ sprints: z.array(z.object({ end: z.string() })) }).nullable(), null)?.sprints ?? [];
  const today = new Date().toISOString().slice(0, 10);
  const ended = sprints.map((s, i) => ({ i, ended: s.end < today })).filter((s) => s.ended);
  if (!ended.length) return 'todo';
  const generated = new Set(reports.filter((r) => r.generatedAt).map((r) => r.sprintIndex));
  return ended.every((s) => generated.has(s.i)) ? 'done' : 'ready';
}

/** Done after a push with no failure; attention when something failed; ready once there's a backlog. */
function jiraStep(lastPush: string | null, hasItems: boolean): StepState {
  const report = parseJson(lastPush, z.object({ dryRun: z.boolean(), results: z.array(z.object({ status: z.string() })) }).nullable(), null);
  if (report && !report.dryRun) return report.results.some((r) => r.status === 'FAILED') ? 'attention' : 'done';
  return hasItems ? 'ready' : 'todo';
}

const fields = (input: ProjectInput) => ({
  name: input.name,
  clientName: input.clientName || null,
  context: input.context,
  rolesJson: JSON.stringify(input.roles.map((r) => r.trim().toLowerCase())),
  dayRate: input.dayRate,
  currency: input.currency.toUpperCase(),
});

export const projectsService = {
  get: present,

  async list() {
    const rows = await prisma.project.findMany({ orderBy: { updatedAt: 'desc' }, select: { id: true } });
    return Promise.all(rows.map((r) => present(r.id)));
  },

  async create(input: ProjectInput) {
    const row = await prisma.project.create({ data: fields(input) });
    return present(row.id);
  },

  async update(projectId: string, input: ProjectInput) {
    await prisma.project.update({ where: { id: projectId }, data: fields(input) });
    return present(projectId);
  },

  /** Deletes the project, its data and its uploaded PDFs. */
  async remove(projectId: string) {
    await prisma.project.delete({ where: { id: projectId } });
    await rm(path.join(specsRoot(), projectId), { recursive: true, force: true }).catch(() => undefined);
  },

  /** Marks the project as changed (the list is sorted by last change). */
  touch(projectId: string) {
    return prisma.project.update({ where: { id: projectId }, data: { updatedAt: new Date() } }).catch(() => undefined);
  },
};
