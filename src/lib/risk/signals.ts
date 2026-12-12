import type { ActionKind, Priority, RiskCategory, RiskStrategy } from '~/lib/ai-schemas';
import type { RiskLevel, RiskScore, RiskStatus } from '~/schemas/risks';
import type { Language } from '~/schemas/tests';
import { compareCodes, countOf } from '~/lib/format';
import type { SignalState } from '~/types';
import { addDays, workingDaysBetween, type IsoDate } from '../planner/dates';
import type { Plan, PlanConfig, PlanWarning, RoleLoad } from '../planner/planner';
import { impactOfDelay, levelOf } from './risk-matrix';
import { CLIENT_OWNER, PROJECT_LEAD, formatPercent, formatRiskDate, roleLabel } from './risk-labels';

/**
 * Risks computed by code (test-plan spec §3.7): a pure function of the
 * project's facts. Each signal has a stable key, so it's tracked across
 * runs instead of duplicated; its text comes from fixed French and English
 * templates. Code never writes the register: `signalStates` only says how
 * each signal stands against it.
 */

/** What an applied spec version did to the backlog (`SpecVersion.appliedDelta`). */
export type ScopeDelta = { pointsAdded: number; pointsRemoved: number; net: number; pointsBefore: number };

/** The current plan, as the rules need it. */
export type PlanFacts = {
  endDate: IsoDate;
  deadline: Plan['deadline'];
  sprintCount: number;
  /** Working days of a full sprint (sprint weeks × 5): what "one sprint of slack" means. */
  sprintDays: number;
  nonWorkingDays: IsoDate[];
  warnings: PlanWarning[];
  /** Points used and capacity per role, summed over every sprint of the plan. */
  load: Record<string, RoleLoad>;
};

export type TeamFact = { role: string; people: number; alsoDoes: string[] };

export type ItemFact = {
  id: string;
  title: string;
  points: number;
  role: string;
  priority: Priority;
  status: 'ACTIVE' | 'DESCOPED';
  /** Flagged by spec v2 and not reviewed yet. */
  needsReview: boolean;
  /** Dependencies the AI named that matched no item. */
  unresolvedDeps: number;
  /** Created from a mitigation action: a 13-point buffer is intended, not a "we don't know". */
  isMitigation: boolean;
};

/** Everything the rules read, gathered by `risks/facts.ts`. A missing input skips the rules that need it. */
export type RiskFacts = {
  /** Null when no plan is computed. */
  plan: PlanFacts | null;
  /** Empty when the team isn't set. */
  team: TeamFact[];
  items: ItemFact[];
  /** Codes of in-scope requirements no active item covers. */
  uncoveredCodes: string[];
  /** Null when there's no test plan yet; else the covered requirement codes with no written case (`NONE`). */
  testPlan: { untestedCodes: string[] } | null;
  /** Spec versions applied after v1, oldest first. */
  specVersions: { version: number; appliedDelta: ScopeDelta | null }[];
};

export type RiskSignal = {
  /** Stable: `DEADLINE`, `BUS_FACTOR:backend`, `OVERLOAD:qa`… */
  key: string;
  category: RiskCategory;
  title: string;
  cause: string;
  consequence: string;
  /** The facts code found. */
  evidence: string;
  probability: RiskScore;
  impact: RiskScore;
  level: RiskLevel;
  /** A team role, `project-lead` or `client`. */
  owner: string;
  strategy: RiskStrategy;
  clientVisible: boolean;
  action: { kind: ActionKind; text: string } | null;
  relatedCodes: string[];
  relatedItemIds: string[];
};

/** A rule that couldn't run, and why (English: shown in the app). */
export type SignalInput = { key: string; message: string };

/** `Plan` + its settings → the facts the rules need. */
export function planFacts(plan: Plan, config: Pick<PlanConfig, 'sprintWeeks' | 'nonWorkingDays'>): PlanFacts {
  const load: Record<string, RoleLoad> = {};
  for (const sprint of plan.sprints) {
    for (const [role, l] of Object.entries(sprint.load)) {
      const total = (load[role] ??= { used: 0, capacity: 0 });
      total.used += l.used;
      total.capacity += l.capacity;
    }
  }
  return {
    endDate: plan.endDate,
    deadline: plan.deadline,
    sprintCount: plan.sprints.length,
    sprintDays: config.sprintWeeks * 5,
    nonWorkingDays: config.nonWorkingDays,
    warnings: plan.warnings,
    load,
  };
}

