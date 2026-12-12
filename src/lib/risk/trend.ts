import type { ActionKind } from '~/lib/ai-schemas';
import type { RiskLevel, SnapshotKind } from '~/schemas/risks';
import type { RiskTrend, SnapshotRisk } from '~/types';
import { compareCodes } from '~/lib/format';
import { criticalityOf, isLiveRisk, LEVEL_RANK, levelCounts, levelOf } from './risk-matrix';

/**
 * How the register moved between two snapshots (test-plan spec §3.8): per
 * risk NEW, UP, DOWN, STABLE (by level, then criticality), CLOSED or
 * OCCURRED, the actions done since and the actions late. Pure, no I/O.
 */

/** What a snapshot stores, from a register row or a DTO. */
export type SnapshotSource = Omit<SnapshotRisk, 'actions' | 'reviewedAt'> & {
  reviewedAt: string | Date | null;
  actions: readonly { text: string; kind: ActionKind; dueDate: string | null; done: boolean }[];
};

export function toSnapshotRisk(risk: SnapshotSource): SnapshotRisk {
  return {
    code: risk.code,
    title: risk.title,
    category: risk.category,
    probability: risk.probability,
    impact: risk.impact,
    residualProbability: risk.residualProbability,
    residualImpact: risk.residualImpact,
    status: risk.status,
    owner: risk.owner,
    ownerName: risk.ownerName,
    clientVisible: risk.clientVisible,
    reviewedAt: risk.reviewedAt instanceof Date ? risk.reviewedAt.toISOString() : risk.reviewedAt,
    actions: risk.actions.map((a) => ({ text: a.text, kind: a.kind, dueDate: a.dueDate, done: a.done })),
  };
}

/** An action of a risk, in the "done / late since the last COPIL" lists. */
export type ActionMove = {
  code: string;
  riskTitle: string;
  text: string;
  kind: ActionKind;
  dueDate: string | null;
};

export type SnapshotComparison = {
  /** Every risk of `after` that is (or was) in the register, by code. Drafts are left out. */
  trend: Record<string, RiskTrend>;
  /** Done in `after`, not done (or not there) in `before`. */
  actionsDone: ActionMove[];
  /** Not done, due before `after`'s date, on a risk still open or being mitigated. */
  actionsLate: ActionMove[];
};

function trendOf(before: SnapshotRisk | undefined, after: SnapshotRisk): RiskTrend | null {
  const was = before && before.status !== 'DRAFT' ? before.status : null;
  if (after.status === 'OCCURRED') return was === 'OCCURRED' ? 'STABLE' : 'OCCURRED';
  if (after.status === 'CLOSED') {
    if (was === null) return null; // closed before anyone saw it open: not a move
    return was === 'CLOSED' ? 'STABLE' : 'CLOSED';
  }
  // Open or being mitigated: new to the register, or back after being closed.
  if (was === null || was === 'CLOSED') return 'NEW';
  const levelMove =
    LEVEL_RANK[levelOf(after.probability, after.impact)] -
    LEVEL_RANK[levelOf(before!.probability, before!.impact)];
  const move =
    levelMove ||
    criticalityOf(after.probability, after.impact) - criticalityOf(before!.probability, before!.impact);
  return move > 0 ? 'UP' : move < 0 ? 'DOWN' : 'STABLE';
}

/** `afterDate`: the later snapshot's date (yyyy-mm-dd), or today for the live register. */
export function compareSnapshots(
  before: readonly SnapshotRisk[],
  after: readonly SnapshotRisk[],
  afterDate: string,
): SnapshotComparison {
  const previous = new Map(before.map((r) => [r.code, r]));
  const trend: Record<string, RiskTrend> = {};
  const actionsDone: ActionMove[] = [];
  const actionsLate: ActionMove[] = [];
  for (const risk of [...after].sort((a, b) => compareCodes(a.code, b.code))) {
    if (risk.status === 'DRAFT') continue;
    const old = previous.get(risk.code);
    const move = trendOf(old, risk);
    if (move) trend[risk.code] = move;
    const doneBefore = new Set(
      (old?.actions ?? []).filter((a) => a.done).map((a) => `${a.kind}\u0000${a.text}`),
    );
    for (const a of risk.actions) {
      const ref = { code: risk.code, riskTitle: risk.title, text: a.text, kind: a.kind, dueDate: a.dueDate };
      if (a.done && !doneBefore.has(`${a.kind}\u0000${a.text}`)) actionsDone.push(ref);
      if (!a.done && a.dueDate !== null && a.dueDate < afterDate && isLiveRisk(risk.status))
        actionsLate.push(ref);
    }
  }
  return { trend, actionsDone, actionsLate };
}

