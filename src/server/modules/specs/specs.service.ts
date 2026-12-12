import 'server-only';
import path from 'node:path';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { prisma } from '~/server/config/prisma';
import { HttpError, notFound, notReady, unprocessable } from '~/server/http/errors';
import { numberList, parseJson, presentRequirement, presentSpec } from '~/server/presenters';
import { getAi } from '~/server/modules/ai';
import { jobsService } from '~/server/modules/jobs/jobs.service';
import { projectRoles, projectsService, specsRoot } from '~/server/modules/projects/projects.service';
import type { ExtractedRequirement } from '~/lib/ai-schemas';
import { compareCodes } from '~/lib/format';
import { mergeExtracted } from '~/lib/merge-extracted';
import type { RequirementInput, RequirementPatch, SplitRequirementInput } from '~/schemas/spec';
import type { SpecDetailDto } from '~/types';
import { pdfPageCount } from './pdf';

/**
 * Spec ingestion and requirement review (spec §3.1). The PDF is read in page
 * ranges for long specs, then merged: same code = same requirement, and
 * requirements without a code are numbered REQ-001… after near-duplicates
 * are folded together. Nothing goes further until the user marks the list
 * as reviewed.
 */
export const MAX_PDF_BYTES = 30 * 1024 * 1024;
export const MAX_PAGES = 150;
const ONE_CALL_PAGES = 30;
const CHUNK_PAGES = 25;

async function loadSpec(specId: string) {
  const spec = await prisma.specVersion.findUnique({ where: { id: specId }, include: { project: true } });
  if (!spec) throw notFound('Spec');
  return spec;
}

