import type {
  ActionKind,
  DraftRisk,
  DraftTestCase,
  RiskCategory,
  RiskDraft,
  RiskStrategy,
  TestCaseDraft,
  TestLevel,
  TestMode,
} from '~/lib/ai-schemas';
import { compareCodes } from '~/lib/format';
import { CLIENT_OWNER, PROJECT_LEAD } from '~/lib/risk/risk-labels';
import type { RiskScore } from '~/schemas/risks';
import { similarity } from '~/lib/spec-diff';
import { CASE_LIMITS, isVerifiable, MAX_E2E_PER_ITEM } from '~/lib/tests/test-cases';
import { MAX_STEPS, REPEATS_SIGNAL } from './checks';
import type { RisksInput, TestCaseItem, TestCasesInput } from './types';

/**
 * The fake provider's test cases and risks (test-plan spec §6.3): pure and
 * deterministic, with no pdf.js, so tests call them directly. Same input,
 * same output; both pass `checkTestCases` and `checkRisks`.
 */

// ─── Test cases ─────────────────────────────────────────────────────────────

/** Accents and case folded, so French words match whole (`\b` only knows ASCII letters). */
const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Whole words or phrases of `terms`, in a folded text. */
const anyOf = (terms: string[]) =>
  new RegExp(`(?:^|[^a-z0-9])(?:${terms.map((t) => escape(fold(t))).join('|')})(?=$|[^a-z0-9])`);

/** Requirement codes (F-10, RG-11.2) are numbers that say nothing about limits. */
const CODE = /\b[A-Z]{1,4}-\d+(?:\.\d+)*\b/g;
const LIMIT = anyOf([
  'max',
  'maximum',
  'min',
  'minimum',
  'at most',
  'at least',
  'au plus',
  'au moins',
  'limit',
  'limite',
  'date',
  'deadline',
  'échéance',
]);
const FAILURE = anyOf([
  'invalid',
  'invalide',
  'refused',
  'rejected',
  'error',
  'errors',
  'fails',
  'failure',
  'refusé',
  'refusée',
  'erreur',
  'erreurs',
]);
const SCREEN = anyOf([
  'screen',
  'screens',
  'page',
  'pages',
  'display',
  'displays',
  'displayed',
  'écran',
  'écrans',
]);

/** "A, then B and C" → ["A", "then B", "C"]: one step per clause, at most 8. */
function clauses(criterion: string): string[] {
  const parts = criterion
    .split(/[,;]|\s(?:and|et)\s/i)
    .map((c) => c.trim().replace(/\.$/, ''))
    .filter((c) => c.length > 0);
  return (parts.length ? parts : [criterion.trim()]).slice(0, MAX_STEPS);
}

/** The fallback when a criterion's own words would read as vague ("…works as expected is observed"). */
const verifiable = (text: string, fallback: string) => (isVerifiable(text) ? text : fallback);

const lowerFirst = (s: string) => (s ? s[0]!.toLowerCase() + s.slice(1) : s);

/** Level and mode of the criterion-based cases (test-plan spec §6.3). */
function placement(item: TestCaseItem): { level: TestLevel; firstMainE2E: boolean; mode: TestMode } {
  if (item.role.toLowerCase() === 'qa') return { level: 'E2E', firstMainE2E: false, mode: 'MANUAL' };
  if (item.requirements.some((r) => r.type === 'BUSINESS_RULE'))
    return { level: 'UNIT', firstMainE2E: false, mode: 'AUTOMATED' };
  const text = [item.title, item.description, ...item.acceptanceCriteria].join(' ');
  return { level: 'API', firstMainE2E: SCREEN.test(fold(text)), mode: 'AUTOMATED' };
}

