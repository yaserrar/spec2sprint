import 'server-only';
import type { ZodType, z } from 'zod';
import { z as zod } from 'zod';
import type { Item, Job, Requirement, Risk, RiskAction, RiskSnapshot, SpecVersion, TestCase } from '~/generated/prisma/client';
import {
  actionKindSchema,
  itemTypeSchema,
  prioritySchema,
  requirementTypeSchema,
  riskCategorySchema,
  riskStrategySchema,
  testKindSchema,
  testLevelSchema,
  testModeSchema,
} from '~/lib/ai-schemas';
import { compareCodes } from '~/lib/format';
import { riskDocModeSchema, riskSourceSchema, riskStatusSchema, snapshotKindSchema, type RiskLevel, type RiskScore } from '~/schemas/risks';
import { snapshotLabel } from '~/lib/risk/risk-labels';
import { languageSchema, testPrioritySchema, testResultSchema, testSourceSchema, testStatusSchema } from '~/schemas/tests';
import type { DodDto, ItemDto, JobDto, RequirementDto, RiskActionDto, RiskDto, RiskSnapshotDto, SnapshotRisk, SpecStatus, SpecVersionDto, TestCaseDto } from '~/types';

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
  testCases: { status: string }[];
};

export const itemInclude = {
  requirements: { select: { requirementId: true, requirement: { select: { code: true } } } },
  dependsOn: { select: { toId: true } },
  testCases: { select: { status: true } },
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
    requirementCodes: row.requirements.map((r) => r.requirement.code).sort(compareCodes),
    dependsOn: row.dependsOn.map((d) => d.toId),
    unresolvedDeps: parseJson(row.unresolvedDeps, stringList, []),
    needsReview: row.needsReview,
    reviewNote: row.reviewNote,
    tests: { total: row.testCases.length, reviewed: row.testCases.filter((c) => c.status === 'REVIEWED').length },
  };
}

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

// ─── Test plan and risks (test-plan spec §5) ────────────────────────────────

