import { compareCodes } from '~/lib/format';
import { CLIENT_OWNER, formatOwner } from '~/lib/risk/risk-labels';
import { heatMap, isLiveRisk, LEVEL_RANK, levelOf, occurredRisks, sortRisks } from '~/lib/risk/risk-matrix';
import { compareSnapshots, movesOf } from '~/lib/risk/trend';
import type { SnapshotRisk } from '~/types';
import type { ReportLanguage, ReportRisks } from './report-data';

/**
 * The risk page of a sprint report (test-plan spec §3.8): the small heat map,
 * what moved since the previous snapshot, the main risks with their porteur
 * and action, the client's open decisions and the risks that occurred. Only
 * reviewed, client-visible risks reach it. Pure, no I/O.
 */

/** At most this many rows in each list of the page. */
export const REPORT_RISK_ROWS = 5;

type PageRisk = Pick<SnapshotRisk, 'status' | 'clientVisible' | 'probability' | 'impact'>;

/** What the client may see: reviewed (out of draft) and client-visible. */
const forClient = <T extends PageRisk>(risks: readonly T[]) => risks.filter((r) => r.clientVisible && r.status !== 'DRAFT');

/** "Auto": on only when an open, reviewed, client-visible High or Critical risk exists. */
export function autoIncludeRisks(risks: readonly PageRisk[]): boolean {
  return forClient(risks).some((r) => isLiveRisk(r.status) && LEVEL_RANK[levelOf(r.probability, r.impact)] >= LEVEL_RANK.HIGH);
}

/** `SprintReport.includeRisks`: null = automatic, true / false = forced. */
export const isRiskPageOn = (include: boolean | null, risks: readonly PageRisk[]) => include ?? autoIncludeRisks(risks);

/** Whether anything would be on the page: an open, mitigating or occurred client risk. */
export const hasReportRisks = (risks: readonly PageRisk[]) => forClient(risks).some((r) => isLiveRisk(r.status) || r.status === 'OCCURRED');

export type ReportRisksInput = {
  /** `SprintReport.includeRisks`. */
  include: boolean | null;
  /** The register now, as a snapshot stores it (drafts and internal risks are left out here). */
  risks: readonly SnapshotRisk[];
  /** The latest snapshot dated before the sprint's end, never the sprint's own. */
  previous: { label: string; risks: readonly SnapshotRisk[] } | null;
  /** The sprint's end (yyyy-mm-dd). */
  date: string;
  language: ReportLanguage;
};

/** The page's data, frozen in the report's snapshot; null when it's off or nothing qualifies. */
export function reportRisks(input: ReportRisksInput): ReportRisks | null {
  if (!isRiskPageOn(input.include, input.risks) || !hasReportRisks(input.risks)) return null;
  const risks = forClient(input.risks);
  const live = sortRisks(risks.filter((r) => isLiveRisk(r.status)));
  const moves = input.previous
    ? movesOf(compareSnapshots(forClient(input.previous.risks), risks, input.date).trend)
    : { new: [], closed: [], up: [], down: [] };

  const decisions = [...live]
    .sort((a, b) => compareCodes(a.code, b.code))
    .flatMap((r) => r.actions.filter((a) => !a.done && (a.kind === 'DECISION' || r.owner === CLIENT_OWNER)).map((a) => ({ code: r.code, text: a.text, due: a.dueDate })))
    // By due date, undated last; the code order stays for equal dates.
    .sort((a, b) => (a.due ?? '9999-99-99').localeCompare(b.due ?? '9999-99-99'));

  return {
    cells: heatMap(risks, 'current'),
    since: input.previous?.label ?? null,
    moves,
    top: live.slice(0, REPORT_RISK_ROWS).map((r) => ({
      code: r.code,
      title: r.title,
      level: levelOf(r.probability, r.impact),
      owner: formatOwner(r.owner, r.ownerName, input.language),
      action: (r.actions.find((a) => !a.done) ?? r.actions[0])?.text ?? null,
    })),
    clientDecisions: decisions.slice(0, REPORT_RISK_ROWS),
    occurred: occurredRisks(risks)
      .slice(0, REPORT_RISK_ROWS)
      .map((r) => ({ code: r.code, title: r.title })),
  };
}
