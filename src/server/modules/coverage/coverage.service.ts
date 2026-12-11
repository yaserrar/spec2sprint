import 'server-only';
import { prisma } from '~/server/config/prisma';
import { notFound } from '~/server/http/errors';
import { numberList, parseJson, presentRequirement, presentSpec } from '~/server/presenters';
import { computeCoverage, coverageCsv } from '~/lib/coverage';
import type { CoverageDto } from '~/types';

/** The requirement × item matrix of the active spec version (spec §3.6). */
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
  return { project, active, requirements, items };
}

export const coverageService = {
  async get(projectId: string): Promise<CoverageDto> {
    const { active, requirements, items } = await load(projectId);
    const reqs = requirements.map(presentRequirement);
    const coverage = computeCoverage(
      reqs,
      items.map((i) => ({ id: i.id, title: i.title, status: i.status, requirementIds: i.requirements.map((r) => r.requirementId) })),
    );
    return {
      coverage,
      traceability: null,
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
    const { project, requirements, items } = await load(projectId);
    const reqs = requirements.map(presentRequirement);
    const coverage = computeCoverage(
      reqs,
      items.map((i) => ({ id: i.id, title: i.title, status: i.status, requirementIds: i.requirements.map((r) => r.requirementId) })),
    );
    const pages = new Map(requirements.map((r) => [r.id, parseJson(r.sourcePages, numberList, [])]));
    const body = `﻿${coverageCsv(reqs, items, coverage, pages)}`; // BOM: Excel reads UTF-8 correctly
    const name = project.name.replace(/[^\w-]+/g, '-').replace(/-+/g, '-').toLowerCase() || 'project';
    return { body, fileName: `${name}-coverage.csv` };
  },
};
