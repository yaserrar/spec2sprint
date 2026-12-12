'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { qk } from '~/lib/query-keys';
import { apiClient, type JobKind } from '~/services/api';
import type { GenerateBacklogInput, ItemInput, ItemPatch } from '~/schemas/backlog';
import type { JiraCredentialsInput, JiraOptionsInput, JiraPushInput, JiraTargetInput } from '~/schemas/jira';
import type { ReportInput } from '~/schemas/report';
import type { TeamInput } from '~/schemas/plan';
import type { ProjectInput, SettingsInput } from '~/schemas/project';
import type {
  ActionToBacklogInput,
  AddSignalsInput,
  DismissSignalInput,
  GenerateRisksInput,
  RiskActionInput,
  RiskActionPatch,
  RiskDocMode,
  RiskInput,
  RiskPatch,
  RiskPdfInput,
} from '~/schemas/risks';
import type { RequirementInput, RequirementPatch, SplitRequirementInput } from '~/schemas/spec';
import type { CreateTestCaseInput, DodInput, GenerateTestCasesInput, Language, RecordResultsInput, TestCasePatch } from '~/schemas/tests';
import type { BacklogDto, JobDto, PlanDto, SpecDetailDto, SprintName, TestCaseDto, TestPlanDto } from '~/types';

/** Everything under a project (and every spec) is refetched after a change. */
export function refreshProject(qc: QueryClient, projectId: string) {
  void qc.invalidateQueries({ queryKey: qk.project(projectId) });
  void qc.invalidateQueries({ queryKey: ['specs'] });
  void qc.invalidateQueries({ queryKey: qk.projects, exact: true });
}

// ─── Settings & projects ──────────────────────────────────────────────────

export const useSettings = () => useQuery({ queryKey: qk.settings, queryFn: apiClient.settings.get });

export const useUpdateSettings = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: SettingsInput) => apiClient.settings.update(body),
    meta: { silent: true },
    onSuccess: (data) => qc.setQueryData(qk.settings, data),
  });
};

export const useRecheckClaude = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: () => apiClient.settings.recheckClaude(), onSuccess: (data) => qc.setQueryData(qk.settings, data) });
};

export const useProjects = () => useQuery({ queryKey: qk.projects, queryFn: apiClient.projects.list });
export const useProject = (id: string) => useQuery({ queryKey: qk.project(id), queryFn: () => apiClient.projects.get(id) });

export const useCreateProject = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ProjectInput) => apiClient.projects.create(body),
    meta: { silent: true },
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.projects }),
  });
};

export const useUpdateProject = (id: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ProjectInput) => apiClient.projects.update(id, body),
    meta: { silent: true },
    onSuccess: () => refreshProject(qc, id),
  });
};

export const useDeleteProject = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.projects.remove(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.projects }),
  });
};

// ─── AI jobs ─────────────────────────────────────────────────────────────

/**
 * The latest job of a kind. Polls every second while it runs; when it ends,
 * the project's data is refetched (the job changed it).
 */
export function useJob(projectId: string, kind: JobKind, enabled = true) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: qk.job(projectId, kind),
    queryFn: () => apiClient.projects.job(projectId, kind),
    enabled,
    refetchInterval: (q) => (isRunning(q.state.data?.job) ? 1000 : false),
  });
  const job = query.data?.job ?? null;
  const previous = React.useRef<JobDto | null>(null);
  React.useEffect(() => {
    if (previous.current && isRunning(previous.current) && job && !isRunning(job)) refreshProject(qc, projectId);
    previous.current = job;
  }, [job, qc, projectId]);
  return job;
}

export const isRunning = (job: JobDto | null | undefined) => job?.status === 'RUNNING' || job?.status === 'QUEUED';

/** Starts a job, then lets useJob follow it. */
function useStartJob<V = void>(projectId: string, kind: JobKind, start: (variables: V) => Promise<JobDto>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: start,
    meta: { silent: true },
    onSuccess: (job) => {
      qc.setQueryData(qk.job(projectId, kind), { job });
      refreshProject(qc, projectId);
    },
  });
}

// ─── Specs & requirements ────────────────────────────────────────────────

export const useSpecs = (projectId: string) => useQuery({ queryKey: qk.specs(projectId), queryFn: () => apiClient.specs.list(projectId) });

export const useSpec = (specId: string | null | undefined, poll = false) =>
  useQuery({
    queryKey: qk.spec(specId ?? ''),
    queryFn: () => apiClient.specs.get(specId!),
    enabled: Boolean(specId),
    refetchInterval: (q) => (poll || q.state.data?.spec.status === 'EXTRACTING' ? 1500 : false),
  });

