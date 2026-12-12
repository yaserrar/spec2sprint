import type { RiskLevel, RiskScore } from '~/schemas/risks';
import type { ExitCriterionDto } from '~/types';
import type { TestedStats } from '~/lib/tests/test-stats';

/**
 * The sprint report sent to the client (the data, its labels in French and
 * English, and how the delivered work is split into pages). Pure: the server
 * gathers the data, `report-html.ts` draws it, Chrome prints it.
 */
export type ReportLanguage = 'fr' | 'en';

export type ReportItem = {
  title: string;
  type: 'STORY' | 'TASK';
  points: number;
  epic: string;
  codes: string[];
  description: string;
  jiraKey: string | null;
  /** Its reviewed cases passed / reviewed, from their result at generation; null when it has none (test-plan spec §3.5). */
  tests: { passed: number; total: number } | null;
};

/** The risk page of the sprint report (test-plan spec §3.8): reviewed, client-visible risks only. */
export type ReportRisks = {
  /** The 16 cells of the heat map, top row (probability 4) first. */
  cells: { probability: RiskScore; impact: RiskScore; level: RiskLevel; codes: string[] }[];
  /** The snapshot compared against (the latest one dated before the sprint's end); null when there is none. */
  since: string | null;
  /** Codes, against that snapshot; all empty without one. */
  moves: { new: string[]; closed: string[]; up: string[]; down: string[] };
  /** At most 5, by criticality; the owner already formatted. */
  top: { code: string; title: string; level: RiskLevel; owner: string; action: string | null }[];
  /** At most 5: open decisions and the client's own actions. */
  clientDecisions: { code: string; text: string; due: string | null }[];
  /** At most 5. */
  occurred: { code: string; title: string }[];
};

export type ReportAccount = { label: string; login: string; password: string; note: string };
export type ReportLink = { label: string; url: string };
export type ReportSummary = { headline: string; summary: string; highlights: string[] };

export type ReportData = {
  language: ReportLanguage;
  project: { name: string; client: string | null; accent: string };
  sprint: { number: number; total: number; name: string; goal: string; start: string; end: string };
  summary: ReportSummary | null;
  delivered: ReportItem[];
  carried: ReportItem[];
  next: { number: number; name: string; goal: string; start: string; end: string; items: ReportItem[] } | null;
  stats: {
    deliveredPoints: number;
    deliveredItems: number;
    plannedItems: number;
    projectPoints: number;
    projectDonePoints: number;
  };
  access: { demoUrl: string | null; stagingUrl: string | null; accounts: ReportAccount[]; links: ReportLink[] };
  notes: string;
  knownIssues: string;
  /** Where "done" came from: Jira statuses, or ticked by hand. */
  source: 'jira' | 'manual';
  generatedAt: string;
  /** Reviewed cases of the delivered items, from their result at generation; null when there are none (test-plan spec §3.5). */
  tested: TestedStats | null;
  /** The sprint's recette exit criteria (test-plan spec §3.2); null when `tested` is null. */
  exit: ExitCriterionDto[] | null;
  /** The project's Definition of Done, as text; null when `tested` is null. */
  dod: string[] | null;
  /** The risk page; null when it's off or nothing qualifies. */
  risks: ReportRisks | null;
};

/**
 * A report as a snapshot may hold it: snapshots frozen before the test plan
 * and the risk map have none of their fields (test-plan spec §3.5).
 */
export type StoredReportItem = Omit<ReportItem, 'tests'> & { tests?: ReportItem['tests'] };
type ReportNext = NonNullable<ReportData['next']>;
export type StoredReportData = Omit<ReportData, 'delivered' | 'carried' | 'next' | 'tested' | 'exit' | 'dod' | 'risks'> &
  Partial<Pick<ReportData, 'tested' | 'exit' | 'dod' | 'risks'>> & {
    delivered: StoredReportItem[];
    carried: StoredReportItem[];
    next: (Omit<ReportNext, 'items'> & { items: StoredReportItem[] }) | null;
  };

