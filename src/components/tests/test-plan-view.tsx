'use client';

import * as React from 'react';
import Link from 'next/link';
import { parseAsStringLiteral, useQueryState } from 'nuqs';
import { ArrowDown2, ClipboardTick, DocumentDownload, Layer, MagicStar, Setting2 } from 'iconsax-react';
import { toast } from 'sonner';
import { JobProgress } from '~/components/project/job-progress';
import { StepHeader } from '~/components/project/step-header';
import { confirm } from '~/components/shared/confirm-dialog';
import { EmptyState } from '~/components/shared/empty-state';
import { Button } from '~/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '~/components/ui/dropdown-menu';
import { Skeleton } from '~/components/ui/skeleton';
import { stepLabel } from '~/constants/steps';
import { isRunning, useGenerateTestCases, useJob, useProject, useTestPlan } from '~/hooks/data';
import { getErrorMessage, isApiError } from '~/lib/api-errors';
import { plural } from '~/lib/format';
import { playwrightCaseCount } from '~/lib/tests/playwright-export';
import { cn } from '~/lib/utils';
import type { GenerateTestCasesInput, TestScope } from '~/schemas/tests';
import { apiClient } from '~/services/api';
import type { TestPlanDto, TestPlanItemDto } from '~/types';
import { CasesView } from './cases-view';
import { ResultsView } from './results-view';
import { StrategyView } from './strategy-view';

const VIEWS = ['cases', 'results', 'strategy'] as const;
type View = (typeof VIEWS)[number];
const VIEW_LABEL: Record<View, string> = { cases: 'Cases', results: 'Results', strategy: 'Strategy' };

const DESCRIPTION = 'Every acceptance criterion gets its test cases, traced back to the requirement, so at recette you can show what was tested and what is still open.';

const SCOPES: { scope: TestScope; label: string; hint: string }[] = [
  { scope: 'missing', label: 'Missing only', hint: 'Items with no case yet' },
  { scope: 'must', label: 'MUST items only', hint: 'The first pass on a big backlog' },
  { scope: 'all', label: 'Redraft every draft', hint: 'Reviewed and hand-written cases are kept' },
];

/**
 * Step 4 (test-plan spec §8.1): test cases per acceptance criterion (Cases),
 * their results per sprint (Results), the Definition of Done and the test
 * strategy (Strategy). The view is kept in the URL (`?view=`).
 */
export function TestPlanView({ projectId }: { projectId: string }) {
  const project = useProject(projectId).data;
  const plan = useTestPlan(projectId);
  const job = useJob(projectId, 'TEST_CASES');
  const generate = useGenerateTestCases(projectId);
  const [view, setView] = useQueryState('view', parseAsStringLiteral(VIEWS).withDefault('cases'));
  const [last, setLast] = React.useState<GenerateTestCasesInput>({ scope: 'missing' });
  const [aiMissing, setAiMissing] = React.useState<string | null>(null);
  const drafting = isRunning(job);
  const data = plan.data;

  const start = (body: GenerateTestCasesInput) => {
    setLast(body);
    setAiMissing(null);
    generate.mutate(body, {
      onError: (e) => (isApiError(e, 'AI_NOT_CONFIGURED') ? setAiMissing(getErrorMessage(e)) : toast.error(getErrorMessage(e))),
    });
  };

  const draft = async (scope: TestScope) => {
    if (scope === 'all') {
      const ok = await confirm({
        title: 'Redraft every draft?',
        description: 'Claude drafts again for every item with criteria. Its drafts are replaced; reviewed cases and cases written by hand are kept.',
        confirmLabel: 'Redraft',
      });
      if (!ok) return;
    }
    start({ scope });
  };

  const draftItem = async (item: TestPlanItemDto) => {
    const replaced = item.cases.filter((c) => c.status === 'DRAFT' && c.source === 'AI').length;
    if (replaced) {
      const ok = await confirm({
        title: `Draft the cases of “${item.title}” again?`,
        description: `Its ${plural(replaced, 'draft by Claude', 'drafts by Claude')} ${replaced === 1 ? 'is' : 'are'} replaced; reviewed cases and cases written by hand are kept.`,
        confirmLabel: 'Draft again',
      });
      if (!ok) return;
    }
    start({ scope: 'all', itemIds: [item.id] });
  };

  if (!project || plan.isPending) return <Loading />;
  const noBacklog = !project.stats.items;
  const e2eCount = data ? playwrightCaseCount(data.epics) : 0;

  return (
    <div className="flex flex-col">
      <StepHeader
        step={stepLabel('tests')}
        title="Test plan"
        description={DESCRIPTION}
        actions={
          noBacklog || !data ? null : (
            <>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline">
                    <DocumentDownload className="size-4" />
                    Export
                    <ArrowDown2 className="size-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64">
                  <DropdownMenuLabel>Reviewed cases, for QA</DropdownMenuLabel>
                  <DropdownMenuItem asChild>
                    <a href={apiClient.tests.csvUrl(projectId, 'en')} download>
                      Test cases CSV (English)
                    </a>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <a href={apiClient.tests.csvUrl(projectId, 'fr')} download>
                      Cahier de recette CSV (français)
                    </a>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  {e2eCount ? (
                    <DropdownMenuItem asChild className="flex-col items-start gap-0.5">
                      <a href={apiClient.tests.playwrightUrl(projectId)} download>
                        <span>Playwright skeletons (.zip)</span>
                        <span className="text-xs text-subtle-foreground">{plural(e2eCount, 'automated E2E case', 'automated E2E cases')}, as test.fixme()</span>
                      </a>
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem disabled className="flex-col items-start gap-0.5">
                      <span>Playwright skeletons (.zip)</span>
                      <span className="text-xs text-subtle-foreground">Review an automated E2E case first</span>
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
              <DraftMenu onDraft={draft} busy={drafting || generate.isPending} primary={!data.counts.cases} />
            </>
          )
        }
      />

      <JobProgress job={job} label="Drafting test cases" onRetry={() => start(last)} retrying={generate.isPending} className="mb-5" />
      {aiMissing ? (
        <div role="alert" className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-danger/25 bg-danger-subtle px-3.5 py-3 text-[13px] text-danger-muted">
          <span className="min-w-0 flex-1">{aiMissing}</span>
          <Button size="xs" variant="outline" asChild>
            <Link href="/settings">
              <Setting2 className="size-3.5" />
              Settings
            </Link>
          </Button>
        </div>
      ) : null}

      {noBacklog ? (
        <EmptyState
          icon={Layer}
          title="Generate the backlog first"
          description="Test cases are written from the acceptance criteria of the backlog’s items."
          action={
            <Button asChild>
              <Link href={`/projects/${projectId}/backlog`}>Backlog</Link>
            </Button>
          }
        />
      ) : !data ? (
        <EmptyState icon={ClipboardTick} title="The test plan didn’t load" description={getErrorMessage(plan.error)} action={<Button onClick={() => void plan.refetch()}>Try again</Button>} />
      ) : (
        <>
          <Tiles counts={data.counts} />
          <div role="tablist" aria-label="View" className="mb-5 flex w-fit flex-wrap gap-1 rounded-lg border bg-fill p-0.5">
            {VIEWS.map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={view === v}
                onClick={() => void setView(v)}
                className={cn('rounded-md px-3 py-1.5 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring/50', view === v ? 'bg-fill-raised text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground')}
              >
                {VIEW_LABEL[v]}
              </button>
            ))}
          </div>
          {view === 'cases' ? (
            !data.counts.cases && !data.noCriteria.length && !drafting ? (
              <EmptyState
                icon={ClipboardTick}
                title="No test cases yet"
                description="Claude drafts the test cases from each acceptance criterion: main path, edge values, errors and permissions. You review them. On a big backlog, start with MUST items."
                action={
                  <Button onClick={() => void draft('missing')} loading={generate.isPending}>
                    <MagicStar className="size-4" />
                    Draft test cases
                  </Button>
                }
                secondaryAction={
                  <Button variant="outline" onClick={() => void draft('must')} disabled={generate.isPending}>
                    MUST items only
                  </Button>
                }
              />
            ) : (
              <CasesView projectId={projectId} plan={data} onDraftItem={(item) => void draftItem(item)} draftBusy={drafting || generate.isPending} />
            )
          ) : view === 'results' ? (
            <ResultsView projectId={projectId} plan={data} />
          ) : (
            <StrategyView projectId={projectId} plan={data} />
          )}
        </>
      )}
    </div>
  );
}

