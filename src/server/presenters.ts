import 'server-only';
import type { ZodType, z } from 'zod';
import { z as zod } from 'zod';
import type { Item, Job, Requirement, SpecVersion } from '~/generated/prisma/client';
import { itemTypeSchema, prioritySchema, requirementTypeSchema } from '~/lib/ai-schemas';
import type { ItemDto, JobDto, RequirementDto, SpecStatus, SpecVersionDto } from '~/types';

/** Parses a JSON column; a malformed value degrades to the fallback. */
export function parseJson<S extends ZodType>(value: string | null | undefined, schema: S, fallback: z.output<S>): z.output<S> {
  if (!value) return fallback;
  try {
    const parsed = schema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : fallback;
  } catch {
    return fallback;
  }
}

export const stringList = zod.array(zod.string());
export const numberList = zod.array(zod.number());

export function presentSpec(row: SpecVersion & { _count?: { requirements: number } }): SpecVersionDto {
  return {
    id: row.id,
    projectId: row.projectId,
    version: row.version,
    fileName: row.fileName,
    pageCount: row.pageCount,
    status: row.status as SpecStatus,
    error: row.error,
    isActive: row.isActive,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    appliedAt: row.appliedAt?.toISOString() ?? null,
    uploadedAt: row.uploadedAt.toISOString(),
    requirementCount: row._count?.requirements ?? 0,
  };
}

export function presentRequirement(row: Requirement & { links?: { itemId: string; item?: { status: string } }[] }): RequirementDto {
  return {
    id: row.id,
    specVersionId: row.specVersionId,
    code: row.code,
    type: requirementTypeSchema.catch('FEATURE').parse(row.type),
    title: row.title,
    text: row.text,
    module: row.module,
    sourcePages: parseJson(row.sourcePages, numberList, []),
    parentCode: row.parentCode,
    status: zod.enum(['NEW', 'REVIEWED', 'OUT_OF_SCOPE']).catch('NEW').parse(row.status),
    outOfScopeReason: row.outOfScopeReason,
    position: row.position,
    itemIds: (row.links ?? []).filter((l) => !l.item || l.item.status !== 'DESCOPED').map((l) => l.itemId),
  };
}

export type ItemRow = Item & {
  requirements: { requirementId: string; requirement: { code: string } }[];
  dependsOn: { toId: string }[];
};

export const itemInclude = {
  requirements: { select: { requirementId: true, requirement: { select: { code: true } } } },
  dependsOn: { select: { toId: true } },
} as const;

export function presentItem(row: ItemRow): ItemDto {
  return {
    id: row.id,
    epicId: row.epicId,
    type: itemTypeSchema.catch('STORY').parse(row.type),
    title: row.title,
    description: row.description,
    acceptanceCriteria: parseJson(row.acceptanceCriteria, stringList, []),
    points: row.points,
    pointsRationale: row.pointsRationale,
    role: row.role,
    priority: prioritySchema.catch('SHOULD').parse(row.priority),
    isTemplate: row.isTemplate,
    status: row.status === 'DESCOPED' ? 'DESCOPED' : 'ACTIVE',
    position: row.position,
    pinnedSprint: row.pinnedSprint,
    requirementIds: row.requirements.map((r) => r.requirementId),
    requirementCodes: row.requirements.map((r) => r.requirement.code).sort(codeCompare),
    dependsOn: row.dependsOn.map((d) => d.toId),
    unresolvedDeps: parseJson(row.unresolvedDeps, stringList, []),
    needsReview: row.needsReview,
    reviewNote: row.reviewNote,
  };
}

/** F-2 before F-10, RG-10.1 after F-10. */
export const codeCompare = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });

export function presentJob(row: Job): JobDto {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status as JobDto['status'],
    step: row.step,
    done: row.done,
    total: row.total,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
  };
}