/** The missing fields of an old snapshot, as null: no tests page, no badge, no risk page. */
export function withReportDefaults(data: StoredReportData): ReportData {
  const item = (i: StoredReportItem): ReportItem => ({ ...i, tests: i.tests ?? null });
  return {
    ...data,
    delivered: data.delivered.map(item),
    carried: data.carried.map(item),
    next: data.next ? { ...data.next, items: data.next.items.map(item) } : null,
    tested: data.tested ?? null,
    exit: data.tested ? (data.exit ?? null) : null,
    dod: data.tested ? (data.dod ?? null) : null,
    risks: data.risks ?? null,
  };
}

export const DEFAULT_ACCENT = '#3f74f2';

/** A #rrggbb color, or the default. */
export const accentOf = (value: string | null | undefined) => (value && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : DEFAULT_ACCENT);

export const LABELS = {
  fr: {
    report: 'Rapport de sprint',
    sprint: 'Sprint',
    of: 'sur',
    preparedFor: 'Préparé pour',
    generated: 'Édité le',
    goal: 'Objectif du sprint',
    pointsDelivered: 'Points livrés',
    itemsDelivered: 'Éléments livrés',
    projectProgress: 'Avancement du projet',
    sprintOf: 'Sprint',
    summary: 'En résumé',
    highlights: 'Les points forts',
    progress: 'Avancement',
    byModule: 'Livré par module (points)',
    sprints: 'Sprints',
    done: 'terminé',
    current: 'ce sprint',
    upcoming: 'à venir',
    delivered: 'Ce qui a été livré',
    continued: 'suite',
    story: 'Fonctionnalité',
    task: 'Technique',
    points: 'pts',
    requirements: 'Exigences',
    tryIt: 'Pour tester',
    demo: 'Démo',
    demoHint: 'La vidéo de démonstration du sprint',
    staging: 'Pré-production',
    stagingHint: 'La version à tester, avant la mise en production',
    accounts: 'Comptes de test',
    account: 'Profil',
    login: 'Identifiant',
    password: 'Mot de passe',
    links: 'Liens utiles',
    scan: 'Scanner pour ouvrir',
    next: 'Et ensuite',
    nextSprint: 'Prochain sprint',
    carried: 'Reporté au prochain sprint',
    knownIssues: 'Points d’attention',
    notes: 'Notes',
    andMore: (n: number) => `et ${n} autre${n > 1 ? 's' : ''}`,
    lastSprint: 'C’était le dernier sprint du plan : la suite se décide ensemble.',
    nothingCarried: 'Rien de reporté : tout ce qui était prévu a été livré.',
    testsPassed: 'Tests réussis',
    testsBadge: 'Tests',
    testsPage: 'Tests et recette',
    testsOfDelivered: 'Cas de test relus des éléments livrés',
    passed: 'Réussis',
    failed: 'Échoués',
    blocked: 'Bloqués',
    notRun: 'Non exécutés',
    failedTests: 'Tests en échec ou bloqués',
    noFailedTests: 'Aucun test en échec ni bloqué.',
    defect: 'Anomalie',
    exitCriteria: 'Critères de sortie de recette',
    met: 'Atteint',
    notMet: 'Non atteint',
    dod: 'Definition of Done',
    risks: 'Risques',
    risksTitle: 'Les risques du projet',
    since: (label: string) => `Depuis : ${label}`,
    firstReview: 'Premier relevé : pas encore d’évolution à montrer.',
    noMove: 'Aucun mouvement.',
    noDecision: 'Rien d’attendu de votre côté pour l’instant.',
  },
  en: {
    report: 'Sprint report',
    sprint: 'Sprint',
    of: 'of',
    preparedFor: 'Prepared for',
    generated: 'Issued on',
    goal: 'Sprint goal',
    pointsDelivered: 'Points delivered',
    itemsDelivered: 'Items delivered',
    projectProgress: 'Project progress',
    sprintOf: 'Sprint',
    summary: 'In short',
    highlights: 'Highlights',
    progress: 'Progress',
    byModule: 'Delivered by module (points)',
    sprints: 'Sprints',
    done: 'done',
    current: 'this sprint',
    upcoming: 'upcoming',
    delivered: 'What was delivered',
    continued: 'continued',
    story: 'Feature',
    task: 'Technical',
    points: 'pts',
    requirements: 'Requirements',
    tryIt: 'Try it',
    demo: 'Demo',
    demoHint: 'The sprint’s demo video',
    staging: 'Pre-production',
    stagingHint: 'The version to test, before it goes live',
    accounts: 'Test accounts',
    account: 'Profile',
    login: 'Login',
    password: 'Password',
    links: 'Useful links',
    scan: 'Scan to open',
    next: 'What’s next',
    nextSprint: 'Next sprint',
    carried: 'Carried over to the next sprint',
    knownIssues: 'Things to know',
    notes: 'Notes',
    andMore: (n: number) => `and ${n} more`,
    lastSprint: 'This was the plan’s last sprint: what comes next, we decide together.',
    nothingCarried: 'Nothing carried over: everything planned was delivered.',
    testsPassed: 'Tests passed',
    testsBadge: 'Tests',
    testsPage: 'Tests and acceptance',
    testsOfDelivered: 'Reviewed test cases of the delivered items',
    passed: 'Passed',
    failed: 'Failed',
    blocked: 'Blocked',
    notRun: 'Not run',
    failedTests: 'Failed or blocked tests',
    noFailedTests: 'No failed or blocked test.',
    defect: 'Defect',
    exitCriteria: 'Acceptance exit criteria',
    met: 'Met',
    notMet: 'Not met',
    dod: 'Definition of Done',
    risks: 'Risks',
    risksTitle: 'The project’s risks',
    since: (label: string) => `Since: ${label}`,
    firstReview: 'First review: no trend to show yet.',
    noMove: 'No change.',
    noDecision: 'Nothing expected from you at this point.',
  },
} as const;