export const specsService = {
  async list(projectId: string) {
    const rows = await prisma.specVersion.findMany({
      where: { projectId },
      orderBy: { version: 'desc' },
      include: { _count: { select: { requirements: true } } },
    });
    return rows.map(presentSpec);
  },

  /** Saves a new version of the spec and starts reading it. */
  async upload(projectId: string, file: File) {
    const project = await prisma.project.findUnique({ where: { id: projectId } });
    if (!project) throw notFound('Project');
    if (file.size > MAX_PDF_BYTES) throw unprocessable('The PDF is over 30 MB. Compress it or remove the images, then try again.');
    const data = new Uint8Array(await file.arrayBuffer());
    if (Buffer.from(data.slice(0, 5)).toString('latin1') !== '%PDF-') throw unprocessable('This file isn’t a PDF.');
    let pageCount: number;
    try {
      pageCount = await pdfPageCount(data);
    } catch {
      throw unprocessable('This PDF can’t be opened. It may be damaged or password-protected.');
    }
    if (pageCount > MAX_PAGES) throw unprocessable(`The PDF has ${pageCount} pages; Spec2Sprint reads up to ${MAX_PAGES}. Split it by module.`);

    const last = await prisma.specVersion.aggregate({ where: { projectId }, _max: { version: true } });
    const version = (last._max.version ?? 0) + 1;
    const pending = await prisma.specVersion.findFirst({ where: { projectId, isActive: false, appliedAt: null, version: { lt: version } } });
    if (pending && (await prisma.specVersion.count({ where: { projectId, isActive: true } }))) {
      throw new HttpError(409, `Version ${pending.version} isn’t applied yet. Apply or delete it before uploading another one.`, 'CONFLICT');
    }
    const spec = await prisma.specVersion.create({
      data: { projectId, version, fileName: file.name.slice(0, 200) || 'spec.pdf', filePath: '', pageCount, status: 'UPLOADED' },
    });
    const dir = path.join(specsRoot(), projectId);
    await mkdir(dir, { recursive: true });
    const filePath = path.join(dir, `${spec.id}.pdf`);
    await writeFile(filePath, data);
    await prisma.specVersion.update({ where: { id: spec.id }, data: { filePath } });
    void projectsService.touch(projectId);
    try {
      await this.extract(spec.id);
    } catch (error) {
      // The file is kept: reading it can be retried (after adding the API key, for example).
      const message = error instanceof Error ? error.message : 'Reading the spec failed.';
      await prisma.specVersion.update({ where: { id: spec.id }, data: { status: 'FAILED', error: message } });
    }
    return this.detail(spec.id);
  },

  /** Reads the PDF with the AI (again): the requirement list is replaced. */
  async extract(specId: string) {
    const spec = await loadSpec(specId);
    if (spec.reviewedAt) throw notReady('This version is already reviewed: its requirements are edited by hand now.');
    try {
      await getAi(); // fails early, with a clear message, when no key is set
    } catch (error) {
      throw new HttpError(409, error instanceof Error ? error.message : 'The AI isn’t set up.', 'AI_NOT_CONFIGURED');
    }
    await prisma.specVersion.update({ where: { id: specId }, data: { status: 'EXTRACTING', error: null } });
    return jobsService.start({ projectId: spec.projectId, kind: 'EXTRACT', targetId: specId }, async ({ progress }) => {
      try {
        const ai = await getAi();
        const data = new Uint8Array(await readFile(spec.filePath));
        const ranges: ({ from: number; to: number } | null)[] = [];
        if (spec.pageCount <= ONE_CALL_PAGES) ranges.push(null);
        else for (let from = 1; from <= spec.pageCount; from += CHUNK_PAGES) ranges.push({ from, to: Math.min(spec.pageCount, from + CHUNK_PAGES - 1) });

        const chunks: ExtractedRequirement[][] = [];
        for (const [i, pages] of ranges.entries()) {
          await progress(pages ? `Reading pages ${pages.from}–${pages.to}` : `Reading the ${spec.pageCount} pages`, i, ranges.length);
          const result = await ai.extractRequirements({
            spec: { fileName: spec.fileName, data, pageCount: spec.pageCount },
            project: { name: spec.project.name, clientName: spec.project.clientName, context: spec.project.context, roles: projectRoles(spec.project.rolesJson) },
            pages,
          });
          chunks.push(result.requirements);
        }
        await progress('Merging the requirements', ranges.length, ranges.length);
        const requirements = mergeExtracted(chunks, spec.pageCount);
        if (!requirements.length) throw unprocessable('No requirement was found in this PDF. Is it a scanned document? Text-based PDFs only for now.');
        await prisma.$transaction([
          prisma.requirement.deleteMany({ where: { specVersionId: specId } }),
          prisma.requirement.createMany({
            data: requirements.map((r, position) => ({
              specVersionId: specId,
              code: r.code,
              type: r.type,
              title: r.title.slice(0, 200),
              text: r.text.slice(0, 4000),
              module: r.module.slice(0, 120),
              sourcePages: JSON.stringify(r.sourcePages),
              parentCode: r.parentCode,
              position,
            })),
          }),
          prisma.specVersion.update({ where: { id: specId }, data: { status: 'REVIEW', error: null } }),
        ]);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Reading the spec failed.';
        await prisma.specVersion.update({ where: { id: specId }, data: { status: 'FAILED', error: message } });
        throw error;
      }
    });
  },

  async detail(specId: string): Promise<SpecDetailDto> {
    const spec = await prisma.specVersion.findUnique({ where: { id: specId }, include: { _count: { select: { requirements: true } } } });
    if (!spec) throw notFound('Spec');
    const rows = await prisma.requirement.findMany({
      where: { specVersionId: specId },
      orderBy: [{ position: 'asc' }, { code: 'asc' }],
      include: { links: { select: { itemId: true, item: { select: { status: true } } } } },
    });
    const requirements = rows.map(presentRequirement);
    const modules = [...new Set(requirements.map((r) => r.module))];
    return { spec: presentSpec(spec), requirements, modules };
  },

  async file(specId: string) {
    const spec = await loadSpec(specId);
    return { data: await readFile(spec.filePath), fileName: spec.fileName };
  },

  /** Deletes a version that isn't the one the backlog is linked to. */
  async remove(specId: string) {
    const spec = await loadSpec(specId);
    if (spec.isActive) throw notReady('This is the version the backlog is linked to: it can’t be deleted.');
    if (spec.appliedAt) throw notReady('This version was applied already.');
    await prisma.specVersion.delete({ where: { id: specId } });
    await rm(spec.filePath, { force: true }).catch(() => undefined);
  },

  /** The gate before the backlog: the list is checked. The first version becomes the active one. */
  async markReviewed(specId: string) {
    const spec = await loadSpec(specId);
    if (spec.status !== 'REVIEW' && spec.status !== 'REVIEWED') throw notReady('Wait until the spec is read.');
    const count = await prisma.requirement.count({ where: { specVersionId: specId } });
    if (!count) throw notReady('Add at least one requirement first.');
    const hasActive = await prisma.specVersion.count({ where: { projectId: spec.projectId, isActive: true, id: { not: specId } } });
    await prisma.$transaction([
      prisma.requirement.updateMany({ where: { specVersionId: specId, status: 'NEW' }, data: { status: 'REVIEWED' } }),
      prisma.specVersion.update({
        where: { id: specId },
        data: { status: 'REVIEWED', reviewedAt: spec.reviewedAt ?? new Date(), ...(hasActive ? {} : { isActive: true }) },
      }),
    ]);
    void projectsService.touch(spec.projectId);
    return this.detail(specId);
  },

  async addRequirement(specId: string, input: RequirementInput) {
    const spec = await loadSpec(specId);
    if (spec.status === 'EXTRACTING') throw notReady('Wait until the spec is read.');
    const last = await prisma.requirement.aggregate({ where: { specVersionId: specId }, _max: { position: true } });
    await prisma.requirement.create({
      data: {
        specVersionId: specId,
        code: input.code,
        type: input.type,
        title: input.title,
        text: input.text,
        module: input.module,
        sourcePages: JSON.stringify(clampPages(input.sourcePages, spec.pageCount)),
        status: spec.reviewedAt ? 'REVIEWED' : 'NEW',
        position: (last._max.position ?? -1) + 1,
      },
    });
    return this.detail(specId);
  },

  async updateRequirement(requirementId: string, input: RequirementPatch) {
    const row = await prisma.requirement.findUnique({ where: { id: requirementId }, include: { specVersion: true } });
    if (!row) throw notFound('Requirement');
    const outOfScope = input.status === 'OUT_OF_SCOPE';
    if (outOfScope && !input.outOfScopeReason?.trim() && !row.outOfScopeReason) throw unprocessable('Say why it’s out of scope.', { field: 'outOfScopeReason' });
    await prisma.requirement.update({
      where: { id: requirementId },
      data: {
        ...(input.code !== undefined ? { code: input.code } : {}),
        ...(input.type !== undefined ? { type: input.type } : {}),
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.text !== undefined ? { text: input.text } : {}),
        ...(input.module !== undefined ? { module: input.module } : {}),
        ...(input.sourcePages !== undefined ? { sourcePages: JSON.stringify(clampPages(input.sourcePages, row.specVersion.pageCount)) } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.outOfScopeReason !== undefined ? { outOfScopeReason: input.outOfScopeReason || null } : {}),
        ...(input.status && input.status !== 'OUT_OF_SCOPE' ? { outOfScopeReason: null } : {}),
      },
    });
    return this.detail(row.specVersionId);
  },

  async removeRequirement(requirementId: string) {
    const row = await prisma.requirement.findUnique({ where: { id: requirementId } });
    if (!row) throw notFound('Requirement');
    await prisma.requirement.delete({ where: { id: requirementId } });
    return this.detail(row.specVersionId);
  },

  /** Two or more requirements become one: the first (in spec order) keeps its code and gets the others' text, pages and links. */
  async merge(ids: string[]) {
    const rows = await prisma.requirement.findMany({ where: { id: { in: ids } }, include: { links: true }, orderBy: { position: 'asc' } });
    if (rows.length !== ids.length) throw notFound('Requirement');
    if (new Set(rows.map((r) => r.specVersionId)).size > 1) throw unprocessable('Pick requirements of the same version.');
    const [keep, ...rest] = rows;
    const pages = [...new Set(rows.flatMap((r) => parseJson(r.sourcePages, numberList, [])))].sort((a, b) => a - b);
    const links = new Set(rows.flatMap((r) => r.links.map((l) => l.itemId)));
    await prisma.$transaction([
      prisma.requirement.update({
        where: { id: keep!.id },
        data: { text: rows.map((r) => r.text).join('\n\n').slice(0, 4000), sourcePages: JSON.stringify(pages) },
      }),
      prisma.itemRequirement.createMany({
        data: [...links].filter((itemId) => !keep!.links.some((l) => l.itemId === itemId)).map((itemId) => ({ itemId, requirementId: keep!.id })),
      }),
      prisma.requirement.deleteMany({ where: { id: { in: rest.map((r) => r.id) } } }),
    ]);
    return this.detail(keep!.specVersionId);
  },

  /** One requirement becomes several: the first part keeps the code and the links, the others get F-10.1, F-10.2… */
  async split(requirementId: string, input: SplitRequirementInput) {
    const row = await prisma.requirement.findUnique({ where: { id: requirementId } });
    if (!row) throw notFound('Requirement');
    const taken = new Set((await prisma.requirement.findMany({ where: { specVersionId: row.specVersionId }, select: { code: true } })).map((r) => r.code.toUpperCase()));
    const codes: string[] = [];
    for (let n = 1; codes.length < input.parts.length - 1; n++) {
      const code = `${row.code}.${n}`;
      if (!taken.has(code.toUpperCase())) codes.push(code);
    }
    const [first, ...others] = input.parts;
    await prisma.$transaction([
      // Make room right after the requirement.
      prisma.requirement.updateMany({ where: { specVersionId: row.specVersionId, position: { gt: row.position } }, data: { position: { increment: others.length } } }),
      prisma.requirement.update({ where: { id: requirementId }, data: { title: first!.title, text: first!.text } }),
      ...others.map((part, i) =>
        prisma.requirement.create({
          data: {
            specVersionId: row.specVersionId,
            code: codes[i]!,
            type: row.type,
            title: part.title,
            text: part.text,
            module: row.module,
            sourcePages: row.sourcePages,
            parentCode: row.code,
            status: row.status === 'OUT_OF_SCOPE' ? 'NEW' : row.status,
            position: row.position + i + 1,
          },
        }),
      ),
    ]);
    return this.detail(row.specVersionId);
  },

  /** The active version's requirements, in spec order (for the backlog, coverage and changes). */
  async activeRequirements(projectId: string) {
    const active = await prisma.specVersion.findFirst({ where: { projectId, isActive: true } });
    if (!active) return { active: null, requirements: [] };
    const rows = await prisma.requirement.findMany({ where: { specVersionId: active.id }, orderBy: [{ position: 'asc' }] });
    return { active, requirements: rows.sort((a, b) => a.position - b.position || compareCodes(a.code, b.code)) };
  },
};

function clampPages(pages: number[], pageCount: number) {
  return [...new Set(pages.filter((p) => p >= 1 && p <= pageCount))].sort((a, b) => a - b);
}