export const useUploadSpec = (projectId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => apiClient.specs.upload(projectId, file),
    meta: { silent: true },
    onSuccess: (data) => {
      qc.setQueryData(qk.spec(data.spec.id), data);
      refreshProject(qc, projectId);
    },
  });
};

export const useExtract = (projectId: string, specId: string) => useStartJob(projectId, 'EXTRACT', () => apiClient.specs.extract(specId));

/** Requirement edits return the whole spec detail: written to the cache at once. */
function useSpecMutation<V>(projectId: string, specId: string, fn: (v: V) => Promise<SpecDetailDto>, silent = false) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    meta: { silent },
    onSuccess: (data) => {
      qc.setQueryData(qk.spec(specId), data);
      refreshProject(qc, projectId);
    },
  });
}

export const useReviewSpec = (projectId: string, specId: string) => useSpecMutation(projectId, specId, () => apiClient.specs.review(specId));
export const useAddRequirement = (projectId: string, specId: string) =>
  useSpecMutation(projectId, specId, (body: RequirementInput) => apiClient.specs.addRequirement(specId, body), true);
export const useUpdateRequirement = (projectId: string, specId: string) =>
  useSpecMutation(projectId, specId, ({ id, body }: { id: string; body: RequirementPatch }) => apiClient.requirements.update(id, body), true);
export const useRemoveRequirement = (projectId: string, specId: string) =>
  useSpecMutation(projectId, specId, (id: string) => apiClient.requirements.remove(id));
export const useMergeRequirements = (projectId: string, specId: string) =>
  useSpecMutation(projectId, specId, (ids: string[]) => apiClient.requirements.merge(ids));
export const useSplitRequirement = (projectId: string, specId: string) =>
  useSpecMutation(projectId, specId, ({ id, body }: { id: string; body: SplitRequirementInput }) => apiClient.requirements.split(id, body), true);

export const useDeleteSpec = (projectId: string) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (specId: string) => apiClient.specs.remove(specId), onSuccess: () => refreshProject(qc, projectId) });
};

// ─── Backlog ─────────────────────────────────────────────────────────────

export const useBacklog = (projectId: string) => useQuery({ queryKey: qk.backlog(projectId), queryFn: () => apiClient.backlog.get(projectId) });

/** Silent: a 409 CONFIRMATION_REQUIRED is answered by the regenerate dialog, which sends `confirmLoss: true` (test-plan spec §3.1). */
export const useGenerateBacklog = (projectId: string) =>
  useStartJob(projectId, 'BACKLOG', (body: GenerateBacklogInput | void) => apiClient.backlog.generate(projectId, body ?? {}));

/** Backlog edits return the whole backlog: written to the cache at once, the rest refetched. */
function useBacklogMutation<V>(projectId: string, fn: (v: V) => Promise<BacklogDto>, silent = false) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    meta: { silent },
    onSuccess: (data) => {
      qc.setQueryData(qk.backlog(projectId), data);
      refreshProject(qc, projectId);
    },
  });
}

export const useCreateEpic = (projectId: string) => useBacklogMutation(projectId, (body: { title: string; description: string }) => apiClient.backlog.createEpic(projectId, body), true);
export const useUpdateEpic = (projectId: string) =>
  useBacklogMutation(projectId, ({ id, body }: { id: string; body: { title?: string; description?: string; position?: number } }) => apiClient.backlog.updateEpic(id, body), true);
export const useRemoveEpic = (projectId: string) => useBacklogMutation(projectId, (id: string) => apiClient.backlog.removeEpic(id));
export const useCreateItem = (projectId: string) => useBacklogMutation(projectId, (body: ItemInput) => apiClient.backlog.createItem(body), true);
export const useUpdateItem = (projectId: string) => useBacklogMutation(projectId, ({ id, body }: { id: string; body: ItemPatch }) => apiClient.backlog.updateItem(id, body), true);
export const useRemoveItem = (projectId: string) => useBacklogMutation(projectId, (id: string) => apiClient.backlog.removeItem(id));
export const useMoveItem = (projectId: string) => useBacklogMutation(projectId, ({ id, epicId, position }: { id: string; epicId: string; position: number }) => apiClient.backlog.moveItem(id, { epicId, position }));
export const useSplitItem = (projectId: string) =>
  useBacklogMutation(projectId, ({ id, parts }: { id: string; parts: { title: string; points: number }[] }) => apiClient.backlog.splitItem(id, parts), true);
