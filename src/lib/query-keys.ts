import type { RiskDocMode } from '~/schemas/risks';
import type { Language } from '~/schemas/tests';
import type { JobKind } from '~/services/api';

/** Every React Query key. Anything under a project starts with ['projects', id], so one invalidation refreshes it all. */
export const qk = {
  settings: ['settings'] as const,
  projects: ['projects'] as const,
  project: (id: string) => ['projects', id] as const,
  specs: (projectId: string) => ['projects', projectId, 'specs'] as const,
  spec: (specId: string) => ['specs', specId] as const,
  changes: (specId: string) => ['specs', specId, 'changes'] as const,
  job: (projectId: string, kind: JobKind) => ['projects', projectId, 'job', kind] as const,
  backlog: (projectId: string) => ['projects', projectId, 'backlog'] as const,
  team: (projectId: string) => ['projects', projectId, 'team'] as const,
  plan: (projectId: string) => ['projects', projectId, 'plan'] as const,
  coverage: (projectId: string) => ['projects', projectId, 'coverage'] as const,
  tests: (projectId: string) => ['projects', projectId, 'tests'] as const,
  /** The risk map, per language of the computed signals' text. */
  risks: (projectId: string, lang: Language) => ['projects', projectId, 'risks', lang] as const,
  riskPreview: (projectId: string, lang: Language, mode: RiskDocMode, date: string | null) => ['projects', projectId, 'risks', 'preview', lang, mode, date] as const,
  jira: (projectId: string) => ['projects', projectId, 'jira'] as const,
  reports: (projectId: string) => ['projects', projectId, 'reports'] as const,
  report: (projectId: string, index: number) => ['projects', projectId, 'reports', index] as const,
  reportPreview: (projectId: string, index: number) => ['projects', projectId, 'reports', index, 'preview'] as const,
  jiraPreview: (projectId: string) => ['projects', projectId, 'jira', 'preview'] as const,
  jiraProjects: (projectId: string) => ['projects', projectId, 'jira', 'projects'] as const,
  jiraBoards: (projectId: string, key: string) => ['projects', projectId, 'jira', 'boards', key] as const,
};
