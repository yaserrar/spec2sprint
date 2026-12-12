'use client';

import * as React from 'react';
import Link from 'next/link';
import { parseAsInteger, useQueryState } from 'nuqs';
import { Calendar2, CloseCircle, TickCircle, Warning2 } from 'iconsax-react';
import { toast } from 'sonner';
import { confirm } from '~/components/shared/confirm-dialog';
import { EmptyState } from '~/components/shared/empty-state';
import { Button } from '~/components/ui/button';
import { Input } from '~/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select';
import { useRecordResults } from '~/hooks/data';
import { formatDay, plural } from '~/lib/format';
import { cn } from '~/lib/utils';
import { exitDetail } from '~/lib/tests/exit-criteria';
import { TEST_LABELS } from '~/lib/tests/test-csv';
import { defectKeySchema, TEST_RESULT_LABEL, TEST_RESULTS, type TestResult } from '~/schemas/tests';
import type { ExitCriterionDto, SprintState, TestCaseDto, TestPlanDto, TestPlanItemDto } from '~/types';
import { CasePriorityPill, KindPill, RESULT_TONE } from './test-pills';

const STATE_LABEL: Record<SprintState, string> = { upcoming: 'upcoming', active: 'in progress', ended: 'ended' };

/** The sprint shown first: the last one that ended, else the one in progress, else the first (test-plan spec §3.5). */
function defaultSprint(sprints: TestPlanDto['sprints']) {
  return sprints.findLast((s) => s.state === 'ended') ?? sprints.find((s) => s.state === 'active') ?? sprints[0] ?? null;
}

const sprintName = (s: TestPlanDto['sprints'][number]) => `Sprint ${s.index + 1}${s.name ? ` · ${s.name}` : ''}`;

/**
 * The Results view (test-plan spec §3.5, §8.1): one sprint of the current
 * plan, its recette exit criteria, and the reviewed cases of its items with a
 * four-way result. The URL keeps the sprint (`?sprint=`, its 0-based index,
 * as in `reports/[index]`).
 */