/**
 * Net scope growth over the applied spec versions, against the active points
 * before the first one that stored its delta (test-plan spec §3.7, `SCOPE_GROWTH`).
 * Versions applied before this feature (no delta) are skipped. Null without a base.
 */
export function scopeGrowth(versions: { appliedDelta: ScopeDelta | null }[]): { net: number; base: number; ratio: number } | null {
  const applied = versions.flatMap((v) => (v.appliedDelta ? [v.appliedDelta] : []));
  const base = applied[0]?.pointsBefore ?? 0;
  if (base <= 0) return null;
  const net = applied.reduce((n, d) => n + d.net, 0);
  return { net, base, ratio: net / base };
}

/** A role holding at least this share of the active points, alone, is a single point of failure. */
export const BUS_FACTOR_SHARE = 0.15;
export const BUS_FACTOR_SEVERE_SHARE = 0.4;
/** Net growth of the first applied version's points: P3 from 10 %, P4 from 25 %. */
export const SCOPE_GROWTH_RATIO = 0.1;
export const SCOPE_GROWTH_SEVERE_RATIO = 0.25;
/** A role used at least this much of its capacity across the plan is overloaded. */
export const OVERLOAD_RATIO = 0.95;
/** The AI stays at 8 or below: 13 is a human "we don't know". */
export const BIG_ITEM_POINTS = 13;

const MAX_LISTED = 5;

/** "a, b, c, d, e +3" */
function listed(values: string[], max = MAX_LISTED) {
  return values.length > max
    ? `${values.slice(0, max).join(', ')} +${values.length - max}`
    : values.join(', ');
}

const quote = (text: string, language: Language) => (language === 'fr' ? `« ${text} »` : `“${text}”`);

type Finding = Omit<RiskSignal, 'level' | 'relatedCodes' | 'relatedItemIds'> & {
  relatedCodes?: string[];
  relatedItemIds?: string[];
};

function signal(finding: Finding): RiskSignal {
  return {
    ...finding,
    level: levelOf(finding.probability, finding.impact),
    relatedCodes: finding.relatedCodes ?? [],
    relatedItemIds: finding.relatedItemIds ?? [],
  };
}

