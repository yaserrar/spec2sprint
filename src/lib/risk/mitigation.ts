import { POINTS, type ActionKind } from '~/lib/ai-schemas';
import { roleCapacity, type PlanConfig, type PlanRole } from '../planner/planner';

/**
 * "Add to backlog" on a mitigation action (test-plan spec §3.8): the item
 * the dialog is prefilled with. Pure; `risks.service.ts` writes it.
 */

/** Actions that can become backlog items. DECISION and CONTRACT are for the COPIL and the contract. */
export const BACKLOG_ACTION_KINDS = ['SPIKE', 'BUFFER', 'TASK'] as const;
export type BacklogActionKind = (typeof BACKLOG_ACTION_KINDS)[number];

export const isBacklogAction = (kind: ActionKind): kind is BacklogActionKind =>
  (BACKLOG_ACTION_KINDS as readonly ActionKind[]).includes(kind);

/** The epic mitigation items go to by default, created at the end of the backlog on first use. */
export const MITIGATION_EPIC_TITLE = 'Risk mitigation';

export const SPIKE_POINTS = 3;
export const TASK_POINTS = 2;
const TITLE_MAX = 200;

export type MitigationInput = {
  /** `shared`: reviewed (out of `DRAFT`) and client-visible, so its title may go to the client's Jira. */
  risk: { code: string; title: string; owner: string; shared: boolean };
  action: { text: string; kind: BacklogActionKind };
  /** The team's roles in order (the project's roles when there's no team yet). */
  roles: readonly string[];
  /** The team with its velocity (empty when not set), and the plan settings (null when not set): what sizes a buffer. */
  team: readonly PlanRole[];
  config: PlanConfig | null;
  /** The last sprint of the current plan (0-based); null without a plan. */
  lastSprintIndex: number | null;
};

export type MitigationItem = {
  title: string;
  description: string;
  type: 'TASK';
  priority: 'MUST';
  role: string;
  points: (typeof POINTS)[number];
  /** Buffers land at the end of the plan, where slack is protected. */
  pinnedSprint: number | null;
};

/** The largest value of the points scale that fits `capacity`, so a buffer always fits a sprint (1 at least). */
export function bufferPoints(capacity: number): (typeof POINTS)[number] {
  return [...POINTS].reverse().find((p) => p <= capacity) ?? POINTS[0];
}

const clip = (text: string) =>
  text.length > TITLE_MAX ? `${text.slice(0, TITLE_MAX - 1).trimEnd()}…` : text;

export function mitigationItem(input: MitigationInput): MitigationItem {
  const { risk, action } = input;
  const role = input.roles.includes(risk.owner) ? risk.owner : (input.roles[0] ?? risk.owner);
  const member = input.team.find((t) => t.role === role);
  let points: MitigationItem['points'] = action.kind === 'SPIKE' ? SPIKE_POINTS : TASK_POINTS;
  if (action.kind === 'BUFFER') {
    // The nominal capacity the planner's TOO_BIG check uses; without a team or settings, a spike's size.
    points = member && input.config ? bufferPoints(roleCapacity(member, input.config)) : SPIKE_POINTS;
  }
  const title =
    action.kind === 'SPIKE'
      ? `Spike: ${action.text.trim()}`
      : action.kind === 'BUFFER'
        ? `Buffer: ${risk.title.trim()}`
        : action.text.trim();
  return {
    title: clip(title),
    // The description goes to Jira as it is: an internal or draft risk's title stays in the app.
    description: risk.shared ? `Mitigates ${risk.code}: ${risk.title.trim()}` : `Mitigates ${risk.code}`,
    type: 'TASK',
    priority: 'MUST',
    role,
    points,
    pinnedSprint: action.kind === 'BUFFER' ? input.lastSprintIndex : null,
  };
}

/**
 * Where a buffer goes once the plan was computed with it pinned to the old last
 * sprint (test-plan spec §3.8): when it took that sprint's capacity and pushed
 * other items into a new sprint, it moves to the new last sprint, so it stays
 * at the end of the plan. Null when it's there already.
 */
export function bufferRepin(placedSprint: number | undefined, sprintCount: number): number | null {
  const last = sprintCount - 1;
  return last < 0 || placedSprint === last ? null : last;
}