export function presentTestCase(row: TestCase): TestCaseDto {
  return {
    id: row.id,
    itemId: row.itemId,
    code: row.code,
    title: row.title,
    kind: testKindSchema.catch('MAIN').parse(row.kind),
    level: testLevelSchema.catch('API').parse(row.level),
    mode: testModeSchema.catch('AUTOMATED').parse(row.mode),
    priority: testPrioritySchema.catch('MEDIUM').parse(row.priority),
    criterionIndex: row.criterionIndex,
    criterionText: row.criterionText,
    requirementCodes: parseJson(row.requirementCodes, stringList, []),
    preconditions: row.preconditions,
    steps: parseJson(row.steps, stringList, []),
    expected: row.expected,
    testData: row.testData,
    status: testStatusSchema.catch('DRAFT').parse(row.status),
    source: testSourceSchema.catch('AI').parse(row.source),
    seenAt: row.seenAt?.toISOString() ?? null,
    needsReview: row.needsReview,
    reviewNote: row.reviewNote,
    result: testResultSchema.catch('NOT_RUN').parse(row.result),
    resultNote: row.resultNote,
    defectKey: row.defectKey,
    resultSprint: row.resultSprint,
    resultAt: row.resultAt?.toISOString() ?? null,
    position: row.position,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** `Project.dodJson`: the Definition of Done as edited. */
export const dodSchema = zod.array(zod.object({ id: zod.string(), text: zod.string() }));

/** The project's Definition of Done: its own list, or `defaults` (src/lib/tests/dod.ts) while it's null. */
export function presentDod(dodJson: string | null, defaults: DodDto['criteria']): DodDto {
  const own = dodJson ? parseJson(dodJson, dodSchema.nullable(), null) : null;
  return own ? { criteria: own, isDefault: false } : { criteria: defaults, isDefault: true };
}

/** `Project.dismissedSignalsJson`: computed signal keys the user chose to ignore. */
export const dismissedSignals = (json: string) => parseJson(json, stringList, []);

/** `SpecVersion.appliedDelta`: what applying the version did to the active points (test-plan spec §3.9). */
export const appliedDeltaSchema = zod.object({ pointsAdded: zod.number(), pointsRemoved: zod.number(), net: zod.number(), pointsBefore: zod.number() });
export type AppliedDelta = z.output<typeof appliedDeltaSchema>;

/** A probability or impact column, kept in 1–4. */
export const riskScore = (n: number): RiskScore => Math.min(4, Math.max(1, Math.round(n))) as RiskScore;

export type RiskActionRow = RiskAction & { item: { id: string; title: string; status: string } | null };

export const riskActionInclude = { item: { select: { id: true, title: true, status: true } } } as const;

/** `sprintIndex`: the action's item's sprint in the current plan, when planned. */
export function presentRiskAction(row: RiskActionRow, sprintIndex: number | null): RiskActionDto {
  return {
    id: row.id,
    riskId: row.riskId,
    text: row.text,
    kind: actionKindSchema.catch('TASK').parse(row.kind),
    dueDate: row.dueDate,
    done: row.done,
    item: row.item ? { id: row.item.id, title: row.item.title, status: row.item.status === 'DESCOPED' ? 'DESCOPED' : 'ACTIVE', sprintIndex } : null,
    position: row.position,
  };
}

export type RiskRow = Risk & { actions: RiskActionRow[] };

export const riskInclude = { actions: { orderBy: { position: 'asc' }, include: riskActionInclude } } as const;

/** What a risk row needs from outside: the level grid (src/lib/risk/risk-matrix.ts), the items that exist and the plan. */
export type RiskContext = {
  levelOf: (probability: RiskScore, impact: RiskScore) => RiskLevel;
  /** Ids of the project's items: dangling related ids are dropped. */
  itemIds: ReadonlySet<string>;
  /** An item's sprint in the current plan. */
  sprintOf: (itemId: string) => number | null;
  /** Test cases of its related and mitigation items. */
  coveringCases: number;
};

export function presentRisk(row: RiskRow, ctx: RiskContext): RiskDto {
  const probability = riskScore(row.probability);
  const impact = riskScore(row.impact);
  const residual = row.residualProbability !== null && row.residualImpact !== null ? { p: riskScore(row.residualProbability), i: riskScore(row.residualImpact) } : null;
  return {
    id: row.id,
    code: row.code,
    source: riskSourceSchema.catch('MANUAL').parse(row.source),
    signalKey: row.signalKey,
    category: riskCategorySchema.catch('TECHNICAL').parse(row.category),
    title: row.title,
    cause: row.cause,
    consequence: row.consequence,
    evidence: row.evidence,
    probability,
    impact,
    criticality: probability * impact,
    level: ctx.levelOf(probability, impact),
    userScored: row.userScored,
    residualProbability: residual?.p ?? null,
    residualImpact: residual?.i ?? null,
    residualLevel: residual ? ctx.levelOf(residual.p, residual.i) : null,
    strategy: riskStrategySchema.catch('REDUCE').parse(row.strategy),
    contingency: row.contingency,
    owner: row.owner,
    ownerName: row.ownerName,
    indicator: row.indicator,
    status: riskStatusSchema.catch('DRAFT').parse(row.status),
    clientVisible: row.clientVisible,
    relatedCodes: parseJson(row.relatedCodes, stringList, []),
    relatedItemIds: parseJson(row.relatedItemIds, stringList, []).filter((id) => ctx.itemIds.has(id)),
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    needsReview: row.needsReview,
    reviewNote: row.reviewNote,
    position: row.position,
    coveringCases: ctx.coveringCases,
    actions: row.actions.map((a) => presentRiskAction(a, a.itemId ? ctx.sprintOf(a.itemId) : null)),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** `RiskSnapshot.risksJson`: the register at that point in time (test-plan spec §3.8). */
export const snapshotRisksSchema = zod.array(
  zod.object({
    code: zod.string(),
    title: zod.string(),
    category: riskCategorySchema.catch('TECHNICAL'),
    probability: zod.number().transform(riskScore),
    impact: zod.number().transform(riskScore),
    residualProbability: zod.number().transform(riskScore).nullable(),
    residualImpact: zod.number().transform(riskScore).nullable(),
    status: riskStatusSchema.catch('OPEN'),
    owner: zod.string(),
    ownerName: zod.string(),
    clientVisible: zod.boolean(),
    reviewedAt: zod.string().nullable(),
    actions: zod.array(zod.object({ text: zod.string(), kind: actionKindSchema.catch('TASK'), dueDate: zod.string().nullable(), done: zod.boolean() })),
  }),
) satisfies ZodType<SnapshotRisk[]>;

/** The register as `RiskSnapshot.risksJson` stores it. */
export const snapshotRisks = (json: string): SnapshotRisk[] => parseJson(json, snapshotRisksSchema, []);

const documentHead = zod.object({ language: languageSchema, mode: riskDocModeSchema });

export function presentRiskSnapshot(row: RiskSnapshot): RiskSnapshotDto {
  const kind = snapshotKindSchema.catch('SPRINT').parse(row.kind);
  return {
    id: row.id,
    kind,
    key: row.key,
    sprintIndex: row.sprintIndex,
    date: row.date,
    // The app is in English, whatever language the snapshot's document was in.
    label: snapshotLabel({ kind, key: row.key, date: row.date }, 'en'),
    takenAt: row.takenAt.toISOString(),
    document: parseJson(row.docJson, documentHead.nullable(), null),
  };
}