/** The deadline rule: missed, then less than one sprint of slack, then less than two. */
function deadlineSignal(plan: PlanFacts, language: Language): RiskSignal | null {
  if (!plan.deadline) return null;
  const fr = language === 'fr';
  const date = formatRiskDate(plan.deadline.date, language);
  const end = formatRiskDate(plan.endDate, language);
  const base = { key: 'DEADLINE', category: 'SCHEDULE', owner: PROJECT_LEAD, clientVisible: true } as const;

  if (!plan.deadline.met) {
    const days = plan.deadline.daysLate;
    const late = fr
      ? countOf(days, 'jour ouvré', 'jours ouvrés')
      : countOf(days, 'working day', 'working days');
    return signal({
      ...base,
      title: fr
        ? `Le plan actuel dépasse l'échéance du ${date}`
        : `The current plan misses the ${date} deadline`,
      cause: fr
        ? `Le plan actuel, et non une estimation, se termine ${late} après l'échéance du ${date}.`
        : `The current plan, not a guess, ends ${late} after the ${date} deadline.`,
      consequence: fr
        ? 'Décision à prendre : renfort, réduction du périmètre ou nouvelle date.'
        : 'A decision is needed: add people, cut scope or move the date.',
      evidence: fr
        ? `Fin du plan : ${end} · échéance : ${date} · retard : ${late}`
        : `Plan ends ${end} · deadline ${date} · ${late} late`,
      probability: 4,
      impact: impactOfDelay(days),
      strategy: 'AVOID',
      action: {
        kind: 'DECISION',
        text: fr
          ? 'Choisir une option en COPIL : renfort, réduction du périmètre ou nouvelle date'
          : 'Pick an option at the steering committee: add people, cut scope or move the date',
      },
    });
  }

  const slack = workingDaysBetween(
    addDays(plan.endDate, 1),
    plan.deadline.date,
    new Set(plan.nonWorkingDays),
  );
  if (slack >= 2 * plan.sprintDays) return null;
  const left = fr
    ? countOf(slack, 'jour ouvré', 'jours ouvrés')
    : countOf(slack, 'working day', 'working days');
  const evidence = fr
    ? `Fin du plan : ${end} · échéance : ${date} · marge : ${left}`
    : `Plan ends ${end} · deadline ${date} · slack ${left}`;
  if (slack < plan.sprintDays) {
    return signal({
      ...base,
      title: fr
        ? "Moins d'un sprint de marge avant l'échéance"
        : 'Less than one sprint of slack before the deadline',
      cause: fr
        ? `Le plan actuel se termine ${left} avant l'échéance du ${date}, moins qu'un sprint (${plan.sprintDays} jours).`
        : `The current plan ends ${left} before the ${date} deadline, less than one sprint (${plan.sprintDays} days).`,
      consequence: fr
        ? "Le moindre imprévu ferait manquer l'échéance."
        : 'Any surprise would miss the deadline.',
      evidence,
      probability: 3,
      impact: 3,
      strategy: 'REDUCE',
      action: {
        kind: 'BUFFER',
        text: fr ? 'Réserver une marge dans le dernier sprint' : 'Reserve a buffer in the last sprint',
      },
    });
  }
  return signal({
    ...base,
    title: fr
      ? "Moins de deux sprints de marge avant l'échéance"
      : 'Less than two sprints of slack before the deadline',
    cause: fr
      ? `Le plan actuel se termine ${left} avant l'échéance du ${date}, moins que deux sprints.`
      : `The current plan ends ${left} before the ${date} deadline, less than two sprints.`,
    consequence: fr
      ? "Un retard de plus d'un sprint ferait manquer l'échéance."
      : 'A slip of more than one sprint would miss the deadline.',
    evidence,
    probability: 2,
    impact: 3,
    strategy: 'ACCEPT',
    action: {
      kind: 'TASK',
      text: fr ? 'Vérifier la date de fin à chaque sprint' : 'Check the end date every sprint',
    },
  });
}

/**
 * Computed risks, in the order of the rules' table (test-plan spec §3.7),
 * and the rules that couldn't run. Same facts, same output.
 */
