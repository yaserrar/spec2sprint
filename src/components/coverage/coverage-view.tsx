'use client';

import * as React from 'react';
import Link from 'next/link';
import { DocumentDownload, TickCircle, TickSquare, Warning2 } from 'iconsax-react';
import { toast } from 'sonner';
import { StepHeader } from '~/components/project/step-header';
import { stepLabel } from '~/constants/steps';
import { TypePill } from '~/components/requirements/type-pill';
import { EmptyState } from '~/components/shared/empty-state';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '~/components/ui/dialog';
import { Skeleton } from '~/components/ui/skeleton';
import { Textarea } from '~/components/ui/textarea';
import { useCoverage, useUpdateRequirement } from '~/hooks/data';
import type { CoverageStatus } from '~/lib/coverage';
import { getErrorMessage } from '~/lib/api-errors';
import { percent, plural } from '~/lib/format';
import { cn } from '~/lib/utils';
import { apiClient } from '~/services/api';
import type { RequirementDto, TraceabilityRow } from '~/types';

/** `NO_CASE`: covered, but no reviewed test case counts for it (test-plan spec §3.3). */
type Tab = 'ALL' | CoverageStatus | 'NO_CASE';
const TABS: { key: Tab; label: string }[] = [
  { key: 'UNCOVERED', label: 'Not covered' },
  { key: 'COVERED', label: 'Covered' },
  { key: 'NO_CASE', label: 'No test case' },
  { key: 'OUT_OF_SCOPE', label: 'Out of scope' },
  { key: 'ALL', label: 'All' },
];

const STATUS: Record<CoverageStatus, { label: string; tone: string }> = {
  COVERED: { label: 'Covered', tone: 'border-success/30 bg-success-subtle text-success-muted' },
  UNCOVERED: { label: 'Not covered', tone: 'border-warning/30 bg-warning-subtle text-warning-muted' },
  OUT_OF_SCOPE: { label: 'Out of scope', tone: 'border-border-strong text-muted-foreground' },
};

/**
 * Step 7 (spec §3.6): every requirement covered by an item, or left out on
 * purpose with a reason. The CSV is the proof to send the client.
 */