export const useMergeItems = (projectId: string) => useBacklogMutation(projectId, (ids: string[]) => apiClient.backlog.mergeItems(ids));
export const useEstimateItem = () => useMutation({ mutationFn: (id: string) => apiClient.backlog.estimate(id) });

// ─── Team & plan ─────────────────────────────────────────────────────────

export const useTeam = (projectId: string) => useQuery({ queryKey: qk.team(projectId), queryFn: () => apiClient.plan.team(projectId) });

export const useSaveTeam = (projectId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: TeamInput) => apiClient.plan.saveTeam(projectId, body),
    meta: { silent: true },
    onSuccess: (data) => {
      qc.setQueryData(qk.team(projectId), data);
      refreshProject(qc, projectId);
    },
  });
};

export const usePlan = (projectId: string) => useQuery({ queryKey: qk.plan(projectId), queryFn: () => apiClient.plan.get(projectId) });

function usePlanMutation<V>(projectId: string, fn: (v: V) => Promise<PlanDto>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (data) => {
      qc.setQueryData(qk.plan(projectId), data);
      refreshProject(qc, projectId);
    },
  });
}

export const useNameSprints = (projectId: string) => useStartJob(projectId, 'NAME_SPRINTS', () => apiClient.plan.nameSprints(projectId));
export const useRenameSprint = (projectId: string) => usePlanMutation(projectId, ({ index, body }: { index: number; body: SprintName }) => apiClient.plan.renameSprint(projectId, index, body));
export const usePinItem = (projectId: string) => usePlanMutation(projectId, ({ id, sprint }: { id: string; sprint: number | null }) => apiClient.plan.pin(id, sprint));
export const useUnpinAll = (projectId: string) => usePlanMutation(projectId, () => apiClient.plan.unpinAll(projectId));

// ─── Coverage & changes ─────────────────────────────────────────────────

export const useCoverage = (projectId: string) => useQuery({ queryKey: qk.coverage(projectId), queryFn: () => apiClient.coverage.get(projectId) });

export const useChanges = (specId: string | null | undefined) =>
  useQuery({ queryKey: qk.changes(specId ?? ''), queryFn: () => apiClient.specs.changes(specId!), enabled: Boolean(specId), retry: false });

export const usePrepareChanges = (projectId: string, specId: string) => useStartJob(projectId, 'CHANGE_IMPACT', () => apiClient.specs.prepareChanges(specId));

export const useApplyChanges = (projectId: string, specId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.specs.applyChanges(specId),
    onSuccess: (data) => {
      qc.setQueryData(qk.changes(specId), data);
      refreshProject(qc, projectId);
    },
  });
};

// ─── Jira ────────────────────────────────────────────────────────────────

export const useJira = (projectId: string) => useQuery({ queryKey: qk.jira(projectId), queryFn: () => apiClient.jira.get(projectId) });

export const useJiraPreview = (projectId: string, enabled: boolean) =>
  useQuery({ queryKey: qk.jiraPreview(projectId), queryFn: () => apiClient.jira.preview(projectId), enabled });

export const useJiraProjects = (projectId: string, enabled: boolean) =>
  useQuery({ queryKey: qk.jiraProjects(projectId), queryFn: () => apiClient.jira.projects(projectId), enabled, staleTime: 60_000 });

export const useJiraBoards = (projectId: string, projectKey: string | null) =>
  useQuery({ queryKey: qk.jiraBoards(projectId, projectKey ?? ''), queryFn: () => apiClient.jira.boards(projectId, projectKey!), enabled: Boolean(projectKey), staleTime: 60_000 });

function useJiraMutation<V>(projectId: string, fn: (v: V) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, meta: { silent: true }, onSuccess: () => refreshProject(qc, projectId) });
}

export const useConnectJira = (projectId: string) => useJiraMutation(projectId, (body: JiraCredentialsInput) => apiClient.jira.connect(projectId, body));
export const useDisconnectJira = (projectId: string) => useJiraMutation(projectId, () => apiClient.jira.disconnect(projectId));
export const useSetJiraTarget = (projectId: string) => useJiraMutation(projectId, (body: JiraTargetInput) => apiClient.jira.setTarget(projectId, body));
/** "Push test cases in descriptions" (test-plan spec §7.1). */
export const useJiraOptions = (projectId: string) => useJiraMutation(projectId, (body: JiraOptionsInput) => apiClient.jira.setOptions(projectId, body));
/** Dry run or push (a background job followed with useJob(…, 'JIRA_PUSH')). */
export const usePushToJira = (projectId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: JiraPushInput) => apiClient.jira.push(projectId, body),
    meta: { silent: true },
    onSuccess: (job) => {
      qc.setQueryData(qk.job(projectId, 'JIRA_PUSH'), { job });
      refreshProject(qc, projectId);
    },
  });
};