export function computeRiskSignals(
  facts: RiskFacts,
  language: Language,
): { signals: RiskSignal[]; inputs: SignalInput[] } {
  const fr = language === 'fr';
  const signals: RiskSignal[] = [];
  const inputs: SignalInput[] = [];
  const teamRoles = new Set(facts.team.filter((t) => t.people > 0).map((t) => t.role));
  /** Roles not in the team fall back to the project lead. */
  const ownerOf = (role: string) => (teamRoles.has(role) ? role : PROJECT_LEAD);
  const active = facts.items.filter((i) => i.status === 'ACTIVE');
  const byId = new Map(active.map((i) => [i.id, i]));
  const label = (role: string) => roleLabel(role, language);

  if (!active.length) inputs.push({ key: 'backlog', message: 'No backlog yet: backlog risks not checked' });
  if (!facts.plan) inputs.push({ key: 'plan', message: 'Plan not computed: schedule risks not checked' });
  else if (!facts.plan.deadline)
    inputs.push({ key: 'deadline', message: 'No deadline: deadline risk not checked' });
  if (!teamRoles.size) inputs.push({ key: 'team', message: 'No team: team risks not checked' });
  if (!facts.testPlan) inputs.push({ key: 'tests', message: 'No test plan yet: test coverage not checked' });
  for (const v of facts.specVersions) {
    if (!v.appliedDelta) {
      inputs.push({
        key: `scope:v${v.version}`,
        message: `Scope growth not checked for v${v.version}: applied before this feature`,
      });
    }
  }

  // DEADLINE
  const deadline = facts.plan ? deadlineSignal(facts.plan, language) : null;
  if (deadline) signals.push(deadline);

  // BUS_FACTOR:<role>
  const totalPoints = active.reduce((n, i) => n + i.points, 0);
  if (totalPoints > 0) {
    for (const member of [...facts.team].sort((a, b) => a.role.localeCompare(b.role))) {
      if (member.people !== 1) continue;
      if (facts.team.some((t) => t.role !== member.role && t.people > 0 && t.alsoDoes.includes(member.role)))
        continue;
      const points = active.filter((i) => i.role === member.role).reduce((n, i) => n + i.points, 0);
      const share = points / totalPoints;
      if (share < BUS_FACTOR_SHARE) continue;
      const pct = formatPercent(share, language);
      signals.push(
        signal({
          key: `BUS_FACTOR:${member.role}`,
          category: 'TEAM',
          title: fr
            ? `Une seule personne sur le rôle ${label(member.role)}`
            : `One person in the ${label(member.role)} role`,
          cause: fr
            ? `Une seule personne tient le rôle ${label(member.role)} et porte ${pct} des points.`
            : `One person holds the ${label(member.role)} role and ${pct} of the points.`,
          consequence: fr ? 'Une absence bloquerait la livraison.' : 'One absence would stop delivery.',
          evidence: fr
            ? `${label(member.role)} : 1 personne, ${pct} des points (${points} sur ${totalPoints})`
            : `${label(member.role)}: 1 person, ${pct} of the points (${points} of ${totalPoints})`,
          probability: 2,
          impact: share >= BUS_FACTOR_SEVERE_SHARE ? 4 : 3,
          owner: PROJECT_LEAD,
          strategy: 'REDUCE',
          clientVisible: false,
          action: {
            kind: 'TASK',
            text: fr
              ? 'Travailler en binôme sur ses tickets clés, écrire un runbook et nommer un remplaçant'
              : 'Pair on its core items, write a runbook and name a backup',
          },
        }),
      );
    }
  }

  // CRITICAL_PATH
  const chain = facts.plan?.warnings.find((w) => w.kind === 'LONG_CHAIN');
  if (facts.plan && chain) {
    const items = chain.itemIds.map((id) => byId.get(id)).filter((i): i is ItemFact => i !== undefined);
    const first = items[0];
    if (first) {
      const n = chain.itemIds.length;
      signals.push(
        signal({
          key: 'CRITICAL_PATH',
          category: 'SCHEDULE',
          title: fr ? 'Chaîne de dépendances critique' : 'Critical chain of dependent items',
          cause: fr
            ? `${n} tickets dépendent les uns des autres et occupent au moins ${n} des ${facts.plan.sprintCount} sprints, à commencer par ${quote(first.title, language)}.`
            : `${n} dependent items need at least ${n} of the ${facts.plan.sprintCount} sprints, starting with ${quote(first.title, language)}.`,
          consequence: fr
            ? "Le moindre retard sur l'un d'eux décale la date de fin."
            : 'Any delay on one of them moves the end date.',
          evidence: `${items
            .slice(0, MAX_LISTED)
            .map((i) => i.title)
            .join(' → ')}${items.length > MAX_LISTED ? ` → +${items.length - MAX_LISTED}` : ''}`,
          probability: 3,
          impact: 3,
          owner: ownerOf(first.role),
          strategy: 'REDUCE',
          clientVisible: true,
          action: {
            kind: 'SPIKE',
            text: fr
              ? `Étude technique sur ${quote(first.title, language)}, et suppression des dépendances évitables`
              : `Spike on ${quote(first.title, language)}, and remove avoidable dependencies`,
          },
          relatedItemIds: items.map((i) => i.id),
        }),
      );
    }
  }

  // BIG_ITEMS
  const big = active
    .filter((i) => i.points >= BIG_ITEM_POINTS && !i.isMitigation)
    .sort((a, b) => b.points - a.points || Number(b.priority === 'MUST') - Number(a.priority === 'MUST'));
  if (big.length) {
    const biggest = big[0]!;
    signals.push(
      signal({
        key: 'BIG_ITEMS',
        category: 'TECHNICAL',
        title: fr ? 'Tickets trop gros pour être estimés' : 'Items too big to estimate',
        cause: fr
          ? `${countOf(big.length, 'ticket', 'tickets')} à ${BIG_ITEM_POINTS} points : cette taille traduit une inconnue, pas une estimation.`
          : `${countOf(big.length, 'item', 'items')} at ${BIG_ITEM_POINTS} points: that size says "we don't know", not an estimate.`,
        consequence: fr
          ? "L'effort réel peut dépasser largement le plan."
          : 'The real effort may far exceed the plan.',
        evidence: listed(big.map((i) => i.title)),
        probability: 3,
        impact: big.some((i) => i.priority === 'MUST') ? 3 : 2,
        owner: ownerOf(biggest.role),
        strategy: 'REDUCE',
        clientVisible: false,
        action: {
          kind: 'SPIKE',
          text: fr
            ? `Étude technique sur ${quote(biggest.title, language)}, puis découpage`
            : `Spike on ${quote(biggest.title, language)}, then split it`,
        },
        relatedItemIds: big.map((i) => i.id),
      }),
    );
  }

  // UNCOVERED
  if (facts.uncoveredCodes.length) {
    const codes = [...facts.uncoveredCodes].sort(compareCodes);
    const n = codes.length;
    signals.push(
      signal({
        key: 'UNCOVERED',
        category: 'SCOPE',
        title: fr ? 'Exigences non planifiées' : 'Requirements not planned',
        cause: fr
          ? n === 1
            ? "1 exigence du cahier des charges n'est couverte par aucun ticket."
            : `${n} exigences du cahier des charges ne sont couvertes par aucun ticket.`
          : `${countOf(n, 'requirement', 'requirements')} of the spec ${n === 1 ? 'is' : 'are'} covered by no item.`,
        consequence: fr
          ? 'Sans décision, elles ne seront pas livrées et la recette les réclamera.'
          : "Unless something is decided, they won't be delivered, and acceptance testing will ask for them.",
        evidence: listed(codes),
        probability: 3,
        impact: 3,
        owner: CLIENT_OWNER,
        strategy: 'AVOID',
        clientVisible: true,
        action: {
          kind: 'DECISION',
          text: fr
            ? 'Planifier ces exigences, ou les sortir du périmètre avec le client'
            : 'Plan them, or agree with the client to take them out of scope',
        },
        relatedCodes: codes,
      }),
    );
  }

  // NO_TEST_CASES
  if (facts.testPlan?.untestedCodes.length) {
    const codes = [...facts.testPlan.untestedCodes].sort(compareCodes);
    const n = codes.length;
    signals.push(
      signal({
        key: 'NO_TEST_CASES',
        category: 'QUALITY',
        title: fr ? 'Exigences sans cas de test' : 'Requirements with no test case',
        cause: fr
          ? n === 1
            ? "1 exigence planifiée n'a aucun cas de test rédigé."
            : `${n} exigences planifiées n'ont aucun cas de test rédigé.`
          : `${countOf(n, 'planned requirement has', 'planned requirements have')} no test case written.`,
        consequence: fr
          ? "Elles risquent d'arriver en recette sans avoir été testées."
          : 'They may reach acceptance testing untested.',
        evidence: listed(codes),
        probability: 3,
        impact: 2,
        owner: teamRoles.has('qa') ? 'qa' : PROJECT_LEAD,
        strategy: 'REDUCE',
        clientVisible: false,
        action: {
          kind: 'TASK',
          text: fr ? 'Rédiger et relire leurs cas de test' : 'Draft and review their test cases',
        },
        relatedCodes: codes,
      }),
    );
  }

  // SCOPE_GROWTH
  const applied = facts.specVersions.filter((v) => v.appliedDelta !== null);
  const growth = scopeGrowth(facts.specVersions);
  if (growth) {
    const { net, base, ratio } = growth;
    if (ratio >= SCOPE_GROWTH_RATIO) {
      const pct = formatPercent(ratio, language);
      signals.push(
        signal({
          key: 'SCOPE_GROWTH',
          category: 'SCOPE',
          title: fr ? 'Croissance du périmètre' : 'Scope growth',
          cause: fr
            ? `Les nouvelles versions du cahier des charges ajoutent ${net} points nets, soit ${pct} du périmètre de départ (${base} points).`
            : `New versions of the spec add a net ${net} points, ${pct} of the initial scope (${base} points).`,
          consequence: fr
            ? "Sans avenant, l'effort supplémentaire reste à la charge du projet."
            : 'Without a change request, the project absorbs the extra effort.',
          evidence: applied
            .map(
              (v) =>
                `v${v.version}${fr ? ' : ' : ': '}+${v.appliedDelta!.pointsAdded} / −${v.appliedDelta!.pointsRemoved}`,
            )
            .join(' · '),
          probability: ratio >= SCOPE_GROWTH_SEVERE_RATIO ? 4 : 3,
          impact: 3,
          owner: PROJECT_LEAD,
          strategy: 'TRANSFER',
          clientVisible: true,
          action: {
            kind: 'CONTRACT',
            text: fr
              ? 'Avenant au contrat, avec la synthèse des changements'
              : 'Change request, with the change summary',
          },
        }),
      );
    }
  }

  // SPEC_REVIEW
  const toReview = active.filter((i) => i.needsReview);
  if (toReview.length) {
    const n = toReview.length;
    signals.push(
      signal({
        key: 'SPEC_REVIEW',
        category: 'SCOPE',
        title: fr
          ? 'Tickets à revoir après la nouvelle version du cahier des charges'
          : 'Items to review after the new spec version',
        cause: fr
          ? n === 1
            ? "1 ticket touché par la nouvelle version n'est pas encore revu."
            : `${n} tickets touchés par la nouvelle version ne sont pas encore revus.`
          : `${countOf(n, 'item', 'items')} touched by the new spec version ${n === 1 ? 'is' : 'are'} not reviewed yet.`,
        consequence: fr
          ? "L'équipe risque de livrer une version périmée de ces fonctionnalités."
          : 'The team may build an outdated version of these features.',
        evidence: listed(toReview.map((i) => i.title)),
        probability: 3,
        impact: 2,
        owner: PROJECT_LEAD,
        strategy: 'REDUCE',
        clientVisible: false,
        action: {
          kind: 'TASK',
          text: fr ? 'Les revoir avant le prochain sprint' : 'Review them before the next sprint',
        },
        relatedItemIds: toReview.map((i) => i.id),
      }),
    );
  }

  // OVERLOAD:<role>
  if (facts.plan && teamRoles.size) {
    const overloaded = new Map<string, number[]>();
    for (const w of facts.plan.warnings) {
      if (w.kind === 'OVERLOADED') overloaded.set(w.role, [...(overloaded.get(w.role) ?? []), w.sprint]);
    }
    const roles = new Set(overloaded.keys());
    for (const [role, l] of Object.entries(facts.plan.load)) {
      if (l.capacity > 0 && l.used / l.capacity >= OVERLOAD_RATIO) roles.add(role);
    }
    for (const role of [...roles].sort()) {
      const sprints = [...new Set(overloaded.get(role) ?? [])].sort((a, b) => a - b).map((s) => s + 1);
      const l = facts.plan.load[role] ?? { used: 0, capacity: 0 };
      const pct = formatPercent(l.capacity ? l.used / l.capacity : 1, language);
      signals.push(
        signal({
          key: `OVERLOAD:${role}`,
          category: 'TEAM',
          title: fr ? `Surcharge : ${label(role)}` : `Overload: ${label(role)}`,
          cause: sprints.length
            ? fr
              ? `Le rôle ${label(role)} dépasse sa capacité ${sprints.length === 1 ? 'au sprint' : 'aux sprints'} ${sprints.join(', ')}.`
              : `The ${label(role)} role is over capacity in sprint${sprints.length === 1 ? '' : 's'} ${sprints.join(', ')}.`
            : fr
              ? `Le rôle ${label(role)} est occupé à ${pct} de sa capacité sur l'ensemble du plan.`
              : `The ${label(role)} role is busy ${pct} of its capacity across the plan.`,
          consequence: fr
            ? 'Aucune marge pour absorber un imprévu : des tickets glisseront.'
            : 'No room to absorb a surprise: items will slip.',
          evidence: fr
            ? `${label(role)} : ${l.used} points sur ${l.capacity} de capacité (${pct})`
            : `${label(role)}: ${l.used} of ${l.capacity} points of capacity (${pct})`,
          probability: 3,
          impact: 2,
          owner: PROJECT_LEAD,
          strategy: 'REDUCE',
          clientVisible: false,
          action: {
            kind: 'TASK',
            text: fr
              ? 'Déplacer les tickets épinglés, ou ajouter de la capacité'
              : 'Move pinned items, or add capacity',
          },
        }),
      );
    }
  }

  // UNRESOLVED_DEPS
  const unresolved = active.filter((i) => i.unresolvedDeps > 0);
  if (unresolved.length) {
    const n = unresolved.length;
    signals.push(
      signal({
        key: 'UNRESOLVED_DEPS',
        category: 'TECHNICAL',
        title: fr ? 'Dépendances non résolues' : 'Unresolved dependencies',
        cause: fr
          ? n === 1
            ? '1 ticket cite des dépendances qui ne correspondent à aucun ticket.'
            : `${n} tickets citent des dépendances qui ne correspondent à aucun ticket.`
          : `${countOf(n, 'item names', 'items name')} dependencies that match no item.`,
        consequence: fr
          ? 'Le plan peut ordonner ces tickets dans le mauvais ordre.'
          : 'The plan may schedule these items in the wrong order.',
        evidence: listed(unresolved.map((i) => i.title)),
        probability: 2,
        impact: 2,
        owner: PROJECT_LEAD,
        strategy: 'REDUCE',
        clientVisible: false,
        action: { kind: 'TASK', text: fr ? 'Les corriger dans le backlog' : 'Fix them in the backlog' },
        relatedItemIds: unresolved.map((i) => i.id),
      }),
    );
  }

  return { signals, inputs };
}

