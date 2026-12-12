import 'server-only';
import { z } from 'zod';
import type { Prisma, RiskSnapshot } from '~/generated/prisma/client';
import { prisma } from '~/server/config/prisma';
import { HttpError, conflict, notFound, notReady, unprocessable } from '~/server/http/errors';
import {
  dismissedSignals,
  parseJson,
  presentRisk,
  presentRiskAction,
  presentRiskSnapshot,
  riskActionInclude,
  riskInclude,
  snapshotRisks,
  stringList,
  type RiskRow,
} from '~/server/presenters';
import { getAi } from '~/server/modules/ai';
import { jobsService } from '~/server/modules/jobs/jobs.service';
import { planService } from '~/server/modules/plan/plan.service';
import { projectsService } from '~/server/modules/projects/projects.service';
import { riskCategorySchema } from '~/lib/ai-schemas';
import { toIso } from '~/lib/planner/dates';
import { bufferRepin, isBacklogAction, MITIGATION_EPIC_TITLE, mitigationItem } from '~/lib/risk/mitigation';
import { risksCsv, riskCsvFileName } from '~/lib/risk/risk-csv';
import { clipRiskDrafts, type ClippedRisk } from '~/lib/risk/risk-drafts';
import { CLIENT_OWNER, PROJECT_LEAD, RISK_LABELS } from '~/lib/risk/risk-labels';
import { clampScore, heatMap, levelCounts, levelOf, sortRisks } from '~/lib/risk/risk-matrix';
import { computeRiskSignals, signalStates, type RegisterRisk, type RiskSignal } from '~/lib/risk/signals';
import { compareSnapshots, hasLaterSnapshot, isKickoffFrozen, snapshotFigures, sortSnapshots, toSnapshotRisk } from '~/lib/risk/trend';
import { formatCodes } from '~/lib/tests/test-cases';
import type {
  actionToBacklogBody,
  createRiskBody,
  dismissSignalBody,
  riskActionBody,
  riskActionPatch,
  riskBody,
  riskPatch,
  SnapshotKind,
} from '~/schemas/risks';
import type { Language } from '~/schemas/tests';
import type { RiskActionDto, RiskDto, RiskMapDto, RiskSignalDto, RiskSnapshotDto, SnapshotRisk } from '~/types';
import { gatherRiskFacts } from './facts';

/**
 * The risk map (test-plan spec §3.6–3.8): the register, the signals code
 * computes against it, mitigation actions and their backlog items, and the
 * snapshots trends are measured from. Code computes the signals and decides
 * levels, codes and trends; Claude only drafts risk text (job `RISKS`).
 */

type Tx = Prisma.TransactionClient;

/**
 * Language of the snapshot labels and of the findings `matchesFinding` compares
 * scores with (scores don't depend on it). Signal text takes the language the
 * caller asks for, French by default (test-plan spec §13, open question 1).
 */
const SIGNAL_LANGUAGE: Language = 'fr';

/** At most 6 mitigation actions per risk (test-plan spec §3.6). */
const MAX_ACTIONS = 6;

const today = () => toIso(Date.now());

/** The stored plan run, as far as risks need it: each item's sprint. */
const placementSchema = z.object({ placement: z.record(z.string(), z.number()) });

/** "R-01": two digits, more past 99. */
const nextCodes = async (tx: Tx, projectId: string, count: number) => {
  const { riskSeq } = await tx.project.update({ where: { id: projectId }, data: { riskSeq: { increment: count } }, select: { riskSeq: true } });
  return formatCodes('R', riskSeq - count + 1, count, 2);
};

const nextPosition = async (tx: Tx, projectId: string) => {
  const last = await tx.risk.aggregate({ where: { projectId }, _max: { position: true } });
  return (last._max.position ?? -1) + 1;
};

async function projectOf(projectId: string) {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw notFound('Project');
  return project;
}

async function riskOf(riskId: string) {
  const risk = await prisma.risk.findUnique({ where: { id: riskId }, include: riskInclude });
  if (!risk) throw notFound('Risk');
  return risk;
}

async function actionOf(actionId: string) {
  const action = await prisma.riskAction.findUnique({ where: { id: actionId }, include: { ...riskActionInclude, risk: true } });
  if (!action) throw notFound('Action');
  return action;
}

