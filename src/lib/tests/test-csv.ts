import {
  TEST_KIND_LABEL,
  TEST_LEVEL_LABEL,
  TEST_MODE_LABEL,
  type TestKind,
  type TestLevel,
  type TestMode,
} from '~/lib/ai-schemas';
import { csvField } from '~/lib/coverage';
import { compareCodes, fileSlug } from '~/lib/format';
import type { ExitKey } from '~/types';
import {
  TEST_PRIORITY_LABEL,
  TEST_RESULT_LABEL,
  TEST_STATUS_LABEL,
  type Language,
  type TestPriority,
  type TestResult,
  type TestStatus,
} from '~/schemas/tests';
import { MAX_BLOCKED } from './exit-criteria';

/**
 * The test cases as CSV for QA (test-plan spec §3.4): the *cahier de
 * recette* in French. One row per case, values through the label maps of
 * test-plan spec §9 (never a raw enum), CRLF. The service adds the UTF-8
 * BOM, as it does for the coverage and risk CSVs.
 */

export type Severity = 'BLOCKING' | 'MAJOR' | 'MINOR';

export type TestLabels = {
  kinds: Record<TestKind, string>;
  levels: Record<TestLevel, string>;
  modes: Record<TestMode, string>;
  statuses: Record<TestStatus, string>;
  results: Record<TestResult, string>;
  priorities: Record<TestPriority, string>;
  exit: Record<ExitKey, string>;
  severities: Record<Severity, string>;
  /** A result recorded with "Mark the rest as passed". */
  bulk: string;
  sprint: (index: number) => string;
};

/**
 * Client-facing words of the test plan (test-plan spec §9), shared by the CSV
 * and the test strategy. The English values are the app's own labels.
 */
export const TEST_LABELS: Record<Language, TestLabels> = {
  fr: {
    kinds: {
      MAIN: 'Nominal',
      EDGE: 'Cas limite',
      ERROR: "Cas d'erreur",
      PERMISSION: "Droits d'accès",
      NON_FUNCTIONAL: 'Non fonctionnel',
    },
    levels: { UNIT: 'Unitaire', API: 'API', E2E: 'Bout en bout' },
    modes: { AUTOMATED: 'Automatisé', MANUAL: 'Manuel' },
    statuses: { DRAFT: 'Brouillon', REVIEWED: 'Relu' },
    results: { NOT_RUN: 'Non exécuté', PASSED: 'Réussi', FAILED: 'Échoué', BLOCKED: 'Bloqué' },
    priorities: { HIGH: 'Haute', MEDIUM: 'Moyenne', LOW: 'Basse' },
    exit: {
      HIGH_RUN: 'Tous les cas de priorité haute exécutés',
      NO_HIGH_FAILED: 'Aucun cas de priorité haute en échec',
      BLOCKED_MAX: `Au plus ${MAX_BLOCKED} cas bloqués`,
      MUST_WRITTEN: 'Cas rédigés pour chaque critère des tickets MUST',
    },
    severities: { BLOCKING: 'Bloquante', MAJOR: 'Majeure', MINOR: 'Mineure' },
    bulk: 'Marqué réussi en lot',
    sprint: (index) => `Sprint ${index + 1}`,
  },
  en: {
    kinds: TEST_KIND_LABEL,
    levels: TEST_LEVEL_LABEL,
    modes: TEST_MODE_LABEL,
    statuses: TEST_STATUS_LABEL,
    results: TEST_RESULT_LABEL,
    priorities: TEST_PRIORITY_LABEL,
    exit: {
      HIGH_RUN: 'Every high-priority case run',
      NO_HIGH_FAILED: 'No high-priority case failed',
      BLOCKED_MAX: `At most ${MAX_BLOCKED} cases blocked`,
      MUST_WRITTEN: 'Cases written for every criterion of MUST items',
    },
    severities: { BLOCKING: 'Blocking', MAJOR: 'Major', MINOR: 'Minor' },
    bulk: 'Marked passed in bulk',
    sprint: (index) => `Sprint ${index + 1}`,
  },
};

/** The note stored with "Mark the rest as passed" (test-plan spec §3.5); client documents show `TEST_LABELS[lang].bulk`. */
export const BULK_NOTE = TEST_LABELS.en.bulk;