/** What `signalStates` needs from a register row. */
export type RegisterRisk = {
  id: string;
  code: string;
  title: string;
  status: RiskStatus;
  signalKey: string | null;
  probability: RiskScore;
  impact: RiskScore;
  /** P or I edited by hand: code stops suggesting. */
  userScored: boolean;
};

export type SignalStatus = {
  key: string;
  state: SignalState;
  /** What code finds now; null when the condition is gone. */
  finding: RiskSignal | null;
  risk: { id: string; code: string; title: string; status: RiskStatus } | null;
  /** TRACKED: code scores it differently and the user never scored it by hand. */
  suggestion: { probability: RiskScore; impact: RiskScore } | null;
};

/**
 * How each signal stands against the register, without writing anything:
 * NEW (no risk has the key), TRACKED (a risk not closed has it), RETURNED
 * (a closed risk has it and it fires again), DISMISSED (ignored by the
 * user, never NEW), then GONE for every open risk whose key no longer fires.
 */
export function signalStates(
  signals: readonly RiskSignal[],
  risks: readonly RegisterRisk[],
  dismissed: readonly string[],
): SignalStatus[] {
  const byKey = new Map(risks.filter((r) => r.signalKey !== null).map((r) => [r.signalKey!, r]));
  const ignored = new Set(dismissed);
  const ref = (r: RegisterRisk) => ({ id: r.id, code: r.code, title: r.title, status: r.status });
  const states: SignalStatus[] = signals.map((s) => {
    const risk = byKey.get(s.key);
    if (!risk)
      return {
        key: s.key,
        state: ignored.has(s.key) ? 'DISMISSED' : 'NEW',
        finding: s,
        risk: null,
        suggestion: null,
      };
    if (risk.status === 'CLOSED')
      return { key: s.key, state: 'RETURNED', finding: s, risk: ref(risk), suggestion: null };
    const differs = risk.probability !== s.probability || risk.impact !== s.impact;
    return {
      key: s.key,
      state: 'TRACKED',
      finding: s,
      risk: ref(risk),
      suggestion: differs && !risk.userScored ? { probability: s.probability, impact: s.impact } : null,
    };
  });
  const firing = new Set(signals.map((s) => s.key));
  const gone = risks
    .filter(
      (r) =>
        r.signalKey !== null &&
        !firing.has(r.signalKey) &&
        (r.status === 'DRAFT' || r.status === 'OPEN' || r.status === 'MITIGATING'),
    )
    .sort((a, b) => compareCodes(a.code, b.code));
  for (const r of gone)
    states.push({ key: r.signalKey!, state: 'GONE', finding: null, risk: ref(r), suggestion: null });
  return states;
}