/** A team role (the project's roles), the project lead or the client. */
async function assertOwner(projectId: string, owner: string) {
  const project = await projectOf(projectId);
  const roles = parseJson(project.rolesJson, stringList, []);
  if (owner !== PROJECT_LEAD && owner !== CLIENT_OWNER && !roles.includes(owner)) {
    throw unprocessable('Pick a team role, the project lead or the client as the owner', { field: 'owner' });
  }
}

/** Related item ids kept to the project's own items. */
async function projectItemIds(projectId: string, ids: string[]) {
  if (!ids.length) return [];
  const rows = await prisma.item.findMany({ where: { id: { in: ids }, epic: { projectId } }, select: { id: true } });
  const known = new Set(rows.map((r) => r.id));
  return [...new Set(ids)].filter((id) => known.has(id));
}

/**
 * What a risk row needs to become a DTO: the items that exist, their sprint in
 * the current plan (the stored run: `get` refreshes it first), and the test
 * cases of their active items.
 */
async function presentContext(projectId: string) {
  const [items, run, cases] = await Promise.all([
    prisma.item.findMany({ where: { epic: { projectId } }, select: { id: true } }),
    prisma.planRun.findFirst({ where: { projectId, isCurrent: true }, select: { result: true } }),
    prisma.testCase.groupBy({ by: ['itemId'], where: { projectId, item: { status: 'ACTIVE' } }, _count: { _all: true } }),
  ]);
  const itemIds = new Set(items.map((i) => i.id));
  const placement = parseJson(run?.result, placementSchema, { placement: {} }).placement;
  const caseCount = new Map(cases.map((c) => [c.itemId, c._count._all]));
  return (row: RiskRow): RiskDto => {
    const related = parseJson(row.relatedItemIds, stringList, []);
    const covering = new Set([...related, ...row.actions.flatMap((a) => (a.itemId ? [a.itemId] : []))]);
    return presentRisk(row, {
      levelOf,
      itemIds,
      sprintOf: (itemId) => placement[itemId] ?? null,
      coveringCases: [...covering].reduce((n, id) => n + (caseCount.get(id) ?? 0), 0),
    });
  };
}

async function presentOne(row: RiskRow) {
  return (await presentContext(row.projectId))(row);
}

const registerRisk = (r: Pick<RiskDto, 'id' | 'code' | 'title' | 'status' | 'signalKey' | 'probability' | 'impact' | 'userScored'>): RegisterRisk => ({
  id: r.id,
  code: r.code,
  title: r.title,
  status: r.status,
  signalKey: r.signalKey,
  probability: r.probability,
  impact: r.impact,
  userScored: r.userScored,
});

/** A computed signal as a new register row: a draft, like every code or AI finding (test-plan spec §1.3). */
function signalRow(signal: RiskSignal, projectId: string, code: string, position: number): Prisma.RiskUncheckedCreateInput {
  return {
    projectId,
    code,
    position,
    source: 'COMPUTED',
    signalKey: signal.key,
    category: signal.category,
    title: signal.title,
    cause: signal.cause,
    consequence: signal.consequence,
    evidence: signal.evidence,
    probability: signal.probability,
    impact: signal.impact,
    strategy: signal.strategy,
    owner: signal.owner,
    clientVisible: signal.clientVisible,
    relatedCodes: JSON.stringify(signal.relatedCodes),
    relatedItemIds: JSON.stringify(signal.relatedItemIds),
    status: 'DRAFT',
    actions: signal.action ? { create: [{ text: signal.action.text, kind: signal.action.kind, position: 0 }] } : undefined,
  };
}

/** A drafted risk, once code clamped and clipped it (src/lib/risk/risk-drafts.ts). */
function aiRow(risk: ClippedRisk, projectId: string, code: string, position: number): Prisma.RiskUncheckedCreateInput {
  return {
    projectId,
    code,
    position,
    source: 'AI',
    category: risk.category,
    title: risk.title,
    cause: risk.cause,
    consequence: risk.consequence,
    probability: risk.probability,
    impact: risk.impact,
    strategy: risk.strategy,
    owner: risk.owner,
    indicator: risk.indicator,
    contingency: risk.contingency,
    relatedCodes: JSON.stringify(risk.relatedCodes),
    status: 'DRAFT',
    actions: { create: risk.actions.map((a, i) => ({ text: a.text, kind: a.kind, position: i })) },
  };
}

