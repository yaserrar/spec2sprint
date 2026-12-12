'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight2, ClipboardTick, Danger, MagicStar, Repeat, TickCircle } from 'iconsax-react';
import { toast } from 'sonner';
import { JobProgress } from '~/components/project/job-progress';
import { StepHeader } from '~/components/project/step-header';
import { stepLabel } from '~/constants/steps';
import { confirm } from '~/components/shared/confirm-dialog';
import { CopyButton } from '~/components/shared/copy-button';
import { EmptyState } from '~/components/shared/empty-state';
import { Button } from '~/components/ui/button';
import { Skeleton } from '~/components/ui/skeleton';
import { Switch } from '~/components/ui/switch';
import { Textarea } from '~/components/ui/textarea';
import { isRunning, useApplyChanges, useChanges, useJob, usePrepareChanges, useProject, useSpecs } from '~/hooks/data';
import type { ChangeKind } from '~/lib/spec-diff';
import { getErrorMessage } from '~/lib/api-errors';
import { formatDay, formatMoney, percent, plural } from '~/lib/format';
import { SCOPE_GROWTH_RATIO } from '~/lib/risk/signals';
import { cn } from '~/lib/utils';
import type { ChangeImpactDto, ChangeRowDto } from '~/types';
import { PointsBadge, PriorityPill } from '~/components/backlog/pills';

const KIND: Record<ChangeKind, { label: string; tone: string }> = {
  ADDED: { label: 'Added', tone: 'border-success/30 bg-success-subtle text-success-muted' },
  CHANGED: { label: 'Changed', tone: 'border-warning/30 bg-warning-subtle text-warning-muted' },
  REMOVED: { label: 'Removed', tone: 'border-danger/25 bg-danger-subtle text-danger-muted' },
  UNCHANGED: { label: 'Same', tone: 'border-border-strong text-subtle-foreground' },
};

/**
 * Step 11 (spec §3.8): the client sent a new version of the spec. What
 * changed, which items it touches, and what it costs in points, weeks and
 * money: the base of a change request. Nothing changes in the backlog until
 * "Apply".
 */
export function ChangesView({ projectId }: { projectId: string }) {
  const specs = useSpecs(projectId);
  const versions = specs.data ?? [];
  const active = versions.find((v) => v.isActive);
  const pending = versions.find((v) => !v.isActive && !v.appliedAt && active && v.version > active.version);
  const lastApplied = versions.find((v) => v.appliedAt);
  const target = pending ?? lastApplied ?? null;

  if (specs.isPending) return <Skeleton className="h-96 rounded-2xl" />;

  const header = <StepHeader step={stepLabel('changes')} title="Spec changes" description="When the client sends a new version of the spec: what changed, which items it touches, and the impact in points, weeks and cost." />;
  if (!active || !target) {
    return (
      <>
        {header}
        <EmptyState
          icon={Repeat}
          title={active ? 'No new version yet' : 'No reviewed spec yet'}
          description={active ? 'When the client sends version 2, upload it in the Spec step. After its review, the comparison shows here.' : 'Review the first version of the spec first.'}
          action={
            <Button asChild>
              <Link href={`/projects/${projectId}/spec`}>Spec</Link>
            </Button>
          }
        />
      </>
    );
  }
  if (target.status !== 'REVIEWED') {
    return (
      <>
        {header}
        <EmptyState
          icon={Repeat}
          title={`Version ${target.version} isn’t reviewed yet`}
          description={target.status === 'EXTRACTING' ? 'Claude is reading it. Then check its requirements, so the comparison is reliable.' : 'Check its requirements first, so the comparison is reliable.'}
          action={
            <Button asChild>
              <Link href={`/projects/${projectId}/requirements?spec=${target.id}`}>Review version {target.version}</Link>
            </Button>
          }
        />
      </>
    );
  }
  return (
    <>
      {header}
      <ChangesBody projectId={projectId} specId={target.id} />
    </>
  );
}

