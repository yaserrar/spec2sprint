import type { ActionKind, ItemType, Priority, RequirementType, RiskCategory, RiskStrategy, TestKind, TestLevel, TestMode } from '~/lib/ai-schemas';
import type { Coverage } from '~/lib/coverage';
import type { Plan, PlanError } from '~/lib/planner/planner';
import type { WhatIf } from '~/lib/planner/what-if';
import type { ChangeKind, WordPart } from '~/lib/spec-diff';
import type { RiskDocMode, RiskLevel, RiskScore, RiskSource, RiskStatus, SnapshotKind } from '~/schemas/risks';
import type { Language, TestPriority, TestResult, TestSource, TestStatus } from '~/schemas/tests';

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
  /** Where the project stands in the flow, for the step navigation (`tests` and `risks`: test-plan spec §3.9). */
  steps: Record<'spec' | 'requirements' | 'backlog' | 'tests' | 'team' | 'plan' | 'coverage' | 'risks' | 'jira' | 'reports' | 'changes', StepState>;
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
  /** Its test cases (test-plan spec §4.2): the item sheet's "Tests" line and the backlog's "no test case" filter. */
  tests: { total: number; reviewed: number };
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
  /** Test design and execution per requirement (test-plan spec §3.3); null before the project has a test case. */
  traceability: Traceability | null;
  requirements: RequirementDto[];
  /** `riskCode`: the item was created from a mitigation action of this risk (not an orphan). */
  items: Record<string, { id: string; title: string; isTemplate: boolean; epic: string; riskCode: string | null }>;
  spec: SpecVersionDto | null;
};

/** Test design per requirement (test-plan spec §3.3): written is about design, the result counts about execution. */
export type TestDesign = 'WRITTEN' | 'PARTIAL' | 'NONE' | 'N/A';

export type TraceabilityRow = {
  requirementId: string;
  design: TestDesign;
  /** The reviewed cases that count for it. */
  caseIds: string[];
  passed: number;
  failed: number;
  blocked: number;
  notRun: number;
};

export type Traceability = {
  rows: TraceabilityRow[];
  /** Per active item: the 0-based indexes of its criteria with no reviewed case. */
  items: Record<string, { uncoveredCriteria: number[] }>;
  counts: {
    /** Requirements by design status (the "Cases written" tile: written / covered). */
    written: number;
    partial: number;
    none: number;
    covered: number;
    /** Reviewed cases of active items, and how many were run and passed (the "Run / passed" tile). */
    reviewedCases: number;
    runCases: number;
    passedCases: number;
    /** Active, non-template items with criteria and no reviewed case ("Planned, no test case"). */
    itemsWithoutCase: number;
  };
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
  /** `tests`: the item's test cases, to review when the item is impacted ("+ 4 test cases to review", test-plan spec §3.9). */
  items: Record<string, { id: string; title: string; points: number; role: string; status: string; tests: number }>;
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
    /** Test cases of the active items applying flags (test-plan spec §3.9). */
    testCasesToReview: number;
    /** Risks citing a changed or removed requirement code. */
    risksToReview: number;
    /**
     * The scope growth applying would add: this version's net points against the
     * active points now, and the cumulative share the `SCOPE_GROWTH` signal reads
     * after it (null without points to compare with).
     */
    scopeGrowth: { net: number; pointsBefore: number; share: number | null; cumulativeShare: number | null };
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
  /** Add the "Test cases" section to item descriptions (test-plan spec §7.1). */
  pushTestCases: boolean;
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
  /** Active, non-template, non-mitigation items with criteria and no reviewed test case (counted like the test plan step, test-plan spec §3.9): an info line, not a blocker (test-plan spec §7.1). */
  withoutTests: number;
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
  /** The risk page (test-plan spec §3.8): null = automatic, true / false = forced. */
  includeRisks: boolean | null;
  items: { id: string; title: string; epic: string; type: 'STORY' | 'TASK'; points: number; jiraKey: string | null; done: boolean }[];
  saved: boolean;
  generatedAt: ISODate | null;
  updatedAt: ISODate | null;
};

