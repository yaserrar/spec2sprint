import type { BacklogDraft, Estimate, Extraction, SprintNames, SprintSummary } from '~/lib/ai-schemas';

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

export type AiProvider = {
  name: 'claude-code' | 'anthropic' | 'fake';
  extractRequirements(input: ExtractInput): Promise<Extraction>;
  draftBacklog(input: BacklogInput): Promise<BacklogDraft>;
  nameSprints(input: NameSprintsInput): Promise<SprintNames>;
  estimate(input: EstimateInput): Promise<Estimate>;
  sprintSummary(input: SprintSummaryInput): Promise<SprintSummary>;
};

/** An AI step failed in a way the user should read (refusal, invalid output twice, no key). */
export class AiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiError';
  }
}