function itemCases(item: TestCaseItem, nonFunctional: { code: string; text: string }[]): DraftTestCase[] {
  const { level, firstMainE2E, mode } = placement(item);
  let e2e = 0;
  /** At most 2 E2E cases per item: past the cap, a case runs through the API instead. */
  const levelFor = (wanted: TestLevel): TestLevel => {
    if (wanted !== 'E2E') return wanted;
    if (e2e >= MAX_E2E_PER_ITEM) return 'API';
    e2e++;
    return 'E2E';
  };
  const cases: DraftTestCase[] = [];
  const extras: DraftTestCase[] = [];
  item.acceptanceCriteria.forEach((criterion, index) => {
    const n = index + 1;
    const mainLevel = levelFor(firstMainE2E && index === 0 ? 'E2E' : level);
    cases.push({
      criterion: n,
      kind: 'MAIN',
      level: mainLevel,
      mode: mainLevel === 'UNIT' ? 'AUTOMATED' : mode,
      requirementCodes: [],
      title: `AC ${n}: ${criterion}`,
      preconditions: '',
      steps: clauses(criterion),
      expected: verifiable(
        `${criterion} is observed`,
        `The outcome stated in criterion ${n} is shown on screen or returned by the API`,
      ),
      testData: '',
    });
    if (extras.length >= CASE_LIMITS.edgeOrError) return;
    const plain = fold(criterion.replace(CODE, ''));
    if (/\d/.test(plain) || LIMIT.test(plain)) {
      const extraLevel = levelFor(level);
      extras.push({
        criterion: n,
        kind: 'EDGE',
        level: extraLevel,
        mode: extraLevel === 'UNIT' ? 'AUTOMATED' : mode,
        requirementCodes: [],
        title: `AC ${n} at its limit`,
        preconditions: '',
        steps: [
          'Use the value exactly at the limit the criterion states',
          'Use the first value past the limit',
        ],
        expected: 'The value at the limit is accepted; the value past it is refused with a message',
        testData: `Limit from the criterion: ${criterion}`,
      });
    } else if (FAILURE.test(plain)) {
      const extraLevel = levelFor(level);
      extras.push({
        criterion: n,
        kind: 'ERROR',
        level: extraLevel,
        mode: extraLevel === 'UNIT' ? 'AUTOMATED' : mode,
        requirementCodes: [],
        title: `AC ${n} refuses invalid input`,
        preconditions: '',
        steps: ['Send input the criterion refuses', 'Read the answer'],
        expected: 'The input is refused with an error message and nothing is stored',
        testData: '',
      });
    }
  });
  cases.push(...extras);
  if (item.type === 'STORY') {
    const permissionLevel = levelFor(mode === 'MANUAL' ? 'E2E' : 'API');
    cases.push({
      criterion: null,
      kind: 'PERMISSION',
      level: permissionLevel,
      mode,
      requirementCodes: [],
      title: `An anonymous user cannot ${lowerFirst(item.title)}`,
      preconditions: 'No user is signed in',
      steps: ['Sign out', `Try to ${lowerFirst(item.title)}`],
      expected: 'Access is refused (sign-in page or a 401 status) and nothing is changed',
      testData: '',
    });
  }
  for (const r of nonFunctional) {
    cases.push({
      criterion: null,
      kind: 'NON_FUNCTIONAL',
      level: levelFor('API'),
      mode,
      requirementCodes: [r.code],
      title: `${r.code} is met`,
      preconditions: '',
      steps: [`Set up the conditions ${r.code} states`, 'Measure the result'],
      expected: verifiable(
        `The measured result meets ${r.code}: ${r.text}`,
        `The measured result meets the target ${r.code} states`,
      ),
      testData: '',
    });
  }
  return cases;
}

/**
 * For each item in order (test-plan spec §6.3): a `MAIN` case per criterion,
 * an `EDGE` (number, limit word, date) or else `ERROR` (error word) case per
 * criterion up to 3, a `PERMISSION` case per story, and a `NON_FUNCTIONAL`
 * case per non-functional requirement on the first item of the epic that
 * covers it. Levels: business rule → `UNIT`; screen words → `E2E` for the
 * first `MAIN` only; else `API`; role `qa` → `E2E` + `MANUAL`.
 */
export function fakeTestCases(input: TestCasesInput): TestCaseDraft {
  const checked = new Set(input.checkedCodes);
  return {
    items: input.items.map((item) => {
      const nonFunctional = item.requirements
        .filter((r) => r.type === 'NON_FUNCTIONAL' && !checked.has(r.code))
        .slice(0, CASE_LIMITS.nonFunctional);
      for (const r of nonFunctional) checked.add(r.code);
      return { ref: item.ref, cases: itemCases(item, nonFunctional) };
    }),
  };
}

// ─── Risks ──────────────────────────────────────────────────────────────────

type Text = { fr: string; en: string };

