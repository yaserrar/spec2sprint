import { TEST_LEVELS, TEST_MODES, type TestLevel, type TestMode } from '~/lib/ai-schemas';
import { countOf } from '~/lib/format';
import type { Language, TestStatus } from '~/schemas/tests';
import { EXIT_KEYS } from './exit-criteria';
import { TEST_LABELS, type Severity } from './test-csv';

/**
 * The short test strategy (test-plan spec §3.4), as Markdown in French or
 * English: scope, levels and modes, who runs what, the recette exit
 * criteria, the defect severities and the Definition of Done.
 */
export type StrategyInput = {
  projectName: string;
  items: { id: string; status: 'ACTIVE' | 'DESCOPED' }[];
  cases: { itemId: string; level: TestLevel; mode: TestMode; status: TestStatus }[];
  /** The Definition of Done in force, as text. */
  dod: string[];
};

const SEVERITIES: readonly Severity[] = ['BLOCKING', 'MAJOR', 'MINOR'];

type StrategyText = {
  title: (project: string) => string;
  scope: string;
  scopeItems: (withCases: number, active: number) => string;
  scopeCases: (cases: number, reviewed: number) => string;
  levels: string;
  level: string;
  total: string;
  who: string;
  automated: (n: number) => string;
  manual: (n: number) => string;
  exit: string;
  exitIntro: string;
  severity: string;
  severityText: Record<Severity, string>;
  dod: string;
};

const TEXT: Record<Language, StrategyText> = {
  fr: {
    title: (project) => `Stratégie de test : ${project}`,
    scope: 'Périmètre',
    scopeItems: (withCases, active) =>
      `${withCases} ${withCases === 1 ? 'ticket' : 'tickets'} sur ${active} ${active === 1 ? 'ticket actif' : 'tickets actifs'} ${withCases === 1 ? 'a' : 'ont'} des cas de test.`,
    scopeCases: (cases, reviewed) => `${cases} cas de test, dont ${countOf(reviewed, 'relu', 'relus')}.`,
    levels: 'Niveaux et modes',
    level: 'Niveau',
    total: 'Total',
    who: 'Qui exécute quoi',
    automated: (n) =>
      `${countOf(n, 'cas automatisé', 'cas automatisés')} : l'équipe, dans l'intégration continue (CI), à chaque fusion.`,
    manual: (n) =>
      `${countOf(n, 'cas manuel', 'cas manuels')} : QA et le client, pendant la recette, à partir du cahier de recette.`,
    exit: 'Critères de sortie de recette',
    exitIntro: 'Vérifiés à la fin de chaque sprint, sur les cas relus des tickets du sprint :',
    severity: 'Sévérité des anomalies',
    severityText: {
      BLOCKING: 'un parcours principal ou la recette est bloqué, sans contournement.',
      MAJOR: 'une fonction principale est dégradée, un contournement existe.',
      MINOR: 'cosmétique ou secondaire.',
    },
    dod: 'Definition of Done',
  },
  en: {
    title: (project) => `Test strategy: ${project}`,
    scope: 'Scope',
    scopeItems: (withCases, active) =>
      `${withCases} of ${countOf(active, 'active item', 'active items')} ${withCases === 1 ? 'has' : 'have'} test cases.`,
    scopeCases: (cases, reviewed) => `${countOf(cases, 'test case', 'test cases')}, ${reviewed} reviewed.`,
    levels: 'Levels and modes',
    level: 'Level',
    total: 'Total',
    who: 'Who runs what',
    automated: (n) =>
      `${countOf(n, 'automated case', 'automated cases')}: the team, in continuous integration (CI), on every merge.`,
    manual: (n) =>
      `${countOf(n, 'manual case', 'manual cases')}: QA and the client, during acceptance testing, from the test case sheet.`,
    exit: 'Acceptance exit criteria',
    exitIntro: "Checked at the end of each sprint, over the reviewed cases of the sprint's items:",
    severity: 'Defect severity',
    severityText: {
      BLOCKING: 'a main journey or acceptance testing is blocked, with no workaround.',
      MAJOR: 'a main feature is degraded, a workaround exists.',
      MINOR: 'cosmetic or secondary.',
    },
    dod: 'Definition of Done',
  },
};

/** Markdown cell text: pipes and line breaks would break the table. */
const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');

export function testStrategy(input: StrategyInput, lang: Language): string {
  const text = TEXT[lang];
  const labels = TEST_LABELS[lang];
  const active = new Set(input.items.filter((item) => item.status === 'ACTIVE').map((item) => item.id));
  const cases = input.cases.filter((c) => active.has(c.itemId));
  const withCases = new Set(cases.map((c) => c.itemId)).size;
  const count = (level: TestLevel | null, mode: TestMode | null) =>
    cases.filter((c) => (level === null || c.level === level) && (mode === null || c.mode === mode)).length;

  const table = [
    `| ${text.level} | ${TEST_MODES.map((mode) => labels.modes[mode]).join(' | ')} | ${text.total} |`,
    `|---|${TEST_MODES.map(() => '---:').join('|')}|---:|`,
    ...TEST_LEVELS.map(
      (level) =>
        `| ${labels.levels[level]} | ${TEST_MODES.map((mode) => count(level, mode)).join(' | ')} | ${count(level, null)} |`,
    ),
    `| ${text.total} | ${TEST_MODES.map((mode) => count(null, mode)).join(' | ')} | ${cases.length} |`,
  ];

  return [
    `# ${cell(text.title(input.projectName))}`,
    '',
    `## ${text.scope}`,
    '',
    `- ${text.scopeItems(withCases, active.size)}`,
    `- ${text.scopeCases(cases.length, cases.filter((c) => c.status === 'REVIEWED').length)}`,
    '',
    `## ${text.levels}`,
    '',
    ...table,
    '',
    `## ${text.who}`,
    '',
    `- ${text.automated(count(null, 'AUTOMATED'))}`,
    `- ${text.manual(count(null, 'MANUAL'))}`,
    '',
    `## ${text.exit}`,
    '',
    text.exitIntro,
    '',
    ...EXIT_KEYS.map((key) => `- ${labels.exit[key]}`),
    '',
    `## ${text.severity}`,
    '',
    ...SEVERITIES.map(
      (severity) =>
        `- **${labels.severities[severity]}**${lang === 'fr' ? ' : ' : ': '}${text.severityText[severity]}`,
    ),
    '',
    `## ${text.dod}`,
    '',
    ...input.dod.map((entry, i) => `${i + 1}. ${cell(entry)}`),
    '',
  ].join('\n');
}
