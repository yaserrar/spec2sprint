import {
  ACTION_KIND_LABEL,
  RISK_CATEGORY_LABEL,
  RISK_STRATEGY_LABEL,
  type ActionKind,
  type RiskCategory,
  type RiskStrategy,
} from '~/lib/ai-schemas';
import {
  RISK_LEVEL_LABEL,
  RISK_SOURCE_LABEL,
  RISK_STATUS_LABEL,
  type RiskLevel,
  type RiskSource,
  type RiskStatus,
  type SnapshotKind,
} from '~/schemas/risks';
import type { Language } from '~/schemas/tests';
import type { RiskTrend } from '~/types';

/**
 * Client-facing words of the risk map (test-plan spec §9): the client
 * document, the risk page of the sprint report and the risk CSV. No raw
 * enum or role id ever reaches them. The app UI stays English, and the
 * English values below are the app's own labels.
 */

/** The owner that is not a team role: the agency's project lead, or the client. */
export const PROJECT_LEAD = 'project-lead';
export const CLIENT_OWNER = 'client';

export const RISK_LABELS = {
  fr: {
    riskMap: 'Cartographie des risques',
    register: 'Registre des risques',
    scales: 'Échelles de cotation',
    probability: 'Probabilité',
    impact: 'Impact',
    criticality: 'Criticité',
    level: 'Niveau',
    current: 'Criticité actuelle',
    residual: 'Criticité visée après actions',
    occurred: 'Risques avérés',
    owner: 'Porteur',
    action: 'Action',
    actions: 'Actions',
    indicator: "Signal d'alerte",
    contingency: 'Plan de repli',
    evidence: 'Constat',
    lastReview: 'Dernière revue',
    top: 'Principaux risques',
    actionsSince: 'Actions réalisées / en retard depuis le dernier COPIL',
    needFromYou: 'Actions attendues côté client',
    kickoff: 'Réunion de lancement',
    copil: 'Comité de pilotage',
    evolution: 'Évolution des risques',
    category: 'Catégorie',
    strategy: 'Stratégie',
    status: 'Statut',
    source: 'Source',
    code: 'Code',
    title: 'Titre',
    cause: 'Cause',
    consequence: 'Conséquence',
    residualProbability: 'Probabilité résiduelle',
    residualImpact: 'Impact résiduel',
    residualLevel: 'Niveau résiduel',
    clientVisible: 'Visible par le client',
    relatedCodes: 'Exigences liées',
    relatedItems: 'Tickets liés',
    trend: 'Tendance',
    due: 'échéance',
    done: 'réalisée',
    yes: 'Oui',
    no: 'Non',
  },
  en: {
    riskMap: 'Risk map',
    register: 'Risk register',
    scales: 'Rating scales',
    probability: 'Probability',
    impact: 'Impact',
    criticality: 'Criticality',
    level: 'Level',
    current: 'Current criticality',
    residual: 'Target after actions',
    occurred: 'Risks that occurred',
    owner: 'Owner',
    action: 'Action',
    actions: 'Actions',
    indicator: 'Early warning',
    contingency: 'Fallback plan',
    evidence: 'Evidence',
    lastReview: 'Last reviewed',
    top: 'Main risks',
    actionsSince: 'Actions done / late since the last steering committee',
    needFromYou: 'Actions expected from the client',
    kickoff: 'Kickoff meeting',
    copil: 'Steering committee',
    evolution: 'Risk trend',
    category: 'Category',
    strategy: 'Strategy',
    status: 'Status',
    source: 'Source',
    code: 'Code',
    title: 'Title',
    cause: 'Cause',
    consequence: 'Consequence',
    residualProbability: 'Residual probability',
    residualImpact: 'Residual impact',
    residualLevel: 'Residual level',
    clientVisible: 'Client-visible',
    relatedCodes: 'Related requirements',
    relatedItems: 'Related items',
    trend: 'Trend',
    due: 'due',
    done: 'done',
    yes: 'Yes',
    no: 'No',
  },
} as const satisfies Record<Language, Record<string, string>>;

export type RiskLabels = (typeof RISK_LABELS)[Language];

export const LEVEL_LABELS: Record<Language, Record<RiskLevel, string>> = {
  fr: { LOW: 'Faible', MODERATE: 'Modéré', HIGH: 'Élevé', CRITICAL: 'Critique' },
  en: RISK_LEVEL_LABEL,
};

export const STRATEGY_LABELS: Record<Language, Record<RiskStrategy, string>> = {
  fr: { AVOID: 'Éviter', REDUCE: 'Réduire', TRANSFER: 'Transférer', ACCEPT: 'Accepter' },
  en: RISK_STRATEGY_LABEL,
};