function signalDto(state: ReturnType<typeof signalStates>[number]): RiskSignalDto {
  const f = state.finding;
  return {
    key: state.key,
    state: state.state,
    finding: f
      ? {
          category: f.category,
          title: f.title,
          cause: f.cause,
          consequence: f.consequence,
          evidence: f.evidence,
          probability: f.probability,
          impact: f.impact,
          level: f.level,
          owner: f.owner,
          strategy: f.strategy,
          clientVisible: f.clientVisible,
          action: f.action,
        }
      : null,
    risk: state.risk,
    suggestion: state.suggestion,
  };
}

/** The register as a snapshot stores it: every risk out of draft (test-plan spec §3.8). */
async function registerSnapshot(tx: Tx, projectId: string): Promise<SnapshotRisk[]> {
  const rows = await tx.risk.findMany({ where: { projectId, status: { not: 'DRAFT' } }, include: riskInclude, orderBy: { position: 'asc' } });
  const bare = { levelOf, itemIds: new Set<string>(), sprintOf: () => null, coveringCases: 0 };
  return rows.map((row) => toSnapshotRisk(presentRisk(row, bare)));
}

export type SnapshotInput = {
  projectId: string;
  kind: SnapshotKind;
  /** KICKOFF · SPRINT:3 · COPIL:2027-01-12 */
  key: string;
  sprintIndex: number | null;
  /** yyyy-mm-dd: the kickoff day, the sprint's end, the COPIL date. */
  date: string;
  label: string;
  /** KICKOFF / COPIL: the frozen client document `{ language, mode, data }`. */
  docJson: string | null;
};

/**
 * Writes or replaces a snapshot of the register (test-plan spec §3.8), inside
 * the caller's transaction (a sprint report's upsert, a client document).
 * Only while no other snapshot has a later date, so history is never
 * rewritten: returns null when one does (nothing written). A kickoff is
 * refused once any sprint or COPIL snapshot exists.
 */
export async function saveSnapshot(tx: Tx, input: SnapshotInput): Promise<RiskSnapshot | null> {
  const existing = await tx.riskSnapshot.findMany({ where: { projectId: input.projectId }, select: { kind: true, key: true, date: true } });
  const refs = existing.map((s) => ({ kind: s.kind as SnapshotKind, key: s.key, date: s.date }));
  if (input.kind === 'KICKOFF' && isKickoffFrozen(refs)) {
    throw notReady('The kickoff baseline is frozen: download it from Documents, or make a COPIL document');
  }
  if (hasLaterSnapshot(refs, input.key, input.date)) return null;
  const data = {
    kind: input.kind,
    sprintIndex: input.sprintIndex,
    date: input.date,
    label: input.label,
    risksJson: JSON.stringify(await registerSnapshot(tx, input.projectId)),
    docJson: input.docJson,
    takenAt: new Date(),
  };
  return tx.riskSnapshot.upsert({
    where: { projectId_key: { projectId: input.projectId, key: input.key } },
    create: { projectId: input.projectId, key: input.key, ...data },
    update: data,
  });
}