// ─── Sprint reports ──────────────────────────────────────────────────────

export const useReports = (projectId: string) => useQuery({ queryKey: qk.reports(projectId), queryFn: () => apiClient.reports.overview(projectId) });
export const useReport = (projectId: string, index: number) => useQuery({ queryKey: qk.report(projectId, index), queryFn: () => apiClient.reports.get(projectId, index) });

/** The report as HTML: refetched after every save (it's under the report's key). */
export const useReportPreview = (projectId: string, index: number) =>
  useQuery({ queryKey: qk.reportPreview(projectId, index), queryFn: () => apiClient.reports.preview(projectId, index), placeholderData: (previous) => previous });

export const useSaveReport = (projectId: string, index: number) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ReportInput) => apiClient.reports.save(projectId, index, body),
    meta: { silent: true },
    onSuccess: (data) => {
      qc.setQueryData(qk.report(projectId, index), data);
      void qc.invalidateQueries({ queryKey: qk.reportPreview(projectId, index) });
      void qc.invalidateQueries({ queryKey: qk.reports(projectId), exact: true });
    },
  });
};

export const useSummarizeReport = (projectId: string, index: number) => useStartJob(projectId, 'REPORT_SUMMARY', () => apiClient.reports.summarize(projectId, index));

function useBrandingMutation<V>(projectId: string, fn: (v: V) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, meta: { silent: true }, onSuccess: () => void qc.invalidateQueries({ queryKey: qk.reports(projectId) }) });
}

export const useUploadLogo = (projectId: string) => useBrandingMutation(projectId, (file: File) => apiClient.branding.uploadLogo(projectId, file));
export const useRemoveLogo = (projectId: string) => useBrandingMutation(projectId, () => apiClient.branding.removeLogo(projectId));
export const useSetAccent = (projectId: string) => useBrandingMutation(projectId, (color: string | null) => apiClient.branding.setAccent(projectId, color));

// ─── Test plan (test-plan spec §4.2) ─────────────────────────────────────

export const useTestPlan = (projectId: string) => useQuery({ queryKey: qk.tests(projectId), queryFn: () => apiClient.tests.get(projectId) });

/** Background job followed with useJob(…, 'TEST_CASES'). */
export const useGenerateTestCases = (projectId: string) => useStartJob(projectId, 'TEST_CASES', (body: GenerateTestCasesInput) => apiClient.tests.generate(projectId, body));

/** Writes a changed case into the cached test plan at once; the rest is refetched. */
function putCase(plan: TestPlanDto, next: TestCaseDto): TestPlanDto {
  return {
    ...plan,
    epics: plan.epics.map((e) => ({ ...e, items: e.items.map((i) => (i.id === next.itemId ? { ...i, cases: i.cases.map((c) => (c.id === next.id ? next : c)) } : i)) })),
  };
}

function useTestsMutation<V, R>(projectId: string, fn: (v: V) => Promise<R>, silent = false, apply?: (plan: TestPlanDto, result: R) => TestPlanDto) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    meta: { silent },
    onSuccess: (result) => {
      if (apply) qc.setQueryData<TestPlanDto>(qk.tests(projectId), (plan) => (plan ? apply(plan, result) : plan));
      refreshProject(qc, projectId);
    },
  });
}

export const useCreateTestCase = (projectId: string) => useTestsMutation(projectId, (body: CreateTestCaseInput) => apiClient.tests.createCase(body), true);
export const useUpdateTestCase = (projectId: string) =>
  useTestsMutation(projectId, ({ id, body }: { id: string; body: TestCasePatch }) => apiClient.tests.updateCase(id, body), true, putCase);
export const useRemoveTestCase = (projectId: string) => useTestsMutation(projectId, (id: string) => apiClient.tests.removeCase(id));
export const useReviewTestCases = (projectId: string) => useTestsMutation(projectId, (ids: string[]) => apiClient.tests.review(ids));
export const useSaveDod = (projectId: string) =>
  useTestsMutation(projectId, (body: DodInput) => apiClient.tests.saveDod(projectId, body), true, (plan, dod) => ({ ...plan, dod }));