type RiskRule = {
  category: RiskCategory;
  probability: RiskScore;
  impact: RiskScore;
  /** Preferred owner; outside the team's roles, `project-lead`. */
  owner: string;
  matches: (r: RisksInput['requirements'][number]) => boolean;
  draft: {
    title: Text;
    cause: Text;
    consequence: Text;
    strategy: RiskStrategy;
    indicator: Text;
    contingency: Text;
    actions: { kind: ActionKind; text: Text }[];
  };
};

/** A requirement whose title or text has one of `terms`, whole, case- and accent-insensitive. */
const words = (...terms: string[]) => {
  const pattern = anyOf(terms);
  return (r: { title: string; text: string }) => pattern.test(fold(`${r.title} ${r.text}`));
};

const PERFORMANCE_TARGET = anyOf([
  'ms',
  'millisecond',
  'milliseconds',
  'second',
  'seconds',
  'seconde',
  'secondes',
  'concurrent',
  'simultanés',
  'simultanées',
]);

/** The keyword rules of test-plan spec §6.3, in their fixed order. */
const RULES: RiskRule[] = [
  {
    category: 'REGULATORY',
    probability: 2,
    impact: 4,
    owner: PROJECT_LEAD,
    matches: words(
      'patient',
      'patients',
      'santé',
      'health',
      'données personnelles',
      'personal data',
      'RGPD',
      'GDPR',
    ),
    draft: {
      title: {
        fr: 'Hébergement des données de santé non conforme',
        en: 'Health and personal data hosting not compliant',
      },
      cause: {
        fr: 'Parce que l’application traite des données personnelles et de santé',
        en: 'Because the app handles personal and health data',
      },
      consequence: {
        fr: 'un hébergement ou un chiffrement non conforme bloquerait la mise en production et exposerait le client à une sanction.',
        en: 'non-compliant hosting or encryption would block go-live and expose the client to a penalty.',
      },
      strategy: 'AVOID',
      indicator: {
        fr: 'Hébergeur certifié non choisi au sprint 2',
        en: 'No certified host chosen by sprint 2',
      },
      contingency: {
        fr: 'Reporter les fonctionnalités qui stockent des données de santé jusqu’à la migration vers un hébergeur certifié',
        en: 'Hold back the features that store health data until they run on a certified host',
      },
      actions: [
        {
          kind: 'DECISION',
          text: {
            fr: 'Valider l’hébergeur certifié avec le client',
            en: 'Agree on the certified host with the client',
          },
        },
        {
          kind: 'TASK',
          text: {
            fr: 'Rédiger le registre des traitements et le chiffrement au repos',
            en: 'Write the processing register and set up encryption at rest',
          },
        },
      ],
    },
  },
  {
    category: 'INTEGRATION',
    probability: 3,
    impact: 3,
    owner: 'backend',
    matches: words('payment', 'payments', 'paiement', 'paiements', 'Stripe', 'card'),
    draft: {
      title: {
        fr: 'Intégration du prestataire de paiement retardée',
        en: 'Payment provider integration delayed',
      },
      cause: {
        fr: 'Parce que le paiement dépend d’un prestataire externe et de son environnement de test',
        en: 'Because payment depends on an outside provider and its sandbox',
      },
      consequence: {
        fr: 'l’intégration peut glisser et retarder la mise en production.',
        en: 'the integration may slip and delay go-live.',
      },
      strategy: 'REDUCE',
      indicator: {
        fr: 'Pas d’accès au bac à sable du prestataire au sprint 2',
        en: 'No sandbox access from the provider by sprint 2',
      },
      contingency: {
        fr: 'Lancer avec un paiement hors ligne et ajouter le paiement en ligne dans une version suivante',
        en: 'Launch with an offline payment method and add online payment in a later release',
      },
      actions: [
        {
          kind: 'SPIKE',
          text: {
            fr: 'Prototyper un paiement de bout en bout dans le bac à sable',
            en: 'Prototype one payment end to end in the sandbox',
          },
        },
        {
          kind: 'DECISION',
          text: { fr: 'Choisir le prestataire de paiement', en: 'Choose the payment provider' },
        },
      ],
    },
  },
  {
    category: 'INTEGRATION',
    probability: 2,
    impact: 2,
    owner: 'backend',
    matches: words('SMS', 'e-mail provider', 'notification push', 'push notification', 'push notifications'),
    draft: {
      title: {
        fr: 'Envoi des messages par un prestataire externe',
        en: 'Messages sent through an outside provider',
      },
      cause: {
        fr: 'Parce que les SMS et notifications passent par des prestataires tiers',
        en: 'Because SMS and notifications go through third-party providers',
      },
      consequence: {
        fr: 'des messages non reçus laisseraient les utilisateurs sans information.',
        en: 'messages that never arrive would leave users uninformed.',
      },
      strategy: 'REDUCE',
      indicator: {
        fr: 'Taux de remise des messages sous 95 % en recette',
        en: 'Delivery rate under 95% at acceptance testing',
      },
      contingency: {
        fr: 'Basculer sur l’e-mail pour les messages non remis',
        en: 'Fall back to e-mail for undelivered messages',
      },
      actions: [
        {
          kind: 'TASK',
          text: {
            fr: 'Suivre les accusés de remise et alerter en cas d’échec',
            en: 'Track delivery receipts and alert on failures',
          },
        },
      ],
    },
  },
  {
    category: 'SECURITY',
    probability: 2,
    impact: 3,
    owner: 'backend',
    matches: words(
      'SSO',
      'OAuth',
      'login',
      'log in',
      'password',
      'passwords',
      'mot de passe',
      'authentification',
    ),
    draft: {
      title: { fr: 'Faille dans l’authentification', en: 'Weakness in authentication' },
      cause: {
        fr: 'Parce que les comptes sont protégés par identifiant et mot de passe',
        en: 'Because accounts are protected by sign-in and password',
      },
      consequence: {
        fr: 'une faille exposerait les comptes des utilisateurs.',
        en: 'a weakness would expose user accounts.',
      },
      strategy: 'REDUCE',
      indicator: {
        fr: 'Points ouverts dans la revue de sécurité avant recette',
        en: 'Open findings in the security review before acceptance testing',
      },
      contingency: {
        fr: 'Forcer la réinitialisation des mots de passe et corriger en urgence',
        en: 'Force a password reset and ship an urgent fix',
      },
      actions: [
        {
          kind: 'TASK',
          text: {
            fr: 'Revue de sécurité de l’authentification (OWASP ASVS)',
            en: 'Security review of authentication (OWASP ASVS)',
          },
        },
      ],
    },
  },
  {
    category: 'PERFORMANCE',
    probability: 2,
    impact: 3,
    owner: 'backend',
    matches: (r) =>
      r.type === 'NON_FUNCTIONAL' &&
      PERFORMANCE_TARGET.test(fold(`${r.title} ${r.text}`).replace(/(\d)ms\b/g, '$1 ms')),
    draft: {
      title: { fr: 'Objectif de performance non atteint', en: 'Performance target missed' },
      cause: {
        fr: 'Parce que la spécification fixe un temps de réponse ou une charge',
        en: 'Because the spec sets a response time or a load',
      },
      consequence: {
        fr: 'la fonctionnalité serait refusée en recette.',
        en: 'the feature would be refused at acceptance testing.',
      },
      strategy: 'REDUCE',
      indicator: {
        fr: 'Mesures au-dessus de la cible sur l’environnement de test',
        en: 'Measurements above target on the staging environment',
      },
      contingency: {
        fr: 'Ajouter du cache et réduire les données chargées',
        en: 'Add caching and load less data',
      },
      actions: [
        {
          kind: 'SPIKE',
          text: { fr: 'Test de charge sur les écrans visés', en: 'Load test of the screens concerned' },
        },
      ],
    },
  },
  {
    category: 'TECHNICAL',
    probability: 3,
    impact: 2,
    owner: 'backend',
    matches: words('import', 'migration', 'reprise de données'),
    draft: {
      title: { fr: 'Reprise des données existantes', en: 'Import of existing data' },
      cause: {
        fr: 'Parce que des données existantes doivent être importées',
        en: 'Because existing data must be imported',
      },
      consequence: {
        fr: 'des données incomplètes ou mal formées retarderaient le lancement.',
        en: 'incomplete or malformed data would delay the launch.',
      },
      strategy: 'REDUCE',
      indicator: {
        fr: 'Pas d’extrait des données réelles au sprint 2',
        en: 'No extract of the real data by sprint 2',
      },
      contingency: {
        fr: 'Lancer avec une saisie manuelle des données essentielles',
        en: 'Launch with the essential data entered by hand',
      },
      actions: [
        {
          kind: 'SPIKE',
          text: {
            fr: 'Importer un extrait réel et mesurer les rejets',
            en: 'Import a real extract and count the rejects',
          },
        },
      ],
    },
  },
  {
    category: 'SCOPE',
    probability: 3,
    impact: 2,
    owner: CLIENT_OWNER,
    matches: words('TBD', 'to be defined', 'à définir', 'à confirmer'),
    draft: {
      title: { fr: 'Exigences encore à préciser', en: 'Requirements still to be defined' },
      cause: {
        fr: 'Parce que des exigences restent à définir ou à confirmer',
        en: 'Because some requirements are still to be defined or confirmed',
      },
      consequence: {
        fr: 'le périmètre pourrait changer en cours de projet.',
        en: 'the scope could change during the project.',
      },
      strategy: 'AVOID',
      indicator: {
        fr: 'Points toujours ouverts au COPIL suivant',
        en: 'Points still open at the next steering committee',
      },
      contingency: {
        fr: 'Livrer la version la plus simple et traiter le reste en avenant',
        en: 'Deliver the simplest version and handle the rest as a change request',
      },
      actions: [
        {
          kind: 'DECISION',
          text: {
            fr: 'Trancher les points ouverts avec le client',
            en: 'Settle the open points with the client',
          },
        },
      ],
    },
  },
  {
    category: 'CLIENT',
    probability: 3,
    impact: 2,
    owner: CLIENT_OWNER,
    matches: words('provided by the client', 'fourni par le client', 'fournis par le client', 'contenu'),
    draft: {
      title: { fr: 'Contenus fournis par le client en retard', en: 'Content from the client delivered late' },
      cause: {
        fr: 'Parce que des contenus doivent être fournis par le client',
        en: 'Because some content must be provided by the client',
      },
      consequence: {
        fr: 'les écrans concernés ne pourraient pas être recettés à temps.',
        en: 'the screens concerned couldn’t be accepted on time.',
      },
      strategy: 'TRANSFER',
      indicator: {
        fr: 'Contenus non reçus deux sprints avant la recette',
        en: 'Content not received two sprints before acceptance testing',
      },
      contingency: {
        fr: 'Livrer avec des contenus provisoires validés par le client',
        en: 'Ship with placeholder content the client approves',
      },
      actions: [
        {
          kind: 'DECISION',
          text: {
            fr: 'Fixer avec le client la date de remise des contenus',
            en: 'Agree on a delivery date for the content with the client',
          },
        },
      ],
    },
  },
];

