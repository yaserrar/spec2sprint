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
};