export function ResultsView({ projectId, plan }: { projectId: string; plan: TestPlanDto }) {
  const [sprintParam, setSprintParam] = useQueryState('sprint', parseAsInteger);
  const sprint = plan.sprints.find((s) => s.index === sprintParam) ?? defaultSprint(plan.sprints);

  if (!sprint) {
    return (
      <EmptyState
        icon={Calendar2}
        title="No sprints yet"
        description="Plan the sprints to record results per sprint."
        action={
          <Button asChild>
            <Link href={`/projects/${projectId}/plan`}>Plan</Link>
          </Button>
        }
      />
    );
  }

  const items = plan.epics.flatMap((e) => e.items).filter((i) => i.status === 'ACTIVE' && i.sprintIndex === sprint.index);
  const tested = items.filter((i) => i.cases.some((c) => c.status === 'REVIEWED'));
  const untested = items.filter((i) => !i.cases.some((c) => c.status === 'REVIEWED'));

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <Select value={String(sprint.index)} onValueChange={(v) => void setSprintParam(Number(v))}>
          <SelectTrigger className="w-auto max-w-full min-w-56" aria-label="Sprint">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" className="max-w-[calc(100vw-2rem)]">
            {plan.sprints.map((s) => (
              <SelectItem key={s.index} value={String(s.index)}>
                {sprintName(s)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-[13px] text-muted-foreground">
          {formatDay(sprint.start)} to {formatDay(sprint.end)} · {STATE_LABEL[sprint.state]}
        </span>
      </div>

      <ExitCriteria criteria={plan.exit[sprint.index] ?? []} />

      {tested.length ? (
        <div className="flex flex-col gap-4">
          {tested.map((item) => (
            <ItemResults key={item.id} projectId={projectId} item={item} sprintIndex={sprint.index} />
          ))}
        </div>
      ) : (
        <EmptyState
          size="sm"
          icon={TickCircle}
          title={items.length ? 'No reviewed case in this sprint' : 'No item in this sprint'}
          description={items.length ? 'Only reviewed cases take a result: review the cases of this sprint’s items first.' : 'Pick another sprint.'}
        />
      )}

      {untested.length && tested.length ? (
        <section className="flex flex-col gap-2 rounded-xl border border-dashed p-4">
          <h2 className="text-[13px] font-medium text-foreground">{plural(untested.length, 'item has', 'items have')} no reviewed case</h2>
          <ul className="flex flex-wrap gap-1.5">
            {untested.map((i) => (
              <li key={i.id}>
                <Link href={`/projects/${projectId}/tests?view=cases&item=${i.id}`} className="block max-w-72 truncate rounded-md bg-fill-raised px-2 py-0.5 text-xs text-muted-foreground hover:text-foreground">
                  {i.title}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function ExitCriteria({ criteria }: { criteria: ExitCriterionDto[] }) {
  if (!criteria.length) return null;
  const met = criteria.filter((c) => c.met).length;
  return (
    <section aria-label="Exit criteria" className="flex flex-col gap-2 rounded-xl border bg-fill-faint p-4">
      <h2 className="flex flex-wrap items-baseline gap-x-2 text-[13.5px] font-medium text-foreground">
        Recette exit criteria
        <span className="text-xs font-normal text-subtle-foreground">
          {met} of {criteria.length} met
        </span>
      </h2>
      <ul className="grid gap-2 sm:grid-cols-2">
        {criteria.map((c) => (
          <li key={c.key} className="flex items-start gap-2 text-[13px]">
            {c.met ? <TickCircle className="mt-0.5 size-4 shrink-0 text-success-muted" /> : <CloseCircle className="mt-0.5 size-4 shrink-0 text-danger-muted" />}
            <span className="flex min-w-0 flex-col">
              <span className="text-foreground">{TEST_LABELS.en.exit[c.key]}</span>
              <span className={cn('text-xs', c.met ? 'text-subtle-foreground' : 'text-danger-muted')}>{c.met ? 'Met' : exitDetail(c)}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ItemResults({ projectId, item, sprintIndex }: { projectId: string; item: TestPlanItemDto; sprintIndex: number }) {
  const record = useRecordResults(projectId);
  const cases = item.cases.filter((c) => c.status === 'REVIEWED');
  const rest = cases.filter((c) => c.result === 'NOT_RUN');
  const passed = cases.filter((c) => c.result === 'PASSED').length;
  return (
    <section aria-label={item.title} className="overflow-hidden rounded-xl border bg-fill-faint">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-3">
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 className="text-[14px] font-medium wrap-anywhere text-foreground">{item.title}</h2>
          <p className="text-xs text-subtle-foreground">
            {passed} of {plural(cases.length, 'reviewed case')} passed{item.jiraKey ? ` · ${item.jiraKey}` : ''}
          </p>
        </div>
        {rest.length ? (
          <Button
            size="xs"
            variant="outline"
            loading={record.isPending}
            onClick={async () => {
              const ok = await confirm({
                title: `Mark the rest as passed (${rest.length})?`,
                description: `${plural(rest.length, 'case')} not run yet ${rest.length === 1 ? 'is' : 'are'} recorded as passed in Sprint ${sprintIndex + 1}, as marked in bulk: the CSV and the report say so, so it doesn’t pass for a case-by-case run.`,
                confirmLabel: 'Mark passed',
              });
              if (ok) {
                record.mutate(
                  { sprintIndex, bulk: true, results: rest.map((c) => ({ id: c.id, result: 'PASSED' as const })) },
                  { onSuccess: ({ count }) => toast.success(`${plural(count, 'case')} marked passed`) },
                );
              }
            }}
          >
            Mark the rest as passed
          </Button>
        ) : null}
      </header>
      <ul className="flex flex-col divide-y">
        {cases.map((c) => (
          <CaseResult key={c.id} projectId={projectId} testCase={c} sprintIndex={sprintIndex} />
        ))}
      </ul>
    </section>
  );
}

const flagged = (r: TestResult) => r === 'FAILED' || r === 'BLOCKED';

function CaseResult({ projectId, testCase, sprintIndex }: { projectId: string; testCase: TestCaseDto; sprintIndex: number }) {
  const record = useRecordResults(projectId);
  // Only failed and blocked cases keep a note and a defect (a passed one may carry the bulk note: not this field's).
  const [note, setNote] = React.useState(flagged(testCase.result) ? (testCase.resultNote ?? '') : '');
  const [defect, setDefect] = React.useState(flagged(testCase.result) ? (testCase.defectKey ?? '') : '');
  const [defectError, setDefectError] = React.useState<string | null>(null);
  const id = React.useId();

  /** `details`: only the note or the defect changed, so the run keeps its sprint and time. */
  const send = (result: TestResult, values: { note: string; defect: string }, details = false) => {
    const key = values.defect.trim();
    let defectKey: string | undefined;
    if (flagged(result) && key) {
      const parsed = defectKeySchema.safeParse(key);
      if (!parsed.success) {
        setDefectError(parsed.error.issues[0]?.message ?? 'A Jira key, like SCRUM-88');
        return;
      }
      defectKey = parsed.data;
      setDefect(parsed.data);
    }
    setDefectError(null);
    if (!flagged(result)) {
      setNote('');
      setDefect('');
    }
    const trimmed = values.note.trim();
    record.mutate({
      sprintIndex: details ? (testCase.resultSprint ?? sprintIndex) : sprintIndex,
      details,
      results: [{ id: testCase.id, result, ...(flagged(result) && trimmed ? { note: trimmed } : {}), ...(defectKey ? { defectKey } : {}) }],
    });
  };

  const saveDetails = () => {
    setDefectError(null);
    if ((testCase.resultNote ?? '') === note.trim() && (testCase.defectKey ?? '') === defect.trim().toUpperCase()) return;
    send(testCase.result, { note, defect }, true);
  };

  const elsewhere = testCase.result !== 'NOT_RUN' && testCase.resultSprint !== null && testCase.resultSprint !== sprintIndex;

  return (
    <li className="flex flex-col gap-2.5 px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
          <span className="flex min-w-0 items-start gap-2">
            <span className="mt-px shrink-0 font-mono text-xs text-brand-muted">{testCase.code}</span>
            <span className="min-w-0 text-[13.5px] leading-snug wrap-anywhere text-foreground">{testCase.title}</span>
          </span>
          <span className="flex flex-wrap items-center gap-1.5">
            <KindPill kind={testCase.kind} />
            <CasePriorityPill priority={testCase.priority} />
            {elsewhere ? <span className="text-[11.5px] text-subtle-foreground">recorded in Sprint {testCase.resultSprint! + 1}</span> : null}
            {testCase.result === 'NOT_RUN' && testCase.resultNote ? <span className="text-[11.5px] text-warning-muted">{testCase.resultNote}</span> : null}
          </span>
        </div>
        <ResultControl code={testCase.code} value={testCase.result} onChange={(r) => send(r, { note, defect })} />
      </div>
      {flagged(testCase.result) ? (
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_11rem]">
          <div className="flex flex-col gap-1">
            <label htmlFor={`${id}-note`} className="text-xs text-subtle-foreground">
              What happened
            </label>
            <Input id={`${id}-note`} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} onBlur={saveDetails} placeholder="The slot is accepted, no message." />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={`${id}-defect`} className="text-xs text-subtle-foreground">
              Defect
            </label>
            <Input
              id={`${id}-defect`}
              value={defect}
              onChange={(e) => (setDefect(e.target.value), setDefectError(null))}
              onBlur={saveDetails}
              placeholder="SCRUM-88"
              aria-invalid={Boolean(defectError) || undefined}
              aria-describedby={defectError ? `${id}-defect-error` : undefined}
              className="font-mono uppercase"
            />
            {defectError ? (
              <span id={`${id}-defect-error`} role="alert" className="flex items-center gap-1 text-xs text-danger-muted">
                <Warning2 className="size-3.5" />
                {defectError}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
    </li>
  );
}

/**
 * The four-way result of a case: one tab stop, arrows move between the
 * options (Home and End to the ends), Space or Enter records the focused one,
 * so arrowing through doesn't save a result per key press.
 */
function ResultControl({ code, value, onChange }: { code: string; value: TestResult; onChange: (result: TestResult) => void }) {
  const refs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const at = refs.current.findIndex((b) => b === document.activeElement);
    if (at < 0) return;
    const last = TEST_RESULTS.length - 1;
    const next = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: last }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    refs.current[(next + last + 1) % (last + 1)]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={`Result of ${code}`} onKeyDown={onKeyDown} className="flex flex-wrap gap-1 rounded-lg border bg-fill p-0.5">
      {TEST_RESULTS.map((r, i) => {
        const on = value === r;
        return (
          <button
            key={r}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            onClick={() => !on && onChange(r)}
            className={cn(
              'h-7 rounded-md border px-2.5 text-[12.5px] outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
              on ? RESULT_TONE[r] : 'border-transparent text-muted-foreground hover:text-foreground',
              on && r === 'NOT_RUN' && 'bg-fill-raised text-foreground',
            )}
          >
            {TEST_RESULT_LABEL[r]}
          </button>
        );
      })}
    </div>
  );
}