export const risksService = {
  /** The register, the live signals (nothing written), the heat map, the evolution and the documents. */
  async get(projectId: string, language: Language): Promise<RiskMapDto> {
    const gathered = await gatherRiskFacts(projectId);
    const [project, rows, snapshotRows, present] = await Promise.all([
      projectOf(projectId),
      prisma.risk.findMany({ where: { projectId }, include: riskInclude, orderBy: { position: 'asc' } }),
      prisma.riskSnapshot.findMany({ where: { projectId } }),
      presentContext(projectId),
    ]);
    const risks = sortRisks(rows.map(present));
    const { signals, inputs } = computeRiskSignals(gathered.facts, language);
    const dismissed = dismissedSignals(project.dismissedSignalsJson);

    const snapshots = sortSnapshots(snapshotRows.map((row) => ({ ...presentRiskSnapshot(row), risks: snapshotRisks(row.risksJson) })));
    const figures = snapshotFigures(snapshots);
    const latest = snapshots.at(-1);
    const strip = (s: (typeof snapshots)[number]): RiskSnapshotDto => ({
      id: s.id,
      kind: s.kind,
      key: s.key,
      sprintIndex: s.sprintIndex,
      date: s.date,
      label: s.label,
      takenAt: s.takenAt,
      document: s.document,
    });

    return {
      risks,
      signals: signalStates(signals, risks.map(registerRisk), dismissed).map(signalDto),
      dismissed,
      inputs,
      heatMap: { current: heatMap(risks, 'current'), residual: heatMap(risks, 'residual') },
      levelCounts: levelCounts(risks),
      snapshots: snapshots.map((s, i) => ({ ...strip(s), ...figures[i]! })),
      trend: latest ? compareSnapshots(latest.risks, risks.map(toSnapshotRisk), today()).trend : {},
      documents: snapshots.filter((s) => s.kind !== 'SPRINT' && s.document !== null).map(strip),
    };
  },

  /** "Draft the risk map": one AI call, plus every NEW computed signal, all as drafts (test-plan spec §3.7 b). */
  async generate(projectId: string, language: Language) {
    const project = await projectOf(projectId);
    const active = await prisma.specVersion.findFirst({ where: { projectId, isActive: true }, select: { id: true } });
    if (!active) throw notReady('Review the requirements of the spec first.');
    try {
      await getAi();
    } catch (error) {
      throw new HttpError(409, error instanceof Error ? error.message : 'The AI isn’t set up.', 'AI_NOT_CONFIGURED');
    }

    return jobsService.start({ projectId, kind: 'RISKS' }, async ({ progress }) => {
      await progress('Checking the plan, the team and coverage', 0, 2);
      const gathered = await gatherRiskFacts(projectId);
      const { signals } = computeRiskSignals(gathered.facts, language);
      await progress('Reading the spec for risks', 1, 2);
      const ai = await getAi();
      const draft = await ai.draftRisks({
        project: { name: project.name, clientName: project.clientName, context: project.context, roles: gathered.roles },
        language,
        requirements: gathered.requirements,
        epics: gathered.epics,
        plan: gathered.plan ? { endDate: gathered.plan.endDate, deadline: gathered.plan.deadline?.date ?? null, sprints: gathered.plan.sprints.length } : null,
        team: gathered.team.map((t) => ({ role: t.role, people: t.people })),
        signals: signals.map((s) => ({ key: s.key, category: s.category, title: s.title })),
      });
      await progress('Writing the drafts', 2, 2);

      const drafted = await prisma.$transaction(async (tx) => {
        // A new run replaces only Claude's drafts: reviewed, computed and manual risks stay.
        await tx.risk.deleteMany({ where: { projectId, source: 'AI', status: 'DRAFT' } });
        const [register, row] = await Promise.all([
          tx.risk.findMany({ where: { projectId }, select: { id: true, code: true, title: true, category: true, status: true, signalKey: true, probability: true, impact: true, userScored: true } }),
          tx.project.findUniqueOrThrow({ where: { id: projectId }, select: { dismissedSignalsJson: true } }),
        ]);
        const fresh = signalStates(
          signals,
          register.map((r) => registerRisk({ ...r, status: r.status as RegisterRisk['status'], probability: clampScore(r.probability), impact: clampScore(r.impact) })),
          dismissedSignals(row.dismissedSignalsJson),
        ).flatMap((s) => (s.state === 'NEW' && s.finding ? [s.finding] : []));
        const drafts = clipRiskDrafts(
          draft.risks,
          { owners: new Set([...gathered.roles, PROJECT_LEAD, CLIENT_OWNER]), codes: new Set(gathered.requirements.map((r) => r.code)) },
          register.map((r) => ({ category: riskCategorySchema.catch('TECHNICAL').parse(r.category), title: r.title })),
        );
        const count = drafts.length + fresh.length;
        if (!count) return 0;
        const codes = await nextCodes(tx, projectId, count);
        let position = await nextPosition(tx, projectId);
        let i = 0;
        for (const d of drafts) await tx.risk.create({ data: aiRow(d, projectId, codes[i++]!, position++) });
        for (const s of fresh) await tx.risk.create({ data: signalRow(s, projectId, codes[i++]!, position++) });
        return drafts.length;
      });
      void projectsService.touch(projectId);
      // Shown by the UI as the finished job's step (test-plan spec §3.7 b): none is a valid answer.
      if (!drafted) return 'Claude found no additional risk';
    });
  },

  /** A risk written by hand: the user wrote it, so it's in the register at once. */
  async create(projectId: string, input: z.output<typeof riskBody>): Promise<RiskDto> {
    await assertOwner(projectId, input.owner);
    const relatedItemIds = await projectItemIds(projectId, input.relatedItemIds);
    const created = await prisma.$transaction(async (tx) => {
      const [code] = await nextCodes(tx, projectId, 1);
      return tx.risk.create({
        data: {
          projectId,
          code: code!,
          position: await nextPosition(tx, projectId),
          source: 'MANUAL',
          category: input.category,
          title: input.title,
          cause: input.cause,
          consequence: input.consequence,
          probability: input.probability,
          impact: input.impact,
          residualProbability: input.residualProbability,
          residualImpact: input.residualImpact,
          strategy: input.strategy,
          contingency: input.contingency,
          owner: input.owner,
          ownerName: input.ownerName,
          indicator: input.indicator,
          clientVisible: input.clientVisible,
          relatedCodes: JSON.stringify([...new Set(input.relatedCodes)]),
          relatedItemIds: JSON.stringify(relatedItemIds),
          status: 'OPEN',
          reviewedAt: new Date(),
        },
        include: riskInclude,
      });
    });
    void projectsService.touch(projectId);
    return presentOne(created);
  },

  /** POST …/risks: a risk by hand, one signal, or every NEW signal. */
  async add(projectId: string, body: z.output<typeof createRiskBody>): Promise<RiskDto | { count: number }> {
    if ('signalKeys' in body) return this.addAllSignals(projectId, body.language);
    if ('signalKey' in body) return this.addSignal(projectId, body.signalKey, body.language);
    return this.create(projectId, body);
  },

  /** "Add to register" on one signal; a dismissed one comes back from the "Dismissed" list. */
  async addSignal(projectId: string, key: string, language: Language): Promise<RiskDto> {
    const gathered = await gatherRiskFacts(projectId);
    const signal = computeRiskSignals(gathered.facts, language).signals.find((s) => s.key === key);
    if (!signal) throw unprocessable('Code no longer finds this risk: refresh the risk map.');
    const tracked = await prisma.risk.findFirst({ where: { projectId, signalKey: key }, select: { code: true } });
    if (tracked) throw conflict(`${tracked.code} already tracks this finding.`);
    const created = await prisma.$transaction(async (tx) => {
      const project = await tx.project.findUniqueOrThrow({ where: { id: projectId }, select: { dismissedSignalsJson: true } });
      const dismissed = dismissedSignals(project.dismissedSignalsJson);
      if (dismissed.includes(key)) {
        await tx.project.update({ where: { id: projectId }, data: { dismissedSignalsJson: JSON.stringify(dismissed.filter((k) => k !== key)) } });
      }
      const [code] = await nextCodes(tx, projectId, 1);
      const row = await tx.risk.create({ data: signalRow(signal, projectId, code!, await nextPosition(tx, projectId)) });
      return tx.risk.findUniqueOrThrow({ where: { id: row.id }, include: riskInclude });
    });
    void projectsService.touch(projectId);
    return presentOne(created);
  },

  /** "Add all": every NEW signal; dismissed ones are skipped. */
  async addAllSignals(projectId: string, language: Language): Promise<{ count: number }> {
    const gathered = await gatherRiskFacts(projectId);
    const { signals } = computeRiskSignals(gathered.facts, language);
    const count = await prisma.$transaction(async (tx) => {
      const [register, project] = await Promise.all([
        tx.risk.findMany({ where: { projectId }, select: { id: true, code: true, title: true, status: true, signalKey: true, probability: true, impact: true, userScored: true } }),
        tx.project.findUniqueOrThrow({ where: { id: projectId }, select: { dismissedSignalsJson: true } }),
      ]);
      const fresh = signalStates(
        signals,
        register.map((r) => registerRisk({ ...r, status: r.status as RegisterRisk['status'], probability: clampScore(r.probability), impact: clampScore(r.impact) })),
        dismissedSignals(project.dismissedSignalsJson),
      ).flatMap((s) => (s.state === 'NEW' && s.finding ? [s.finding] : []));
      if (!fresh.length) return 0;
      const codes = await nextCodes(tx, projectId, fresh.length);
      let position = await nextPosition(tx, projectId);
      for (const [i, s] of fresh.entries()) await tx.risk.create({ data: signalRow(s, projectId, codes[i]!, position++) });
      return fresh.length;
    });
    if (count) void projectsService.touch(projectId);
    return { count };
  },

  /** "Ignore this signal", and its undo: an ignored key is never NEW, so "Add all" skips it. */
  async dismiss(projectId: string, input: z.output<typeof dismissSignalBody>): Promise<{ dismissed: string[] }> {
    const project = await projectOf(projectId);
    const current = new Set(dismissedSignals(project.dismissedSignalsJson));
    if (input.dismissed) current.add(input.signalKey);
    else current.delete(input.signalKey);
    const dismissed = [...current].sort();
    await prisma.project.update({ where: { id: projectId }, data: { dismissedSignalsJson: JSON.stringify(dismissed) } });
    return { dismissed };
  },

  async update(riskId: string, patch: z.output<typeof riskPatch>): Promise<RiskDto> {
    const risk = await riskOf(riskId);
    if (patch.owner !== undefined) await assertOwner(risk.projectId, patch.owner);
    const data: Prisma.RiskUncheckedUpdateInput = {
      category: patch.category,
      title: patch.title,
      cause: patch.cause,
      consequence: patch.consequence,
      residualProbability: patch.residualProbability,
      residualImpact: patch.residualImpact,
      strategy: patch.strategy,
      contingency: patch.contingency,
      owner: patch.owner,
      ownerName: patch.ownerName,
      indicator: patch.indicator,
      clientVisible: patch.clientVisible,
      status: patch.status,
    };
    if (patch.relatedCodes !== undefined) data.relatedCodes = JSON.stringify([...new Set(patch.relatedCodes)]);
    if (patch.relatedItemIds !== undefined) data.relatedItemIds = JSON.stringify(await projectItemIds(risk.projectId, patch.relatedItemIds));

    const probability = patch.probability ?? risk.probability;
    const impact = patch.impact ?? risk.impact;
    if (probability !== risk.probability || impact !== risk.impact) {
      data.probability = probability;
      data.impact = impact;
      // Scored by hand, unless it's what code suggests ("apply"): then code keeps suggesting.
      data.userScored = !(await matchesFinding(risk, probability, impact));
    }

    const leavesDraft = risk.status === 'DRAFT' && patch.status !== undefined && patch.status !== 'DRAFT';
    if (patch.reviewedToday) {
      data.reviewedAt = new Date();
      if (risk.status === 'DRAFT' && patch.status === undefined) data.status = 'OPEN';
    } else if (leavesDraft && !risk.reviewedAt) {
      data.reviewedAt = new Date();
    }
    if (patch.needsReview !== undefined) {
      data.needsReview = patch.needsReview;
      if (!patch.needsReview) data.reviewNote = null;
    }

    const updated = await prisma.risk.update({ where: { id: riskId }, data, include: riskInclude });
    void projectsService.touch(risk.projectId);
    return presentOne(updated);
  },

  async remove(riskId: string) {
    const risk = await prisma.risk.findUnique({ where: { id: riskId }, select: { projectId: true } });
    if (!risk) throw notFound('Risk');
    // Its actions go with it; their backlog items stay (they're work now).
    await prisma.risk.delete({ where: { id: riskId } });
    void projectsService.touch(risk.projectId);
  },

  /** "Mark reviewed": drafts become open, and every risk given is stamped reviewed now. */
  async review(ids: string[]): Promise<{ count: number }> {
    const now = new Date();
    const [, stamped] = await prisma.$transaction([
      prisma.risk.updateMany({ where: { id: { in: ids }, status: 'DRAFT' }, data: { status: 'OPEN' } }),
      prisma.risk.updateMany({ where: { id: { in: ids } }, data: { reviewedAt: now } }),
    ]);
    const first = await prisma.risk.findFirst({ where: { id: { in: ids } }, select: { projectId: true } });
    if (first) void projectsService.touch(first.projectId);
    return { count: stamped.count };
  },

  async createAction(riskId: string, input: z.output<typeof riskActionBody>): Promise<RiskActionDto> {
    const risk = await riskOf(riskId);
    if (risk.actions.length >= MAX_ACTIONS) throw unprocessable(`A risk has at most ${MAX_ACTIONS} actions.`);
    const action = await prisma.riskAction.create({
      data: {
        riskId,
        text: input.text,
        kind: input.kind,
        dueDate: input.dueDate,
        done: input.done,
        position: (risk.actions.at(-1)?.position ?? -1) + 1,
      },
      include: riskActionInclude,
    });
    void projectsService.touch(risk.projectId);
    return presentRiskAction(action, null);
  },

  async updateAction(actionId: string, patch: z.output<typeof riskActionPatch>): Promise<RiskActionDto> {
    const action = await actionOf(actionId);
    if (patch.kind !== undefined && patch.kind !== action.kind && action.itemId && !isBacklogAction(patch.kind)) {
      throw unprocessable('This action is in the backlog: a decision or a contract change can’t have an item.');
    }
    const updated = await prisma.riskAction.update({
      where: { id: actionId },
      data: { text: patch.text, kind: patch.kind, dueDate: patch.dueDate, done: patch.done },
      include: riskActionInclude,
    });
    void projectsService.touch(action.risk.projectId);
    return presentRiskAction(updated, await sprintOfItem(action.risk.projectId, updated.itemId));
  },

  async removeAction(actionId: string) {
    const action = await actionOf(actionId);
    // The backlog item made from it stays: it's planned work now.
    await prisma.riskAction.delete({ where: { id: actionId } });
    void projectsService.touch(action.risk.projectId);
  },

  /**
   * "Add to backlog" on a spike, buffer or task (test-plan spec §3.8): creates
   * the item (in "Risk mitigation" unless another epic is picked) and links the
   * action to it, in one transaction. A buffer is pinned to the last sprint of
   * the current plan, where slack is protected.
   */
  async toBacklog(actionId: string, input: z.output<typeof actionToBacklogBody>): Promise<{ itemId: string }> {
    const action = await actionOf(actionId);
    const { risk } = action;
    const projectId = risk.projectId;
    const kind = action.kind as RiskActionDto['kind'];
    if (!isBacklogAction(kind)) throw unprocessable('Only a spike, a buffer or a task becomes a backlog item: decisions and contract changes are for the COPIL.');
    if (action.item) throw conflict(`This action is already in the backlog: “${action.item.title}”.`);

    const gathered = await gatherRiskFacts(projectId);
    if (!gathered.roles.includes(input.role)) throw unprocessable('Pick one of the project’s roles', { field: 'role' });
    if (input.epicId) {
      const epic = await prisma.epic.findFirst({ where: { id: input.epicId, projectId }, select: { id: true } });
      if (!epic) throw notFound('Epic');
    }
    const teamRoles = gathered.team.map((t) => t.role);
    const prefill = mitigationItem({
      risk: { code: risk.code, title: risk.title, owner: risk.owner, shared: risk.clientVisible && risk.status !== 'DRAFT' },
      action: { text: action.text, kind },
      roles: teamRoles.length ? teamRoles : gathered.roles,
      team: gathered.team,
      config: gathered.config,
      lastSprintIndex: gathered.plan ? gathered.plan.sprints.length - 1 : null,
    });

    const itemId = await prisma.$transaction(async (tx) => {
      let epicId = input.epicId;
      if (!epicId) {
        const existing = await tx.epic.findFirst({ where: { projectId, title: MITIGATION_EPIC_TITLE }, orderBy: { position: 'asc' }, select: { id: true } });
        if (existing) epicId = existing.id;
        else {
          const last = await tx.epic.aggregate({ where: { projectId }, _max: { position: true } });
          const epic = await tx.epic.create({
            data: { projectId, title: MITIGATION_EPIC_TITLE, description: 'Work that reduces the risks of the risk map.', position: (last._max.position ?? -1) + 1 },
          });
          epicId = epic.id;
        }
      }
      const last = await tx.item.aggregate({ where: { epicId }, _max: { position: true } });
      const item = await tx.item.create({
        data: {
          epicId,
          type: prefill.type,
          title: input.title,
          description: prefill.description,
          acceptanceCriteria: '[]',
          points: input.points,
          role: input.role,
          priority: prefill.priority,
          pinnedSprint: prefill.pinnedSprint,
          position: (last._max.position ?? -1) + 1,
        },
      });
      // Only while the action has no item yet: a second click or tab rolls back its item instead of orphaning the first.
      const linked = await tx.riskAction.updateMany({ where: { id: actionId, itemId: null }, data: { itemId: item.id } });
      if (!linked.count) throw conflict('This action is already in the backlog.');
      return item.id;
    });
    if (prefill.pinnedSprint !== null) {
      // Pinned to the old last sprint, a buffer may push items into a new one: it follows them to the end.
      const plan = await planService.plan(projectId);
      const repin = plan.state === 'ok' ? bufferRepin(plan.plan.placement[itemId], plan.plan.sprints.length) : null;
      if (repin !== null) await prisma.item.update({ where: { id: itemId }, data: { pinnedSprint: repin } });
    }
    void projectsService.touch(projectId);
    return { itemId };
  },

  /** "Freeze the kickoff baseline": once, and not after a sprint or COPIL snapshot. */
  async baseline(projectId: string): Promise<RiskSnapshotDto> {
    await projectOf(projectId);
    const kickoff = await prisma.riskSnapshot.findUnique({ where: { projectId_key: { projectId, key: 'KICKOFF' } }, select: { date: true } });
    if (kickoff) throw conflict(`The kickoff baseline was frozen on ${kickoff.date}.`);
    const row = await prisma.$transaction((tx) =>
      saveSnapshot(tx, { projectId, kind: 'KICKOFF', key: 'KICKOFF', sprintIndex: null, date: today(), label: RISK_LABELS[SIGNAL_LANGUAGE].kickoff, docJson: null }),
    );
    if (!row) throw notReady('The kickoff baseline is frozen: download it from Documents, or make a COPIL document');
    return presentRiskSnapshot(row);
  },

  /** The register as a CSV for the team: internal risks included, drafts on request (test-plan spec §3.8). */
  async csv(projectId: string, language: Language, drafts: boolean) {
    const project = await projectOf(projectId);
    const [rows, latest, items, present] = await Promise.all([
      prisma.risk.findMany({ where: { projectId }, include: riskInclude }),
      prisma.riskSnapshot.findMany({ where: { projectId } }),
      prisma.item.findMany({ where: { epic: { projectId } }, select: { id: true, title: true } }),
      presentContext(projectId),
    ]);
    const risks = rows.map(present);
    const last = sortSnapshots(latest.map((s) => ({ kind: s.kind as SnapshotKind, key: s.key, date: s.date, risksJson: s.risksJson }))).at(-1);
    const trend = last ? compareSnapshots(snapshotRisks(last.risksJson), risks.map(toSnapshotRisk), today()).trend : {};
    const body = `﻿${risksCsv(risks, { language, drafts, trend, itemTitles: new Map(items.map((i) => [i.id, i.title])) })}`; // BOM: Excel reads UTF-8 correctly
    return { body, fileName: riskCsvFileName(project.name, language) };
  },
};

/** Whether P and I are what code finds now for a computed risk (applying its suggestion). */
async function matchesFinding(risk: RiskRow, probability: number, impact: number) {
  if (risk.source !== 'COMPUTED' || !risk.signalKey) return false;
  const gathered = await gatherRiskFacts(risk.projectId);
  const finding = computeRiskSignals(gathered.facts, SIGNAL_LANGUAGE).signals.find((s) => s.key === risk.signalKey);
  return !!finding && finding.probability === probability && finding.impact === impact;
}

/** An item's sprint in the current plan (the stored run). */
async function sprintOfItem(projectId: string, itemId: string | null) {
  if (!itemId) return null;
  const run = await prisma.planRun.findFirst({ where: { projectId, isCurrent: true }, select: { result: true } });
  return parseJson(run?.result, placementSchema, { placement: {} }).placement[itemId] ?? null;
}