// ─── Test plan (test-plan spec §3.1–3.5, §4.2) ──────────────────────────────

export type TestCaseDto = {
  id: string;
  itemId: string;
  code: string;
  title: string;
  kind: TestKind;
  level: TestLevel;
  mode: TestMode;
  priority: TestPriority;
  /** 0-based index of the item's acceptance criterion; null = the whole item. */
  criterionIndex: number | null;
  criterionText: string;
  requirementCodes: string[];
  preconditions: string;
  steps: string[];
  expected: string;
  testData: string;
  status: TestStatus;
  source: TestSource;
  /** When its sheet was first opened ("read"). */
  seenAt: ISODate | null;
  needsReview: boolean;
  reviewNote: string | null;
  result: TestResult;
  resultNote: string | null;
  defectKey: string | null;
  /** The sprint (0-based) it was run in. */
  resultSprint: number | null;
  resultAt: ISODate | null;
  position: number;
  createdAt: ISODate;
  updatedAt: ISODate;
};

/** The project's Definition of Done; `isDefault` while the project never edited it. */
export type DodDto = { criteria: { id: string; text: string }[]; isDefault: boolean };

/** Recette exit criteria (test-plan spec §3.2). */
export type ExitKey = 'HIGH_RUN' | 'NO_HIGH_FAILED' | 'BLOCKED_MAX' | 'MUST_WRITTEN';
export type ExitCriterionDto = { key: ExitKey; met: boolean; count: number };

export type TestPlanItemDto = {
  id: string;
  title: string;
  type: ItemType;
  priority: Priority;
  role: string;
  isTemplate: boolean;
  /** Created from a mitigation action of this risk. */
  riskCode: string | null;
  /** The highest level of the open risks tied to it: High or Critical raises new cases' priority (test-plan spec §3.1). */
  riskLevel: RiskLevel | null;
  status: 'ACTIVE' | 'DESCOPED';
  jiraKey: string | null;
  /** Its sprint in the current plan. */
  sprintIndex: number | null;
  acceptanceCriteria: string[];
  /** The requirement codes it covers (what its non-functional cases may cite). */
  requirementCodes: string[];
  /** 0-based indexes of its criteria with no case. */
  uncoveredCriteria: number[];
  cases: TestCaseDto[];
};

export type TestPlanDto = {
  epics: { id: string; title: string; read: { seen: number; total: number }; items: TestPlanItemDto[] }[];
  /** Active items with no acceptance criterion: left out of drafting. */
  noCriteria: { id: string; title: string; priority: Priority; riskLevel: RiskLevel | null }[];
  dod: DodDto;
  /** The exit criteria of each sprint of the current plan, by sprint index. */
  exit: Record<number, ExitCriterionDto[]>;
  /** Over the cases of active items (the page's tiles). */
  counts: {
    cases: number;
    reviewed: number;
    seen: number;
    needsReview: number;
    itemsWithoutCase: number;
    criteriaWithoutCase: number;
    run: number;
    passed: number;
    failed: number;
    blocked: number;
  };
  /** The current plan's sprints, for the Results view. */
  sprints: { index: number; name: string; start: string; end: string; state: SprintState }[];
};

// ─── Risk map (test-plan spec §3.6–3.8, §4.2) ───────────────────────────────

export type RiskActionDto = {
  id: string;
  riskId: string;
  text: string;
  kind: ActionKind;
  /** yyyy-mm-dd. */
  dueDate: string | null;
  done: boolean;
  /** The backlog item made from it, with its sprint in the current plan. */
  item: { id: string; title: string; status: 'ACTIVE' | 'DESCOPED'; sprintIndex: number | null } | null;
  position: number;
};

