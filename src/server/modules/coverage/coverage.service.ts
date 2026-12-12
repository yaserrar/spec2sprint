import 'server-only';
import { prisma } from '~/server/config/prisma';
import { notFound } from '~/server/http/errors';
import { numberList, parseJson, presentRequirement, presentSpec, stringList } from '~/server/presenters';
import { computeCoverage, coverageCsv, type Coverage, type CsvTests } from '~/lib/coverage';
import { fileSlug } from '~/lib/format';
import { computeTraceability, type TraceCase, type TraceItem } from '~/lib/tests/traceability';
import { testResultSchema, testStatusSchema } from '~/schemas/tests';
import type { CoverageDto, RequirementDto, Traceability } from '~/types';

/** The requirement × item matrix of the active spec version (spec §3.6), with its test cases (test-plan spec §3.3). */
async function load(projectId: string) {
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true, name: true } });
  if (!project) throw notFound('Project');
  const active = await prisma.specVersion.findFirst({ where: { projectId, isActive: true }, include: { _count: { select: { requirements: true } } } });
  const requirements = active
    ? await prisma.requirement.findMany({
        where: { specVersionId: active.id },
        orderBy: { position: 'asc' },
        include: { links: { select: { itemId: true, item: { select: { status: true } } } } },
      })
    : [];
  const items = await prisma.item.findMany({
    where: { epic: { projectId } },
    include: {
      epic: { select: { title: true, position: true } },
      requirements: { select: { requirementId: true } },
      riskAction: { select: { risk: { select: { code: true } } } },
    },
    orderBy: [{ epic: { position: 'asc' } }, { position: 'asc' }],
  });
  const cases = await prisma.testCase.findMany({
    where: { projectId },
    select: { id: true, itemId: true, status: true, criterionIndex: true, requirementCodes: true, result: true },
  });
  const reqs = requirements.map(presentRequirement);
  const coverage = computeCoverage(
    reqs,
    items.map((i) => ({ id: i.id, title: i.title, status: i.status, requirementIds: i.requirements.map((r) => r.requirementId) })),
  );
  const traceItems: TraceItem[] = items.map((i) => ({
    id: i.id,
    status: i.status,
    isTemplate: i.isTemplate,
    isMitigation: i.riskAction !== null,
    criteriaCount: parseJson(i.acceptanceCriteria, stringList, []).length,
  }));
  const traceCases: TraceCase[] = cases.map((c) => ({
    id: c.id,
    itemId: c.itemId,
    status: testStatusSchema.catch('DRAFT').parse(c.status),
    criterionIndex: c.criterionIndex,
    requirementCodes: parseJson(c.requirementCodes, stringList, []),
    result: testResultSchema.catch('NOT_RUN').parse(c.result),
  }));
  return { project, active, requirements, reqs, items, coverage, traceItems, traceCases };
}

const traceOf = (reqs: RequirementDto[], items: TraceItem[], cases: TraceCase[], coverage: Coverage): Traceability =>
  computeTraceability(
    reqs.map((r) => ({ id: r.id, code: r.code, type: r.type })),
    items,
    cases,
    coverage,
  );

export const coverageService = {
  async get(projectId: string): Promise<CoverageDto> {
    const { active, reqs, items, coverage, traceItems, traceCases } = await load(projectId);
    return {
      coverage,
      traceability: traceCases.length ? traceOf(reqs, traceItems, traceCases, coverage) : null,
      requirements: reqs,
      items: Object.fromEntries(
        items
          .filter((i) => i.status !== 'DESCOPED')
          .map((i) => [i.id, { id: i.id, title: i.title, isTemplate: i.isTemplate, epic: i.epic.title, riskCode: i.riskAction?.risk.code ?? null }]),
      ),
      spec: active ? presentSpec(active) : null,
    };
  },

  async csv(projectId: string) {
    const { project, requirements, reqs, items, coverage, traceItems, traceCases } = await load(projectId);
    const reviewed = traceOf(reqs, traceItems, traceCases, coverage);
    // The same rule over every case, drafts included: the "Test cases" column counts what exists, "Reviewed" what counts.
    const written = traceOf(reqs, traceItems, traceCases.map((c) => ({ ...c, status: 'REVIEWED' as const })), coverage);
    const allCases = new Map(written.rows.map((row) => [row.requirementId, row.caseIds.length]));
    const tests = new Map<string, CsvTests>(
      reviewed.rows.map((row) => [row.requirementId, { cases: allCases.get(row.requirementId) ?? 0, reviewed: row.caseIds.length, passed: row.passed, design: row.design }]),
    );
    const pages = new Map(requirements.map((r) => [r.id, parseJson(r.sourcePages, numberList, [])]));
    const body = `﻿${coverageCsv(reqs, items, coverage, pages, tests)}`; // BOM: Excel reads UTF-8 correctly
    return { body, fileName: `${fileSlug(project.name)}-coverage.csv` };
  },
};