const MAX_CITED = 5;

/**
 * One risk per keyword rule that matches the reviewed requirements, in the
 * fixed order of test-plan spec §6.3, citing up to 5 matching codes sorted
 * by code. Owners outside the team's roles fall back to `project-lead`; a
 * rule that would repeat a computed signal is skipped. No match, no risk.
 */
export function fakeRisks(input: RisksInput): RiskDraft {
  const lang = input.language;
  const requirements = input.requirements.filter((r) => r.type !== 'OUT_OF_SCOPE');
  const owners = new Set([...input.project.roles, PROJECT_LEAD, CLIENT_OWNER]);
  const risks: DraftRisk[] = [];
  for (const rule of RULES) {
    const codes = requirements
      .filter(rule.matches)
      .map((r) => r.code)
      .sort(compareCodes)
      .slice(0, MAX_CITED);
    if (!codes.length) continue;
    const title = rule.draft.title[lang];
    if (
      input.signals.some((s) => s.category === rule.category && similarity(s.title, title) >= REPEATS_SIGNAL)
    )
      continue;
    risks.push({
      category: rule.category,
      title,
      cause: rule.draft.cause[lang],
      consequence: rule.draft.consequence[lang],
      probability: rule.probability,
      impact: rule.impact,
      strategy: rule.draft.strategy,
      owner: owners.has(rule.owner) ? rule.owner : PROJECT_LEAD,
      indicator: rule.draft.indicator[lang],
      contingency: rule.draft.contingency[lang],
      actions: rule.draft.actions.map((a) => ({ kind: a.kind, text: a.text[lang] })),
      relatedCodes: codes,
    });
  }
  return { risks };
}