export type RiskDto = {
  id: string;
  code: string;
  source: RiskSource;
  signalKey: string | null;
  category: RiskCategory;
  title: string;
  cause: string;
  consequence: string;
  evidence: string;
  probability: RiskScore;
  impact: RiskScore;
  /** P × I, 1 to 16: for sorting. */
  criticality: number;
  level: RiskLevel;
  userScored: boolean;
  residualProbability: RiskScore | null;
  residualImpact: RiskScore | null;
  residualLevel: RiskLevel | null;
  strategy: RiskStrategy;
  contingency: string;
  /** A team role, `project-lead` or `client`. */
  owner: string;
  ownerName: string;
  indicator: string;
  status: RiskStatus;
  clientVisible: boolean;
  relatedCodes: string[];
  /** Dangling ids (removed items) are dropped. */
  relatedItemIds: string[];
  reviewedAt: ISODate | null;
  needsReview: boolean;
  reviewNote: string | null;
  position: number;
  /** Test cases of its related and mitigation items. */
  coveringCases: number;
  actions: RiskActionDto[];
  createdAt: ISODate;
  updatedAt: ISODate;
};

/** How a computed signal stands against the register (test-plan spec §3.7). */
export type SignalState = 'NEW' | 'TRACKED' | 'GONE' | 'RETURNED' | 'DISMISSED';

export type RiskSignalDto = {
  /** Stable: `DEADLINE`, `BUS_FACTOR:backend`… */
  key: string;
  state: SignalState;
  /** What code finds now; null when the condition is gone (GONE). */
  finding: {
    category: RiskCategory;
    title: string;
    cause: string;
    consequence: string;
    evidence: string;
    probability: RiskScore;
    impact: RiskScore;
    level: RiskLevel;
    owner: string;
    strategy: RiskStrategy;
    clientVisible: boolean;
    action: { kind: ActionKind; text: string } | null;
  } | null;
  /** The register's risk with this key (TRACKED, GONE, RETURNED). */
  risk: { id: string; code: string; title: string; status: RiskStatus } | null;
  /** TRACKED: code scores it differently and the user never scored it by hand. */
  suggestion: { probability: RiskScore; impact: RiskScore } | null;
};

/** One cell of the 4 × 4 heat map; codes ordered by score, then code. */
export type HeatCell = { probability: RiskScore; impact: RiskScore; level: RiskLevel; codes: string[] };

/** A risk's move since a snapshot. */
export type RiskTrend = 'NEW' | 'UP' | 'DOWN' | 'STABLE' | 'CLOSED' | 'OCCURRED';

/** One risk as a snapshot stores it (`RiskSnapshot.risksJson`, test-plan spec §3.8): what trends are computed from. */
export type SnapshotRisk = {
  code: string;
  title: string;
  category: RiskCategory;
  probability: RiskScore;
  impact: RiskScore;
  residualProbability: RiskScore | null;
  residualImpact: RiskScore | null;
  status: RiskStatus;
  owner: string;
  ownerName: string;
  clientVisible: boolean;
  reviewedAt: ISODate | null;
  actions: { text: string; kind: ActionKind; dueDate: string | null; done: boolean }[];
};

export type RiskSnapshotDto = {
  id: string;
  kind: SnapshotKind;
  /** KICKOFF · SPRINT:3 · COPIL:2027-01-12 */
  key: string;
  sprintIndex: number | null;
  /** yyyy-mm-dd. */
  date: string;
  label: string;
  takenAt: ISODate;
  /** The frozen client document (KICKOFF, COPIL), printed again on demand. */
  document: { language: Language; mode: RiskDocMode } | null;
};

export type RiskMapDto = {
  /** Sorted by criticality, then impact, then code. */
  risks: RiskDto[];
  signals: RiskSignalDto[];
  /** Signal keys the user chose to ignore. */
  dismissed: string[];
  /** Rules that couldn't run, and why ("Plan not computed: schedule risks not checked"). */
  inputs: { key: string; message: string }[];
  /** Open and mitigating risks only. */
  heatMap: { current: HeatCell[]; residual: HeatCell[] };
  levelCounts: Record<RiskLevel, number>;
  /** Every snapshot in date order, with its figures for the evolution chart. */
  snapshots: (RiskSnapshotDto & { levelCounts: Record<RiskLevel, number>; occurred: number; moves: { new: number; closed: number; up: number; down: number } | null })[];
  /** Each risk's move against the latest snapshot, by risk code. */
  trend: Record<string, RiskTrend>;
  /** The kickoff and COPIL documents generated so far. */
  documents: RiskSnapshotDto[];
};