function DraftMenu({ onDraft, busy, primary }: { onDraft: (scope: TestScope) => void; busy: boolean; primary: boolean }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant={primary ? 'default' : 'outline'} disabled={busy}>
          <MagicStar className="size-4" />
          Draft test cases
          <ArrowDown2 className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        {SCOPES.map((s, i) => (
          <React.Fragment key={s.scope}>
            {i === SCOPES.length - 1 ? <DropdownMenuSeparator /> : null}
            <DropdownMenuItem onSelect={() => onDraft(s.scope)} className="flex-col items-start gap-0.5">
              <span>
                {s.label}
                {s.scope === 'missing' ? <span className="text-subtle-foreground"> (default)</span> : null}
              </span>
              <span className="text-xs text-subtle-foreground">{s.hint}</span>
            </DropdownMenuItem>
          </React.Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Tiles({ counts }: { counts: TestPlanDto['counts'] }) {
  const tiles: [string, React.ReactNode, string][] = [
    ['Cases', `${counts.reviewed} / ${counts.cases}`, 'reviewed / total'],
    ['Read', `${counts.seen} / ${counts.cases}`, 'opened / total'],
    ['Items with no case', counts.itemsWithoutCase, counts.itemsWithoutCase ? 'with criteria, to draft' : 'none'],
    ['Criteria with no case', counts.criteriaWithoutCase, counts.criteriaWithoutCase ? 'add a case to each' : 'none'],
    ['Passed / run', `${counts.passed} / ${counts.run}`, counts.failed || counts.blocked ? `${counts.failed} failed · ${counts.blocked} blocked` : 'reviewed cases with a result'],
  ];
  return (
    <dl className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {tiles.map(([label, value, hint]) => (
        <div key={label} className="flex min-w-0 flex-col gap-1 rounded-xl border bg-fill-faint px-4 py-3">
          <dt className="text-xs text-subtle-foreground">{label}</dt>
          <dd className="font-mono text-lg tabular-nums text-foreground">{value}</dd>
          <dd className="text-xs text-subtle-foreground">{hint}</dd>
        </div>
      ))}
    </dl>
  );
}

function Loading() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true">
      <StepHeader step={stepLabel('tests')} title="Test plan" description={DESCRIPTION} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-20 rounded-xl" />
        ))}
      </div>
      <div className="flex flex-col gap-2">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-12 rounded-xl" />
        ))}
      </div>
    </div>
  );
}
