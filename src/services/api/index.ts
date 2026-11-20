import type { ItemInput, ItemPatch } from '~/schemas/backlog';
import type { JiraCredentialsInput, JiraPushInput, JiraTargetInput } from '~/schemas/jira';
import type { ReportInput } from '~/schemas/report';
import type { TeamInput } from '~/schemas/plan';
import type { ProjectInput, SettingsInput } from '~/schemas/project';
import type { RequirementInput, RequirementPatch, SplitRequirementInput } from '~/schemas/spec';
import type {
  BacklogDto,
  ChangeImpactDto,
  CoverageDto,
  JiraDto,
  JiraPreviewDto,
  JobDto,
  ReportsOverviewDto,
  SprintReportDto,
  PlanDto,
  ProjectDto,
  SettingsDto,
  SpecDetailDto,
  SpecVersionDto,
  SprintName,
  TeamDto,
} from '~/types';
import { api } from './client';

export type JobKind = 'EXTRACT' | 'BACKLOG' | 'NAME_SPRINTS' | 'CHANGE_IMPACT' | 'JIRA_PUSH' | 'REPORT_SUMMARY';

/** Every call to the app's API. Components use the hooks in ~/hooks, never this directly. */
export const apiClient = {
  settings: {
    get: () => api.get<SettingsDto>('/settings'),
    update: (body: SettingsInput) => api.put<SettingsDto>('/settings', body),
    recheckClaude: () => api.post<SettingsDto>('/settings/claude'),
  },
  projects: {
    list: () => api.get<ProjectDto[]>('/projects'),
    get: (id: string) => api.get<ProjectDto>(`/projects/${id}`),
    create: (body: ProjectInput) => api.post<ProjectDto>('/projects', body),
    update: (id: string, body: ProjectInput) => api.put<ProjectDto>(`/projects/${id}`, body),
    remove: (id: string) => api.delete<{ ok: true }>(`/projects/${id}`),
    job: (id: string, kind: JobKind) => api.get<{ job: JobDto | null }>(`/projects/${id}/jobs`, { kind }),
  },
  specs: {
    list: (projectId: string) => api.get<SpecVersionDto[]>(`/projects/${projectId}/specs`),
    upload: (projectId: string, file: File) => {
      const form = new FormData();
      form.set('file', file);
      return api.upload<SpecDetailDto>(`/projects/${projectId}/specs`, form);
    },
    get: (specId: string) => api.get<SpecDetailDto>(`/specs/${specId}`),
    remove: (specId: string) => api.delete<{ ok: true }>(`/specs/${specId}`),
    extract: (specId: string) => api.post<JobDto>(`/specs/${specId}/extract`),
    review: (specId: string) => api.post<SpecDetailDto>(`/specs/${specId}/review`),
    fileUrl: (specId: string) => `/api/specs/${specId}/file`,
    addRequirement: (specId: string, body: RequirementInput) => api.post<SpecDetailDto>(`/specs/${specId}/requirements`, body),
    changes: (specId: string) => api.get<ChangeImpactDto>(`/specs/${specId}/changes`),
    prepareChanges: (specId: string) => api.post<JobDto>(`/specs/${specId}/changes/prepare`),
    applyChanges: (specId: string) => api.post<ChangeImpactDto>(`/specs/${specId}/changes/apply`),
  },
  requirements: {
    update: (id: string, body: RequirementPatch) => api.patch<SpecDetailDto>(`/requirements/${id}`, body),
    remove: (id: string) => api.delete<SpecDetailDto>(`/requirements/${id}`),
    merge: (ids: string[]) => api.post<SpecDetailDto>('/requirements/merge', { ids }),
    split: (id: string, body: SplitRequirementInput) => api.post<SpecDetailDto>(`/requirements/${id}/split`, body),
  },
  backlog: {
    get: (projectId: string) => api.get<BacklogDto>(`/projects/${projectId}/backlog`),
    generate: (projectId: string) => api.post<JobDto>(`/projects/${projectId}/backlog/generate`),
    createEpic: (projectId: string, body: { title: string; description: string }) => api.post<BacklogDto>(`/projects/${projectId}/epics`, body),
    updateEpic: (epicId: string, body: { title?: string; description?: string; position?: number }) => api.patch<BacklogDto>(`/epics/${epicId}`, body),
    removeEpic: (epicId: string) => api.delete<BacklogDto>(`/epics/${epicId}`),
    createItem: (body: ItemInput) => api.post<BacklogDto>('/items', body),
    updateItem: (itemId: string, body: ItemPatch) => api.patch<BacklogDto>(`/items/${itemId}`, body),
    removeItem: (itemId: string) => api.delete<BacklogDto>(`/items/${itemId}`),
    moveItem: (itemId: string, body: { epicId: string; position: number }) => api.post<BacklogDto>(`/items/${itemId}/move`, body),
    splitItem: (itemId: string, parts: { title: string; points: number }[]) => api.post<BacklogDto>(`/items/${itemId}/split`, { parts }),
    mergeItems: (ids: string[]) => api.post<BacklogDto>('/items/merge', { ids }),
    estimate: (itemId: string) => api.post<{ points: number; rationale: string }>(`/items/${itemId}/estimate`),
  },
  plan: {
    team: (projectId: string) => api.get<TeamDto>(`/projects/${projectId}/team`),
    saveTeam: (projectId: string, body: TeamInput) => api.put<TeamDto>(`/projects/${projectId}/team`, body),
    get: (projectId: string) => api.get<PlanDto>(`/projects/${projectId}/plan`),
    nameSprints: (projectId: string) => api.post<JobDto>(`/projects/${projectId}/plan/name-sprints`),
    renameSprint: (projectId: string, index: number, body: SprintName) => api.put<PlanDto>(`/projects/${projectId}/plan/sprints/${index}`, body),
    pin: (itemId: string, sprint: number | null) => api.post<PlanDto>(`/items/${itemId}/pin`, { sprint }),
    unpinAll: (projectId: string) => api.post<PlanDto>(`/projects/${projectId}/plan/unpin`),
  },
  reports: {
    overview: (projectId: string) => api.get<ReportsOverviewDto>(`/projects/${projectId}/reports`),
    get: (projectId: string, index: number) => api.get<SprintReportDto>(`/projects/${projectId}/reports/${index}`),
    save: (projectId: string, index: number, body: ReportInput) => api.put<SprintReportDto>(`/projects/${projectId}/reports/${index}`, body),
    summarize: (projectId: string, index: number) => api.post<JobDto>(`/projects/${projectId}/reports/${index}/summary`),
    preview: (projectId: string, index: number) => api.get<string>(`/projects/${projectId}/reports/${index}/preview`),
    generatePdf: (projectId: string, index: number) => api.file('POST', `/projects/${projectId}/reports/${index}/pdf`),
    lastPdf: (projectId: string, index: number) => api.file('GET', `/projects/${projectId}/reports/${index}/pdf`),
  },
  branding: {
    uploadLogo: (projectId: string, file: File) => {
      const form = new FormData();
      form.set('file', file);
      return api.upload<{ ok: true }>(`/projects/${projectId}/branding/logo`, form);
    },
    removeLogo: (projectId: string) => api.delete<{ ok: true }>(`/projects/${projectId}/branding/logo`),
    setAccent: (projectId: string, accentColor: string | null) => api.put<{ ok: true }>(`/projects/${projectId}/branding`, { accentColor }),
  },
  jira: {
    get: (projectId: string) => api.get<JiraDto>(`/projects/${projectId}/jira`),
    connect: (projectId: string, body: JiraCredentialsInput) => api.put<JiraDto>(`/projects/${projectId}/jira`, body),
    disconnect: (projectId: string) => api.delete<JiraDto>(`/projects/${projectId}/jira`),
    projects: (projectId: string) => api.get<{ projects: { key: string; name: string; style: string | null }[] }>(`/projects/${projectId}/jira/projects`),
    boards: (projectId: string, projectKey: string) => api.get<{ boards: { id: number; name: string; type: string; sprints: boolean }[] }>(`/projects/${projectId}/jira/boards`, { projectKey }),
    setTarget: (projectId: string, body: JiraTargetInput) => api.put<JiraDto>(`/projects/${projectId}/jira/target`, body),
    preview: (projectId: string) => api.get<JiraPreviewDto>(`/projects/${projectId}/jira/preview`),
    push: (projectId: string, body: JiraPushInput) => api.post<JobDto>(`/projects/${projectId}/jira/push`, body),
  },
  coverage: {
    get: (projectId: string) => api.get<CoverageDto>(`/projects/${projectId}/coverage`),
    csvUrl: (projectId: string) => `/api/projects/${projectId}/coverage/csv`,
  },
};
