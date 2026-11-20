import type { ItemType, Priority, RequirementType } from '~/lib/ai-schemas';
import type { Coverage } from '~/lib/coverage';
import type { Plan, PlanError } from '~/lib/planner/planner';
import type { WhatIf } from '~/lib/planner/what-if';
import type { ChangeKind, WordPart } from '~/lib/spec-diff';

/** JSON dates (ISO 8601 strings). */
export type ISODate = string;

export type StepState = 'todo' | 'ready' | 'done' | 'attention';

export type ProjectDto = {
  id: string;
  name: string;
  clientName: string | null;
  context: string;
  roles: string[];
  dayRate: number | null;
  currency: string;
  createdAt: ISODate;
  updatedAt: ISODate;
  activeSpec: SpecVersionDto | null;
  latestSpec: SpecVersionDto | null;
  stats: { requirements: number; items: number; points: number; sprints: number | null; endDate: string | null };
  /** Where the project stands in the flow, for the step navigation. */
  steps: Record<'spec' | 'requirements' | 'backlog' | 'team' | 'plan' | 'coverage' | 'jira' | 'reports' | 'changes', StepState>;
};

export type SpecStatus = 'UPLOADED' | 'EXTRACTING' | 'REVIEW' | 'REVIEWED' | 'FAILED';

export type SpecVersionDto = {
  id: string;
  projectId: string;
  version: number;
  fileName: string;
  pageCount: number;
  status: SpecStatus;
  error: string | null;
  isActive: boolean;
  reviewedAt: ISODate | null;
  appliedAt: ISODate | null;
  uploadedAt: ISODate;
  requirementCount: number;
};

export type RequirementStatus = 'NEW' | 'REVIEWED' | 'OUT_OF_SCOPE';

export type RequirementDto = {
  id: string;
  specVersionId: string;
  code: string;
  type: RequirementType;
  title: string;
  text: string;
  module: string;
  sourcePages: number[];
  parentCode: string | null;
  status: RequirementStatus;
  outOfScopeReason: string | null;
  position: number;
  /** Active items covering it (active version only). */
  itemIds: string[];
};

export type SpecDetailDto = { spec: SpecVersionDto; requirements: RequirementDto[]; modules: string[] };

export type JobStatus = 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED';
export type JobDto = {
  id: string;
  kind: string;
  status: JobStatus;
  step: string | null;
  done: number;
  total: number;
  error: string | null;
  createdAt: ISODate;
  finishedAt: ISODate | null;
};

export type ItemDto = {
  id: string;
  epicId: string;
  type: ItemType;
  title: string;
  description: string;
  acceptanceCriteria: string[];
  points: number;
  pointsRationale: string | null;
  role: string;
  priority: Priority;
  isTemplate: boolean;
  status: 'ACTIVE' | 'DESCOPED';
  position: number;
  pinnedSprint: number | null;
  requirementIds: string[];
  requirementCodes: string[];
  dependsOn: string[];
  unresolvedDeps: string[];
  needsReview: boolean;
  reviewNote: string | null;
};

export type EpicDto = {
  id: string;
  title: string;
  description: string;
  module: string | null;
  position: number;
  items: ItemDto[];
  points: number;
};

export type BacklogDto = {
  epics: EpicDto[];
  totals: { items: number; points: number; byRole: Record<string, number>; descoped: number };
  roles: string[];
};

export type TeamRoleDto = { role: string; people: number; velocity: number; alsoDoes: string[] };

export type PlanSettingsDto = {
  sprintWeeks: number;
  startDate: string;
  focusFactor: number;
  deadline: string | null;
  nonWorkingDays: string[];
};

export type TeamDto = {
  roles: TeamRoleDto[];
  settings: PlanSettingsDto | null;
  projectRoles: string[];
  /** After a save: items moved by hand that were given back to the planner. */
  clearedMoves?: number;
};

export type SprintName = { name: string; goal: string };

export type PlanDto =
  | { state: 'not-ready'; reason: string }
  | { state: 'invalid'; errors: PlanError[] }
  | {
      state: 'ok';
      plan: Plan;
      names: Record<number, SprintName>;
      /** Saved names that no longer fit their sprint (the plan changed since): not shown. */
      staleNames: number;
      whatIf: (WhatIf & { uncoveredByCut: { code: string; title: string }[] }) | null;
      /** Items by id, for the plan view. */
      items: Record<string, { id: string; title: string; points: number; role: string; priority: Priority; epic: string; type: ItemType; pinned: boolean }>;
      sprintWeeks: number;
      inputHash: string;
    };

export type CoverageDto = {
  coverage: Coverage;
  requirements: RequirementDto[];
  items: Record<string, { id: string; title: string; isTemplate: boolean; epic: string }>;
  spec: SpecVersionDto | null;
};

export type ChangeRowDto = {
  kind: ChangeKind;
  before: RequirementDto | null;
  after: RequirementDto | null;
  diff: WordPart[] | null;
  /** Items covering the v1 requirement. */
  impactedItemIds: string[];
};

export type DraftedItemDto = {
  key: string;
  title: string;
  type: ItemType;
  points: number;
  role: string;
  priority: Priority;
  description: string;
  acceptanceCriteria: string[];
  covers: string[];
  epicTitle: string;
};