export function CoverageView({ projectId }: { projectId: string }) {
  const coverage = useCoverage(projectId);
  const data = coverage.data;
  const [tab, setTab] = React.useState<Tab | null>(null);
  const [outOfScope, setOutOfScope] = React.useState<RequirementDto | null>(null);

  if (!data) return <Skeleton className="h-96 rounded-2xl" />;
  if (!data.spec) {
    return (
      <>
        <StepHeader step={stepLabel('coverage')} title="Coverage" />
        <EmptyState icon={TickSquare} title="No reviewed spec yet" description="Coverage checks the reviewed requirements against the backlog." action={<Button asChild><Link href={`/projects/${projectId}/requirements`}>Requirements</Link></Button>} />
      </>
    );
  }

  const { counts, ratio } = data.coverage;
  const current: Tab = tab ?? (counts.UNCOVERED ? 'UNCOVERED' : 'ALL');
  const byId = new Map(data.requirements.map((r) => [r.id, r]));
  const trace = data.traceability;
  const traceOf = new Map((trace?.rows ?? []).map((t) => [t.requirementId, t]));
  const noCase = (requirementId: string) => traceOf.get(requirementId)?.design === 'NONE';
  const rows = data.coverage.rows.filter((r) => current === 'ALL' || (current === 'NO_CASE' ? noCase(r.requirementId) : r.status === current));
  const tabs = TABS.filter((t) => t.key !== 'NO_CASE' || trace);
  const tabCount = (key: Tab) => (key === 'ALL' ? data.coverage.rows.length : key === 'NO_CASE' ? (trace?.counts.none ?? 0) : counts[key]);
  // Mitigation work (made from a risk's action) and standard items aren't orphans.
  const orphans = data.coverage.orphanItemIds.map((id) => data.items[id]).filter((i) => i && !i.isTemplate && !i.riskCode);

  return (
    <div className="flex flex-col gap-5">
      <StepHeader
        step={stepLabel('coverage')}
        title="Coverage"
        description="Every requirement of the spec is planned, or left out on purpose. Export the matrix to show the client the whole spec is covered."
        actions={
          <Button variant="outline" asChild>
            <a href={apiClient.coverage.csvUrl(projectId)} download>
              <DocumentDownload className="size-4" />
              Export CSV
            </a>
          </Button>
        }
      />
      {counts.UNCOVERED ? (
        <p role="status" className="flex gap-2.5 rounded-xl border border-warning/30 bg-warning-subtle px-3.5 py-3 text-[13px] text-warning-muted">
          <Warning2 className="mt-0.5 size-4 shrink-0" />
          {plural(counts.UNCOVERED, 'requirement isn’t', 'requirements aren’t')} covered by any item. Cover {counts.UNCOVERED === 1 ? 'it' : 'them'} in the backlog, or mark {counts.UNCOVERED === 1 ? 'it' : 'them'} out of scope with a reason.
        </p>
      ) : (
        <p role="status" className="flex gap-2.5 rounded-xl border border-success/25 bg-success-subtle px-3.5 py-3 text-[13px] text-success-muted">
          <TickCircle className="mt-0.5 size-4 shrink-0" />
          Every requirement is covered, or out of scope with a reason.
        </p>
      )}
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ['Covered', percent(ratio), `${counts.COVERED} of ${counts.COVERED + counts.UNCOVERED} in scope`],
          ['Not covered', counts.UNCOVERED, counts.UNCOVERED ? 'to fix' : 'none'],
          ['Out of scope', counts.OUT_OF_SCOPE, 'with a reason'],
          ['Items covering nothing', orphans.length, 'standard items aside'],
        ].map(([label, value, hint]) => (
          <div key={label as string} className="flex flex-col gap-1 rounded-xl border bg-fill-faint px-4 py-3">
            <dt className="text-xs text-subtle-foreground">{label}</dt>
            <dd className="font-mono text-lg tabular-nums text-foreground">{value}</dd>
            <dd className="text-xs text-subtle-foreground">{hint}</dd>
          </div>
        ))}
      </dl>
      {trace ? (
        <dl aria-label="Test cases" className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {[
            ['Cases written', `${trace.counts.written} / ${trace.counts.covered}`, 'covered requirements with a reviewed case for every criterion'],
            ['Run / passed', `${trace.counts.runCases} / ${trace.counts.passedCases}`, `of ${plural(trace.counts.reviewedCases, 'reviewed case')}`],
            ['Planned, no test case', trace.counts.itemsWithoutCase, trace.counts.itemsWithoutCase ? 'items with criteria and no reviewed case' : 'none'],
          ].map(([label, value, hint]) => (
            <div key={label as string} className="flex min-w-0 flex-col gap-1 rounded-xl border bg-fill-faint px-4 py-3">
              <dt className="text-xs text-subtle-foreground">{label}</dt>
              <dd className="font-mono text-lg tabular-nums text-foreground">{value}</dd>
              <dd className="text-xs text-subtle-foreground">{hint}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {trace ? (
        <p className="-mt-2 px-1 text-xs text-subtle-foreground">
          Test cases are written, reviewed and run in the{' '}
          <Link href={`/projects/${projectId}/tests`} className="text-brand-muted underline underline-offset-3 hover:text-brand">
            test plan
          </Link>
          .
        </p>
      ) : null}

      <div role="tablist" aria-label="Filter" className="flex w-fit flex-wrap gap-1 rounded-lg border bg-fill p-0.5">
        {tabs.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={current === t.key}
            onClick={() => setTab(t.key)}
            className={cn('rounded-md px-3 py-1.5 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring/50', current === t.key ? 'bg-fill-raised text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground')}
          >
            {t.label}
            <span className="ml-1.5 font-mono text-[11px] text-muted-foreground">{tabCount(t.key)}</span>
          </button>
        ))}
      </div>

      {rows.length ? (
        <div className="min-w-0 overflow-x-auto rounded-xl border bg-fill-faint">
          <table className={cn('w-full text-[13px]', trace ? 'min-w-[860px]' : 'min-w-[720px]')}>
            <thead className="border-b text-left text-xs text-subtle-foreground">
              <tr>
                <th className="px-3 py-2.5 font-normal">Requirement</th>
                <th className="w-32 px-3 py-2.5 font-normal">Status</th>
                <th className="px-3 py-2.5 font-normal">Covered by</th>
                {trace ? <th className="w-40 px-3 py-2.5 font-normal">Tests</th> : null}
                <th className="relative w-40 px-3 py-2.5">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((row) => {
                const r = byId.get(row.requirementId)!;
                return (
                  <tr key={row.requirementId} className="align-top">
                    <td className="px-3 py-3">
                      <div className="flex flex-col gap-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs text-brand-muted">{r.code}</span>
                          <span className="text-foreground">{r.title}</span>
                          <TypePill type={r.type} />
                        </span>
                        <span className="text-xs text-subtle-foreground">
                          {r.module}
                          {r.sourcePages.length ? ` · p${r.sourcePages.join(', ')}` : ''}
                        </span>
                        {r.outOfScopeReason ? <span className="text-xs text-muted-foreground">Reason: {r.outOfScopeReason}</span> : null}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <span className={cn('inline-flex h-5 items-center rounded-full border px-2 text-[11px] font-medium', STATUS[row.status].tone)}>{STATUS[row.status].label}</span>
                    </td>
                    <td className="px-3 py-3">
                      <ul className="flex flex-wrap gap-1">
                        {row.itemIds.map((id) => (
                          <li key={id} className="max-w-64 truncate rounded-md bg-fill-raised px-2 py-0.5 text-xs text-muted-foreground" title={`${data.items[id]?.epic}: ${data.items[id]?.title}`}>
                            {data.items[id]?.title ?? 'Item'}
                          </li>
                        ))}
                      </ul>
                    </td>
                    {trace ? (
                      <td className="px-3 py-3">
                        <TestsCell row={traceOf.get(row.requirementId) ?? null} />
                      </td>
                    ) : null}
                    <td className="px-3 py-3 text-right">
                      {row.status === 'UNCOVERED' ? (
                        <Button size="xs" variant="outline" onClick={() => setOutOfScope(r)}>
                          Out of scope…
                        </Button>
                      ) : r.status === 'OUT_OF_SCOPE' ? (
                        <UndoOutOfScope projectId={projectId} requirement={r} />
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState
          size="sm"
          icon={TickCircle}
          title="Nothing here"
          description={current === 'UNCOVERED' ? 'Every requirement is covered or out of scope.' : current === 'NO_CASE' ? 'Every covered requirement has at least one reviewed test case.' : 'No requirement in this group.'}
        />
      )}

      {orphans.length ? (
        <section className="flex flex-col gap-2 rounded-xl border bg-fill-faint p-4">
          <h2 className="text-[13.5px] font-medium text-foreground">Items that cover no requirement</h2>
          <p className="text-[13px] text-muted-foreground">Is each one needed? Link it to a requirement in the backlog, or remove it.</p>
          <ul className="flex flex-wrap gap-1.5">
            {orphans.map((i) => (
              <li key={i!.id} className="rounded-md bg-fill-raised px-2 py-0.5 text-xs text-muted-foreground">
                {i!.title}
              </li>
            ))}
          </ul>
          <Button size="sm" variant="ghost" className="w-fit" asChild>
            <Link href={`/projects/${projectId}/backlog`}>Open the backlog</Link>
          </Button>
        </section>
      ) : null}

      <OutOfScopeDialog projectId={projectId} specId={data.spec.id} requirement={outOfScope} onOpenChange={(open) => !open && setOutOfScope(null)} />
    </div>
  );
}

/** A requirement's tests (test-plan spec §3.3): "3 cases · 2 passed", or a warning when none counts. */
function TestsCell({ row }: { row: TraceabilityRow | null }) {
  if (!row || row.design === 'N/A') return <span className="text-xs text-subtle-foreground">—</span>;
  if (row.design === 'NONE') {
    return <span className="inline-flex h-5 items-center gap-1 rounded-full border border-warning/30 bg-warning-subtle px-2 text-[11px] font-medium whitespace-nowrap text-warning-muted">No test case</span>;
  }
  return (
    <span className="flex flex-col gap-1">
      <span className="text-xs whitespace-nowrap text-muted-foreground">
        {plural(row.caseIds.length, 'case')} · <span className="text-success-muted">{row.passed} passed</span>
      </span>
      {row.failed || row.blocked ? (
        <span className="text-xs whitespace-nowrap text-danger-muted">
          {row.failed ? `${row.failed} failed` : ''}
          {row.failed && row.blocked ? ' · ' : ''}
          {row.blocked ? `${row.blocked} blocked` : ''}
        </span>
      ) : null}
      {row.design === 'PARTIAL' ? (
        <span title="Some criteria of its items have no reviewed case" className="w-fit rounded-full border border-warning/30 px-1.5 text-[11px] text-warning-muted">
          Partial
        </span>
      ) : null}
    </span>
  );
}

function UndoOutOfScope({ projectId, requirement }: { projectId: string; requirement: RequirementDto }) {
  const update = useUpdateRequirement(projectId, requirement.specVersionId);
  return (
    <Button size="xs" variant="ghost" loading={update.isPending} onClick={() => update.mutate({ id: requirement.id, body: { status: 'REVIEWED', outOfScopeReason: null } }, { onError: (e) => toast.error(getErrorMessage(e)) })}>
      Back in scope
    </Button>
  );
}

function OutOfScopeDialog({ projectId, specId, requirement, onOpenChange }: { projectId: string; specId: string; requirement: RequirementDto | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={Boolean(requirement)} onOpenChange={onOpenChange}>
      <DialogContent className="window rounded-2xl! sm:max-w-lg">
        {requirement ? <OutOfScopeBody key={requirement.id} projectId={projectId} specId={specId} requirement={requirement} onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function OutOfScopeBody({ projectId, specId, requirement, onDone }: { projectId: string; specId: string; requirement: RequirementDto; onDone: () => void }) {
  const update = useUpdateRequirement(projectId, specId);
  const [reason, setReason] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!reason.trim()) return setError('Say why: it shows in the export.');
        update.mutate(
          { id: requirement.id, body: { status: 'OUT_OF_SCOPE', outOfScopeReason: reason.trim() } },
          { onSuccess: () => (toast.success(`${requirement.code} is out of scope`), onDone()), onError: (err) => setError(getErrorMessage(err)) },
        );
      }}
    >
      <DialogHeader>
        <DialogTitle>{requirement.code} out of scope</DialogTitle>
        <DialogDescription>{requirement.title}: intentionally left out of the plan. The reason goes in the coverage export.</DialogDescription>
      </DialogHeader>
      <Textarea aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Phase 2, agreed with the client on 12 March." autoFocus />
      {error ? <p role="alert" className="text-[13px] text-danger-muted">{error}</p> : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" loading={update.isPending}>
          Mark out of scope
        </Button>
      </div>
    </form>
  );
}