function ChangesBody({ projectId, specId }: { projectId: string; specId: string }) {
  const router = useRouter();
  const project = useProject(projectId);
  const changes = useChanges(specId);
  const job = useJob(projectId, 'CHANGE_IMPACT');
  const prepare = usePrepareChanges(projectId, specId);
  const apply = useApplyChanges(projectId, specId);
  const [showSame, setShowSame] = React.useState(false);
  const data = changes.data;
  if (changes.error) return <EmptyState title="The comparison could not be loaded" description={getErrorMessage(changes.error)} />;
  if (!data) return <Skeleton className="h-96 rounded-2xl" />;

  const rows = data.rows.filter((r) => showSame || r.kind !== 'UNCHANGED');
  const preparing = isRunning(job);
  const currency = project.data?.currency ?? 'EUR';

  return (
    <div className="flex flex-col gap-5">
      {data.applied ? (
        <p className="flex gap-2.5 rounded-xl border border-success/25 bg-success-subtle px-3.5 py-3 text-[13px] text-success-muted">
          <TickCircle className="mt-0.5 size-4 shrink-0" />
          Version {data.to.version} is applied: the backlog is linked to it. Items it touched are marked “to check” in the backlog, their test cases in the test plan, and risks citing a changed requirement in the risk map.
        </p>
      ) : null}

      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {(['ADDED', 'CHANGED', 'REMOVED', 'UNCHANGED'] as ChangeKind[]).map((k) => (
          <div key={k} className="flex flex-col gap-1 rounded-xl border bg-fill-faint px-4 py-3">
            <dt className="text-xs text-subtle-foreground">{KIND[k].label}</dt>
            <dd className="font-mono text-lg tabular-nums text-foreground">{data.counts[k]}</dd>
          </div>
        ))}
      </dl>
      <p className="text-[13px] text-muted-foreground">
        Version {data.from.version} ({data.from.fileName}) → version {data.to.version} ({data.to.fileName}). Matched by code first, then by text.
      </p>

      <section aria-label="Requirements" className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-[15px] tracking-tight">What changed</h2>
          <label className="flex items-center gap-2 text-[13px] text-muted-foreground">
            Show unchanged
            <Switch checked={showSame} onCheckedChange={setShowSame} />
          </label>
        </div>
        <ul className="flex flex-col divide-y overflow-hidden rounded-xl border bg-fill-faint">
          {rows.map((row, i) => (
            <ChangeRow key={i} row={row} data={data} />
          ))}
          {!rows.length ? <li className="px-4 py-6 text-center text-[13px] text-subtle-foreground">Nothing changed.</li> : null}
        </ul>
      </section>

      {!data.applied ? (
        <section aria-label="Impact" className="flex flex-col gap-4 rounded-2xl border border-brand-border bg-fill-faint p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex flex-col gap-1">
              <h2 className="text-[15px] tracking-tight">Impact</h2>
              <p className="max-w-2xl text-[13px] text-muted-foreground">Claude drafts items for the added requirements and estimates the touched ones again. The planner then gives the new end date.</p>
            </div>
            <Button variant={data.prepared ? 'outline' : 'default'} loading={prepare.isPending} disabled={preparing} onClick={() => prepare.mutate(undefined, { onError: (e) => toast.error(getErrorMessage(e)) })}>
              <MagicStar className="size-4" />
              {data.prepared ? 'Prepare again' : 'Prepare the changes'}
            </Button>
          </div>
          <JobProgress job={job} label="Preparing the changes" />
          {data.prepared ? (
            <Prepared data={data} currency={currency} />
          ) : null}
          {data.prepared ? (
            <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
              <p className="mr-auto text-[13px] text-muted-foreground">Applying links the backlog to version {data.to.version}: new items are added, touched ones flagged, the plan updates.</p>
              <Button
                loading={apply.isPending}
                onClick={async () => {
                  const ok = await confirm({
                    title: `Apply version ${data.to.version}?`,
                    description: `${plural(data.prepared!.drafts.length, 'new item')}, ${plural(data.prepared!.reestimates.length, 'new estimate')}, ${plural(data.prepared!.descopeItemIds.length, 'item')} descoped; ${plural(data.prepared!.testCasesToReview, 'test case')} and ${plural(data.prepared!.risksToReview, 'risk')} flagged to review. Version ${data.to.version} becomes the reference.`,
                    confirmLabel: 'Apply the changes',
                  });
                  if (ok) apply.mutate(undefined, { onSuccess: () => (toast.success(`Version ${data.to.version} applied`), router.push(`/projects/${projectId}/backlog`)) });
                }}
              >
                Apply the changes
                <ArrowRight2 className="size-4" />
              </Button>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

function ChangeRow({ row, data }: { row: ChangeRowDto; data: ChangeImpactDto }) {
  const r = row.after ?? row.before!;
  return (
    <li className="flex flex-col gap-2 px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn('inline-flex h-5 items-center rounded-full border px-2 text-[11px] font-medium', KIND[row.kind].tone)}>{KIND[row.kind].label}</span>
        <span className="font-mono text-xs text-brand-muted">{row.before && row.after && row.before.code !== row.after.code ? `${row.before.code} → ${row.after.code}` : r.code}</span>
        <span className="text-[13.5px] text-foreground">{r.title}</span>
        <span className="text-xs text-subtle-foreground">{r.module}</span>
      </div>
      {row.diff ? (
        <p className="text-[13px] leading-relaxed text-muted-foreground">
          {row.diff.map((part, i) =>
            part.type === 'same' ? (
              <span key={i}>{part.text}</span>
            ) : part.type === 'del' ? (
              <del key={i} className="rounded-[3px] bg-danger-subtle px-0.5 text-danger-muted">
                {part.text}
              </del>
            ) : (
              <ins key={i} className="rounded-[3px] bg-success-subtle px-0.5 text-success-muted no-underline">
                {part.text}
              </ins>
            ),
          )}
        </p>
      ) : row.kind !== 'UNCHANGED' ? (
        <p className={cn('text-[13px] leading-relaxed', row.kind === 'REMOVED' ? 'text-subtle-foreground line-through' : 'text-muted-foreground')}>{r.text}</p>
      ) : null}
      {row.impactedItemIds.length ? (
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          Touches:
          {row.impactedItemIds.map((id) => {
            const item = data.items[id];
            return (
              <span key={id} className="rounded-md bg-fill-raised px-2 py-0.5">
                {item?.title ?? 'Item'} <span className="font-mono text-subtle-foreground">{item?.points}</span>
                {item?.tests && !data.applied ? <span className="text-warning-muted"> + {plural(item.tests, 'test case')} to review</span> : null}
              </span>
            );
          })}
        </p>
      ) : null}
    </li>
  );
}

function Prepared({ data, currency }: { data: ChangeImpactDto; currency: string }) {
  const p = data.prepared!;
  const d = p.delta;
  const sign = (n: number) => (n > 0 ? `+${n}` : String(n));
  return (
    <div className="flex flex-col gap-5">
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Delta label="Scope" value={`${sign(d.net)} pt`} hint={`${d.pointsAdded} added, ${d.pointsRemoved} removed, ${sign(d.pointsChanged)} re-estimated`} />
        <Delta
          label="End date"
          value={d.endAfter ? formatDay(d.endAfter, 'd MMM yy') : '—'}
          hint={d.endBefore && d.endAfter ? (d.endAfter === d.endBefore ? 'unchanged' : `was ${formatDay(d.endBefore, 'd MMM yy')}${d.weeks ? ` (${sign(d.weeks)} wk)` : ''}`) : 'describe the team to know'}
        />
        <Delta label="Effort" value={d.personDays !== null ? `${sign(d.personDays)} days` : '—'} hint="person-days" />
        <Delta label="Cost" value={d.cost !== null ? `${d.cost > 0 ? '+' : ''}${formatMoney(d.cost, currency)}` : '—'} hint={d.cost !== null ? 'at the project’s day rate' : 'set a day rate on the project'} />
      </dl>

      <ToReview p={p} version={data.to.version} />

      {p.drafts.length ? (
        <div className="flex flex-col gap-2">
          <h3 className="text-[13.5px] font-medium text-foreground">New items</h3>
          <ul className="flex flex-col divide-y overflow-hidden rounded-xl border">
            {p.drafts.map((i) => (
              <li key={i.key} className="flex items-center gap-3 px-3 py-2">
                <PointsBadge points={i.points} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[13px] text-foreground">{i.title}</span>
                  <span className="truncate text-[11.5px] text-subtle-foreground">
                    {i.epicTitle} · {i.role} · <span className="font-mono">{i.covers.join(' ')}</span>
                  </span>
                </span>
                <PriorityPill priority={i.priority} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {p.reestimates.length ? (
        <div className="flex flex-col gap-2">
          <h3 className="text-[13.5px] font-medium text-foreground">New estimates</h3>
          <ul className="flex flex-col divide-y overflow-hidden rounded-xl border">
            {p.reestimates.map((r) => (
              <li key={r.itemId} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-[13px]">
                <span className="font-mono text-subtle-foreground">
                  {r.before} → <span className="text-foreground">{r.after}</span>
                </span>
                <span className="text-foreground">{r.title}</span>
                <span className="text-muted-foreground">{r.rationale}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {p.descopeItemIds.length ? (
        <p className="text-[13px] text-muted-foreground">
          Descoped (every requirement they covered was removed): {p.descopeItemIds.map((id) => data.items[id]?.title).join(', ')}
        </p>
      ) : null}

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13.5px] font-medium text-foreground">Summary for the client</h3>
          <CopyButton value={p.summary} label="Copy the summary" showLabel size="sm" variant="outline" toastMessage="Summary copied" />
        </div>
        <Textarea readOnly value={p.summary} aria-label="Summary for the client" className="min-h-64 font-mono text-[12.5px] leading-relaxed" />
      </div>
    </div>
  );
}

/**
 * What applying flags beyond the backlog (test-plan spec §3.9): the test cases
 * of the items it touches, the risks citing a changed or removed requirement,
 * and the scope growth the risk map's `SCOPE_GROWTH` signal will read.
 */
function ToReview({ p, version }: { p: NonNullable<ChangeImpactDto['prepared']>; version: number }) {
  const g = p.scopeGrowth;
  const signals = g.cumulativeShare !== null && g.cumulativeShare >= SCOPE_GROWTH_RATIO;
  const sign = (n: number) => (n > 0 ? `+${n}` : String(n));
  return (
    <ul className="flex flex-col divide-y overflow-hidden rounded-xl border text-[13px]" aria-label="To review after applying">
      <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5">
        <ClipboardTick className="size-4 shrink-0 text-brand-muted" />
        <span className="text-foreground">Test cases to review: {p.testCasesToReview}</span>
        <span className="text-subtle-foreground">{p.testCasesToReview ? 'cases of the touched items, flagged in the test plan' : 'no case of a touched item'}</span>
      </li>
      <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5">
        <Danger className="size-4 shrink-0 text-brand-muted" />
        <span className="text-foreground">Risks to review: {p.risksToReview}</span>
        <span className="text-subtle-foreground">{p.risksToReview ? `they cite a changed or removed requirement; their codes follow version ${version}` : 'no risk cites a changed or removed requirement'}</span>
      </li>
      <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5">
        <Repeat className="size-4 shrink-0 text-brand-muted" />
        <span className="text-foreground">
          Scope growth: {sign(g.net)} pt{g.share !== null ? ` (${sign(Math.round(g.share * 100))}% of ${g.pointsBefore} pt)` : ''}
        </span>
        <span className={cn(signals ? 'text-warning-muted' : 'text-subtle-foreground')}>
          {g.cumulativeShare === null
            ? 'no points to compare with'
            : signals
              ? `${percent(g.cumulativeShare)} across the applied versions: the risk map will flag scope growth`
              : `${percent(g.cumulativeShare)} across the applied versions, under the ${percent(SCOPE_GROWTH_RATIO)} the risk map flags`}
        </span>
      </li>
    </ul>
  );
}

function Delta({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl border bg-fill px-4 py-3">
      <dt className="text-xs text-subtle-foreground">{label}</dt>
      <dd className="font-mono text-lg tabular-nums text-foreground">{value}</dd>
      <dd className="text-xs text-subtle-foreground">{hint}</dd>
    </div>
  );
}