/** A result note as a client reads it: the bulk note in their language, any other note as typed. */
export function resultNoteText(note: string | null, lang: Language): string {
  if (!note) return '';
  return note === BULK_NOTE ? TEST_LABELS[lang].bulk : note;
}

const HEADERS: Record<Language, string[]> = {
  en: [
    'Code',
    'Epic',
    'Item',
    'Jira key',
    'Requirements',
    'Criterion #',
    'Acceptance criterion',
    'Title',
    'Kind',
    'Level',
    'Mode',
    'Priority',
    'Preconditions',
    'Steps',
    'Expected result',
    'Test data',
    'Status',
    'Result',
    'Run in sprint',
    'Defect',
    'Comment',
  ],
  fr: [
    'Code',
    'Epic',
    'Ticket',
    'Clé Jira',
    'Exigences',
    'N° critère',
    "Critère d'acceptation",
    'Titre',
    'Type de cas',
    'Niveau',
    'Mode',
    'Priorité',
    'Prérequis',
    'Étapes',
    'Résultat attendu',
    'Jeu de données',
    'Statut',
    'Résultat',
    "Sprint d'exécution",
    'Anomalie',
    'Commentaire',
  ],
};

export type CsvCase = {
  code: string;
  title: string;
  kind: TestKind;
  level: TestLevel;
  mode: TestMode;
  priority: TestPriority;
  criterionIndex: number | null;
  criterionText: string;
  requirementCodes: string[];
  preconditions: string;
  steps: string[];
  expected: string;
  testData: string;
  status: TestStatus;
  result: TestResult;
  resultSprint: number | null;
  resultNote: string | null;
  defectKey: string | null;
};

export type CsvItem = {
  title: string;
  status: 'ACTIVE' | 'DESCOPED';
  jiraKey: string | null;
  /** The requirement codes it covers: the "Requirements" of its cases that cite none. */
  requirementCodes: string[];
  acceptanceCriteria: string[];
  cases: CsvCase[];
};

/** Epics and items in backlog order (a `TestPlanDto`'s epics fit as they are). */
export type TestCsvInput = { epics: { title: string; items: CsvItem[] }[] };

/** "1. Open the page" and so on, one step per line of the cell. */
export const numberedSteps = (steps: string[]) => steps.map((step, i) => `${i + 1}. ${step}`).join('\n');

/**
 * Only reviewed cases unless `drafts`; descoped items are left out. Cases
 * follow the epics' and items' order, then their codes.
 */
export function testCasesCsv(input: TestCsvInput, lang: Language, options: { drafts: boolean }): string {
  const labels = TEST_LABELS[lang];
  const lines = [HEADERS[lang].map(csvField).join(',')];
  for (const epic of input.epics) {
    for (const item of epic.items) {
      if (item.status === 'DESCOPED') continue;
      const cases = item.cases
        .filter((c) => options.drafts || c.status === 'REVIEWED')
        .sort((a, b) => compareCodes(a.code, b.code));
      for (const c of cases) {
        const linked = c.criterionIndex !== null;
        const ran = c.result !== 'NOT_RUN';
        lines.push(
          [
            c.code,
            epic.title,
            item.title,
            item.jiraKey ?? '',
            (c.requirementCodes.length ? c.requirementCodes : item.requirementCodes).join(', '),
            linked ? c.criterionIndex! + 1 : '',
            linked ? (item.acceptanceCriteria[c.criterionIndex!] ?? c.criterionText) : '',
            c.title,
            labels.kinds[c.kind],
            labels.levels[c.level],
            labels.modes[c.mode],
            labels.priorities[c.priority],
            c.preconditions,
            numberedSteps(c.steps),
            c.expected,
            c.testData,
            labels.statuses[c.status],
            labels.results[c.result],
            ran && c.resultSprint !== null ? labels.sprint(c.resultSprint) : '',
            ran ? (c.defectKey ?? '') : '',
            ran ? resultNoteText(c.resultNote, lang) : '',
          ]
            .map(csvField)
            .join(','),
        );
      }
    }
  }
  return `${lines.join('\r\n')}\r\n`;
}

/** `<slug>-cahier-de-recette.csv` in French, `<slug>-test-cases.csv` in English. */
export function testCsvFileName(projectName: string, lang: Language): string {
  return `${fileSlug(projectName)}-${lang === 'fr' ? 'cahier-de-recette' : 'test-cases'}.csv`;
}