/** Drafts never reach a client document; the label is for the team's CSV with drafts. */
export const STATUS_LABELS: Record<Language, Record<RiskStatus, string>> = {
  fr: {
    DRAFT: 'Brouillon',
    OPEN: 'Ouvert',
    MITIGATING: 'En cours de traitement',
    OCCURRED: 'Avéré',
    CLOSED: 'Clos',
  },
  en: RISK_STATUS_LABEL,
};

export const SOURCE_LABELS: Record<Language, Record<RiskSource, string>> = {
  fr: { COMPUTED: 'Calculé', AI: 'Claude', MANUAL: 'Manuel' },
  en: RISK_SOURCE_LABEL,
};

export const ACTION_KIND_LABELS: Record<Language, Record<ActionKind, string>> = {
  fr: {
    SPIKE: 'Étude technique (spike)',
    BUFFER: 'Marge planning',
    TASK: 'Tâche',
    DECISION: 'Décision à prendre',
    CONTRACT: 'Avenant au contrat',
  },
  en: ACTION_KIND_LABEL,
};

export const TREND_LABELS: Record<Language, Record<RiskTrend, string>> = {
  fr: {
    NEW: 'Nouveau',
    UP: 'En hausse',
    DOWN: 'En baisse',
    STABLE: 'Stable',
    CLOSED: 'Clos',
    OCCURRED: 'Avéré',
  },
  en: { NEW: 'New', UP: 'Up', DOWN: 'Down', STABLE: 'Stable', CLOSED: 'Closed', OCCURRED: 'Occurred' },
};

export const CATEGORY_LABELS: Record<Language, Record<RiskCategory, string>> = {
  fr: {
    SCOPE: 'Périmètre',
    SCHEDULE: 'Planning',
    TEAM: 'Équipe',
    TECHNICAL: 'Technique',
    INTEGRATION: 'Intégrations',
    SECURITY: 'Sécurité',
    REGULATORY: 'Réglementaire et données',
    PERFORMANCE: 'Performance',
    CLIENT: 'Dépendances client',
    QUALITY: 'Qualité',
    OPERATIONS: 'Hébergement et exploitation',
  },
  en: RISK_CATEGORY_LABEL,
};

/** Known role ids; any other role is shown as typed. */
export const ROLE_LABELS: Record<Language, Record<string, string>> = {
  fr: {
    [PROJECT_LEAD]: 'Chef de projet',
    [CLIENT_OWNER]: 'Client',
    backend: 'Développeur back-end',
    frontend: 'Développeur front-end',
    mobile: 'Développeur mobile',
    qa: 'Testeur QA',
    devops: 'Ingénieur DevOps',
    design: 'Designer UX/UI',
  },
  en: {
    [PROJECT_LEAD]: 'Project lead',
    [CLIENT_OWNER]: 'Client',
    backend: 'Backend developer',
    frontend: 'Frontend developer',
    mobile: 'Mobile developer',
    qa: 'QA engineer',
    devops: 'DevOps engineer',
    design: 'UX/UI designer',
  },
};

export const roleLabel = (role: string, language: Language) =>
  Object.hasOwn(ROLE_LABELS[language], role) ? ROLE_LABELS[language][role]! : role;

/** The porteur: "Développeur back-end (Karim B.)", or "Chef de projet" with no name. */
export function formatOwner(owner: string, ownerName: string, language: Language): string {
  const name = ownerName.trim();
  return name ? `${roleLabel(owner, language)} (${name})` : roleLabel(owner, language);
}

const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A yyyy-mm-dd calendar day (or the day of an ISO timestamp): "12/01/2027" / "12 Jan 2027". */
export function formatRiskDate(iso: string, language: Language): string {
  const [y, m, d] = iso.slice(0, 10).split('-');
  if (!y || !m || !d) return iso;
  return language === 'fr' ? `${d}/${m}/${y}` : `${Number(d)} ${MONTHS_EN[Number(m) - 1] ?? m} ${y}`;
}

/** A COPIL snapshot's label: "COPIL du 12/01/2027" / "Steering committee, 12 Jan 2027". */
export const copilLabel = (date: string, language: Language) =>
  language === 'fr'
    ? `COPIL du ${formatRiskDate(date, 'fr')}`
    : `Steering committee, ${formatRiskDate(date, 'en')}`;

/**
 * A snapshot's name in the language it's shown in (a document's, or English in
 * the app), from its kind, key (`SPRINT:3`) and date: never the label stored
 * with it, which is in the language of whatever wrote it.
 */
export function snapshotLabel(snapshot: { kind: SnapshotKind; key: string; date: string }, language: Language): string {
  if (snapshot.kind === 'KICKOFF') return RISK_LABELS[language].kickoff;
  if (snapshot.kind === 'COPIL') return copilLabel(snapshot.date, language);
  return `Sprint ${Number(snapshot.key.split(':')[1]) + 1}`;
}

/** "42 %" / "42%". */
export const formatPercent = (ratio: number, language: Language) =>
  language === 'fr' ? `${Math.round(ratio * 100)} %` : `${Math.round(ratio * 100)}%`;
