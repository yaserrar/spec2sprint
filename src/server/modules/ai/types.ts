import type {
  BacklogDraft,
  Estimate,
  Extraction,
  ItemType,
  RequirementType,
  RiskCategory,
  RiskDraft,
  SprintNames,
  SprintSummary,
  TestCaseDraft,
} from '~/lib/ai-schemas';

/**
 * The AI steps (spec §6). Three implementations: Claude Code with the local
 * subscription login (default), Claude through the Anthropic API with a key,
 * and a deterministic offline one (`AI_PROVIDER=fake`) for demos and UI work. The planner, coverage and diff never call these: code decides.
 */
export type SpecDocument = {
  fileName: string;
  /** The PDF itself. */
  data: Uint8Array;
  pageCount: number;
};

export type ProjectContext = {
  name: string;
  clientName: string | null;
  context: string;
  roles: string[];
};

export type ExtractInput = {
  spec: SpecDocument;
  project: ProjectContext;
  /** 1-based, inclusive. Null = the whole document. */
  pages: { from: number; to: number } | null;
};

export type BacklogInput = {
  project: ProjectContext;
  module: string;
  requirements: { code: string; type: string; title: string; text: string }[];
  /** Items already drafted (other modules, standard items), so work isn't drafted twice. */
  existingItems: { epic: string; title: string; role: string; covers: string[] }[];
  /** What the spec puts out of scope, for the whole project: never build it. */
  outOfScope: { code: string; title: string }[];
};

export type NameSprintsInput = {
  project: ProjectContext;
  sprints: { index: number; items: { title: string; epic: string; type: string }[] }[];
};

export type EstimateInput = {
  project: ProjectContext;
  item: { title: string; description: string; acceptanceCriteria: string[]; role: string; points: number };
  requirements: { code: string; title: string; text: string }[];
};

export type SprintSummaryInput = {
  project: ProjectContext;
  language: 'fr' | 'en';
  sprint: { number: number; total: number; name: string; goal: string };
  delivered: { title: string; epic: string; type: string; description: string }[];
  carried: string[];
  nextGoal: string | null;
  /** What the team wants the client to know (may be empty). */
  notes: string;
};

/** One item of a test-case call (test-plan spec §3.1, rule 2). */
export type TestCaseItem = {
  /** Short ref for this call only (`I1`, `I2`…), so titles that look alike can't be confused. */
  ref: string;
  type: ItemType;
  title: string;
  description: string;
  role: string;
  /** Never empty: items without criteria aren't sent (test-plan spec §3.1, rule 3). */
  acceptanceCriteria: string[];
  /** The requirements the item covers. */
  requirements: { code: string; type: RequirementType; text: string }[];
};

/** One epic's items, chunked by 12: one call (test-plan spec §3.1). */
export type TestCasesInput = {
  project: ProjectContext;
  epic: string;
  items: TestCaseItem[];
  /**
   * Non-functional requirement codes another item of this epic already checks
   * (an earlier chunk, or existing cases): no new `NON_FUNCTIONAL` case for them.
   */
  checkedCodes: string[];
};

/**
 * The risk call (test-plan spec §3.7 b). Named `RisksInput`, not `RiskInput`:
 * `~/schemas/risks` already exports a `RiskInput` (the register form).
 */
export type RisksInput = {
  project: ProjectContext;
  /** Language of the risk text, picked in the generate dialog. */
  language: 'fr' | 'en';
  /** Reviewed requirements, out-of-scope ones left out. */
  requirements: { code: string; type: RequirementType; module: string; title: string; text: string }[];
  epics: { title: string; items: { title: string; points: number }[] }[];
  /** Null when no plan is computed. Dates are `yyyy-mm-dd`. */
  plan: { endDate: string; deadline: string | null; sprints: number } | null;
  /** The team as set, people per role (empty when the team isn't set). */
  team: { role: string; people: number }[];
  /** What code already found (test-plan spec §3.7 a), so Claude doesn't repeat it. */
  signals: { key: string; category: RiskCategory; title: string }[];
};

export type AiProvider = {
  name: 'claude-code' | 'anthropic' | 'fake';
  extractRequirements(input: ExtractInput): Promise<Extraction>;
  draftBacklog(input: BacklogInput): Promise<BacklogDraft>;
  nameSprints(input: NameSprintsInput): Promise<SprintNames>;
  estimate(input: EstimateInput): Promise<Estimate>;
  sprintSummary(input: SprintSummaryInput): Promise<SprintSummary>;
  draftTestCases(input: TestCasesInput): Promise<TestCaseDraft>;
  draftRisks(input: RisksInput): Promise<RiskDraft>;
};

/** An AI step failed in a way the user should read (refusal, invalid output twice, no key). */
export class AiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiError';
  }
}