/** Results show at once and roll back if the API refuses them (a draft case, a bad defect key). */
export const useRecordResults = (projectId: string) => {
  const qc = useQueryClient();
  const key = qk.tests(projectId);
  return useMutation({
    mutationFn: (body: RecordResultsInput) => apiClient.tests.recordResults(body),
    onMutate: async (body) => {
      await qc.cancelQueries({ queryKey: key });
      const previous = qc.getQueryData<TestPlanDto>(key);
      if (previous) {
        const results = new Map(body.results.map((r) => [r.id, r]));
        qc.setQueryData<TestPlanDto>(key, {
          ...previous,
          epics: previous.epics.map((e) => ({
            ...e,
            items: e.items.map((i) => ({
              ...i,
              cases: i.cases.map((c) => {
                const r = results.get(c.id);
                return r ? { ...c, result: r.result, resultNote: r.note ?? null, defectKey: r.defectKey ?? null, resultSprint: body.details ? c.resultSprint : body.sprintIndex } : c;
              }),
            })),
          })),
        });
      }
      return { previous };
    },
    onError: (_error, _body, context) => {
      if (context?.previous) qc.setQueryData(key, context.previous);
    },
    onSettled: () => refreshProject(qc, projectId),
  });
};

// ─── Risk map (test-plan spec §4.2) ──────────────────────────────────────

/** `lang`: the language of the computed signals' text (French by default, test-plan spec §13). */
export const useRiskMap = (projectId: string, lang: Language = 'fr') =>
  useQuery({ queryKey: qk.risks(projectId, lang), queryFn: () => apiClient.risks.get(projectId, lang) });

/** Background job followed with useJob(…, 'RISKS'). */
export const useGenerateRisks = (projectId: string) => useStartJob(projectId, 'RISKS', (body: GenerateRisksInput) => apiClient.risks.generate(projectId, body));

/**
 * Risk edits refetch everything under the project: an action added to the backlog changes the backlog and the plan too.
 * Silent: every caller shows its own error (a toast or a message in its form), so it isn't toasted twice.
 */
function useRiskMutation<V, R>(projectId: string, fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, meta: { silent: true }, onSuccess: () => refreshProject(qc, projectId) });
}

export const useCreateRisk = (projectId: string) => useRiskMutation(projectId, (body: RiskInput) => apiClient.risks.create(projectId, body));
export const useAddSignals = (projectId: string) => useRiskMutation(projectId, (body: AddSignalsInput) => apiClient.risks.addSignals(projectId, body));
export const useDismissSignal = (projectId: string) => useRiskMutation(projectId, (body: DismissSignalInput) => apiClient.risks.dismiss(projectId, body));
export const useUpdateRisk = (projectId: string) => useRiskMutation(projectId, ({ id, body }: { id: string; body: RiskPatch }) => apiClient.risks.update(id, body));
export const useRemoveRisk = (projectId: string) => useRiskMutation(projectId, (id: string) => apiClient.risks.remove(id));
export const useReviewRisks = (projectId: string) => useRiskMutation(projectId, (ids: string[]) => apiClient.risks.review(ids));
export const useCreateRiskAction = (projectId: string) =>
  useRiskMutation(projectId, ({ riskId, body }: { riskId: string; body: RiskActionInput }) => apiClient.risks.createAction(riskId, body));
export const useUpdateRiskAction = (projectId: string) =>
  useRiskMutation(projectId, ({ id, body }: { id: string; body: RiskActionPatch }) => apiClient.risks.updateAction(id, body));
export const useRemoveRiskAction = (projectId: string) => useRiskMutation(projectId, (id: string) => apiClient.risks.removeAction(id));
/** Creates the backlog item (refetches the backlog and the plan with the rest of the project). */
export const useActionToBacklog = (projectId: string) =>
  useRiskMutation(projectId, ({ id, body }: { id: string; body: ActionToBacklogInput }) => apiClient.risks.toBacklog(id, body));
export const useRiskBaseline = (projectId: string) => useRiskMutation(projectId, () => apiClient.risks.baseline(projectId));

/** The client document as HTML, for the sandboxed preview (not stored). */
export const useRiskPreview = (projectId: string, query: { lang: Language; mode: RiskDocMode; date: string | null }, enabled = true) =>
  useQuery({
    queryKey: qk.riskPreview(projectId, query.lang, query.mode, query.date),
    queryFn: () => apiClient.risks.preview(projectId, query),
    enabled,
    placeholderData: (previous) => previous,
  });

/** Generates the client document: writes its snapshot and returns the PDF to download. */
export const useRiskPdf = (projectId: string) => useRiskMutation(projectId, (body: RiskPdfInput) => apiClient.risks.generatePdf(projectId, body));

/** A kickoff or COPIL document generated before, printed again from its snapshot. Silent: the Documents list toasts the error. */
export const useRiskSnapshotPdf = () => useMutation({ mutationFn: (snapshotId: string) => apiClient.risks.snapshotPdf(snapshotId), meta: { silent: true } });