/** Codes per move, for the report's risk page and the COPIL document. */
export function movesOf(trend: Record<string, RiskTrend>): {
  new: string[];
  closed: string[];
  up: string[];
  down: string[];
} {
  const codes = (t: RiskTrend) =>
    Object.keys(trend)
      .filter((code) => trend[code] === t)
      .sort(compareCodes);
  return { new: codes('NEW'), closed: codes('CLOSED'), up: codes('UP'), down: codes('DOWN') };
}

export type SnapshotFigures = {
  levelCounts: Record<RiskLevel, number>;
  occurred: number;
  /** Against the snapshot before it; null for the first one (nothing to compare with). */
  moves: { new: number; closed: number; up: number; down: number } | null;
};

/** The evolution chart's figures, one per snapshot, in the order given (date order). */
export function snapshotFigures(
  snapshots: readonly { date: string; risks: readonly SnapshotRisk[] }[],
): SnapshotFigures[] {
  return snapshots.map((snapshot, i) => {
    const before = snapshots[i - 1];
    const moves = before
      ? movesOf(compareSnapshots(before.risks, snapshot.risks, snapshot.date).trend)
      : null;
    return {
      levelCounts: levelCounts(snapshot.risks),
      occurred: snapshot.risks.filter((r) => r.status === 'OCCURRED').length,
      moves: moves
        ? { new: moves.new.length, closed: moves.closed.length, up: moves.up.length, down: moves.down.length }
        : null,
    };
  });
}

/** What a snapshot needs to be ordered and chosen. */
export type SnapshotRef = { kind: SnapshotKind; key: string; date: string };

const KIND_ORDER: Record<SnapshotKind, number> = { KICKOFF: 0, SPRINT: 1, COPIL: 2 };

/** Date order; on the same day, the kickoff, then a sprint's end, then a COPIL. */
export function sortSnapshots<T extends SnapshotRef>(snapshots: readonly T[]): T[] {
  return [...snapshots].sort(
    (a, b) =>
      a.date.localeCompare(b.date) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.key.localeCompare(b.key),
  );
}

/**
 * What a document compares against. A sprint report: the latest snapshot
 * dated before the sprint's end (never its own). A COPIL document: the
 * previous COPIL, else the kickoff baseline. A kickoff: nothing.
 */
export function previousSnapshot<T extends SnapshotRef>(
  snapshots: readonly T[],
  date: string,
  kind: SnapshotKind,
): T | null {
  const sorted = sortSnapshots(snapshots);
  if (kind === 'SPRINT') return sorted.filter((s) => s.date < date).at(-1) ?? null;
  if (kind === 'COPIL') {
    return (
      sorted.filter((s) => s.kind === 'COPIL' && s.date < date).at(-1) ??
      sorted.find((s) => s.kind === 'KICKOFF' && s.date <= date) ??
      null
    );
  }
  return null;
}

/**
 * A snapshot is written or replaced only while no other snapshot has a
 * later date, so regenerating sprint 1's report during sprint 4 never
 * rewrites history.
 */
export const hasLaterSnapshot = (snapshots: readonly SnapshotRef[], key: string, date: string) =>
  snapshots.some((s) => s.key !== key && s.date > date);

/** The kickoff baseline is frozen once any sprint or COPIL snapshot exists, whatever its date. */
export const isKickoffFrozen = (snapshots: readonly SnapshotRef[]) =>
  snapshots.some((s) => s.kind !== 'KICKOFF');