export type Labels = (typeof LABELS)[ReportLanguage];

/** "23 nov. 2026" / "23 Nov 2026", from a yyyy-mm-dd calendar day. */
export function formatDay(iso: string, language: ReportLanguage): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat(language === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(y!, m! - 1, d!));
}

export type DeliveredGroup = { epic: string; items: ReportItem[]; continued: boolean };

/** Heights on a delivered page, in mm (see report-html.ts): two item cards per row. */
export const DELIVERED_LAYOUT = { available: 150, epicTitle: 10, row: 28, cardGap: 3, groupGap: 4 } as const;

/**
 * Splits the delivered work into pages: epics in order, two item cards per
 * row. An epic that doesn't fit goes on, marked "continued", on the next page.
 */
export function paginateDelivered(items: ReportItem[], layout: { available: number; epicTitle: number; row: number; cardGap: number; groupGap: number } = DELIVERED_LAYOUT): DeliveredGroup[][] {
  const groups: { epic: string; items: ReportItem[] }[] = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last && last.epic === item.epic) last.items.push(item);
    else groups.push({ epic: item.epic, items: [item] });
  }
  const pages: DeliveredGroup[][] = [];
  let page: DeliveredGroup[] = [];
  let used = 0;
  for (const group of groups) {
    let rest = group.items;
    let continued = false;
    while (rest.length) {
      const head = (page.length ? layout.groupGap : 0) + layout.epicTitle;
      // A group needs its title and at least one row of cards (rows are card + gap, minus the last gap).
      if (page.length && used + head + layout.row - layout.cardGap > layout.available) {
        pages.push(page);
        page = [];
        used = 0;
        continue;
      }
      const rows = Math.max(1, Math.floor((layout.available - used - head + layout.cardGap) / layout.row));
      const take = rest.slice(0, rows * 2);
      page.push({ epic: group.epic, items: take, continued });
      used += head + Math.ceil(take.length / 2) * layout.row - layout.cardGap;
      rest = rest.slice(take.length);
      continued = true;
    }
  }
  if (page.length) pages.push(page);
  return pages;
}