export type ReestimateDto = { itemId: string; title: string; before: number; after: number; rationale: string };

export type ChangeImpactDto = {
  from: SpecVersionDto;
  to: SpecVersionDto;
  rows: ChangeRowDto[];
  counts: Record<ChangeKind, number>;
  items: Record<string, { id: string; title: string; points: number; role: string; status: string }>;
  /** Filled by "Prepare the changes" (AI): new items and new estimates. */
  prepared: {
    drafts: DraftedItemDto[];
    reestimates: ReestimateDto[];
    /** Items whose every covered requirement was removed: proposed as descoped. */
    descopeItemIds: string[];
    delta: {
      pointsAdded: number;
      pointsRemoved: number;
      pointsChanged: number;
      net: number;
      endBefore: string | null;
      endAfter: string | null;
      weeks: number | null;
      personDays: number | null;
      cost: number | null;
    };
    summary: string;
  } | null;
  applied: boolean;
};

/** The local Claude Code login (subscription), checked without using the plan. */
export type ClaudeStatusDto = {
  ok: boolean;
  email: string | null;
  /** e.g. "max", "pro". */
  subscriptionType: string | null;
  /** True when Claude Code uses the claude.ai login (subscription), not an API key. */
  usingSubscription: boolean;
  claudeCodeVersion: string | null;
  models: string[];
  error: string | null;
  checkedAt: string;
};

export type SettingsDto = {
  provider: 'claude-code' | 'anthropic' | 'fake';
  /** claude-code: the login status. */
  claude: ClaudeStatusDto | null;
  ready: boolean;
  keySource: 'env' | 'settings' | null;
  maskedKey: string | null;
  model: string;
  defaultModel: string;
};

// ─── Jira (spec §3.7) ───────────────────────────────────────────────────────

export type JiraLocalType = 'EPIC' | 'ITEM' | 'SPRINT';
export type JiraActionKind = 'CREATE' | 'UPDATE' | 'UNCHANGED' | 'SKIP';

/** One line of a push or dry run. */
export type JiraResult = {
  localType: JiraLocalType;
  localId: string;
  title: string;
  action: JiraActionKind | 'MOVE';
  status: 'OK' | 'FAILED' | 'SKIPPED' | 'PLANNED';
  jiraKey: string | null;
  error: string | null;
};

export type JiraCheck = { label: string; ok: boolean; detail: string };

export type JiraPushReport = {
  at: ISODate;
  dryRun: boolean;
  checks: JiraCheck[];
  results: JiraResult[];
};

export type JiraConnectionDto = {
  siteUrl: string;
  email: string;
  accountName: string | null;
  /** False when the saved token can't be read back (the encryption key changed): enter it again. */
  tokenReadable: boolean;
  project: { key: string; name: string } | null;
  board: { id: number; name: string } | null;
  issueTypes: { epic: string | null; story: string | null; task: string | null };
  storyPointsFieldId: string | null;
  mapped: { epics: number; items: number; sprints: number };
  lastPush: JiraPushReport | null;
};

export type JiraDto = { connection: JiraConnectionDto | null };

export type JiraPreviewDto = {
  counts: Record<'epics' | 'items' | 'sprints', Record<JiraActionKind, number>>;
  /** Items to move into their sprint. */
  moves: number;
  /** In-scope requirements no active item covers: they block the push unless confirmed. */
  uncovered: { code: string; title: string }[];
  /** Why the plan's sprints can't be pushed (no team, invalid plan…), else null. */
  planIssue: string | null;
  actions: { localType: JiraLocalType; localId: string; title: string; kind: JiraActionKind; jiraKey: string | null; reason: string | null }[];
};

// ─── Sprint reports ─────────────────────────────────────────────────────────

export type SprintState = 'upcoming' | 'active' | 'ended';

export type ReportBrandingDto = { name: string; logoUrl: string | null; accentColor: string };

export type ReportsOverviewDto = {
  branding: ReportBrandingDto;
  /** "jira": done comes from Jira statuses; "manual": ticked in the report. */
  source: 'jira' | 'manual';
  jiraError: string | null;
  planIssue: string | null;
  sprints: {
    index: number;
    number: number;
    name: string;
    goal: string;
    start: string;
    end: string;
    state: SprintState;
    items: number;
    points: number;
    /** Done in Jira; null when done isn't known (not in Jira). */
    doneItems: number | null;
    /** All done in Jira, or ended: time to write the report. */
    ready: boolean;
    report: { generatedAt: ISODate | null; updatedAt: ISODate } | null;
  }[];
};

export type SprintReportDto = {
  index: number;
  number: number;
  total: number;
  name: string;
  goal: string;
  start: string;
  end: string;
  state: SprintState;
  source: 'jira' | 'manual';
  jiraError: string | null;
  branding: ReportBrandingDto;
  language: 'fr' | 'en';
  demoUrl: string;
  stagingUrl: string;
  accounts: { label: string; login: string; password: string; note: string }[];
  links: { label: string; url: string }[];
  notes: string;
  knownIssues: string;
  summary: { headline: string; summary: string; highlights: string[] } | null;
  items: { id: string; title: string; epic: string; type: 'STORY' | 'TASK'; points: number; jiraKey: string | null; done: boolean }[];
  saved: boolean;
  generatedAt: ISODate | null;
  updatedAt: ISODate | null;
};
