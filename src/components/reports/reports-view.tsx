'use client';

import * as React from 'react';
import Link from 'next/link';
import { ArrowRight2, DocumentText, GalleryAdd, InfoCircle, Trash, Warning2 } from 'iconsax-react';
import { toast } from 'sonner';
import { StepHeader } from '~/components/project/step-header';
import { stepLabel } from '~/constants/steps';
import { EmptyState } from '~/components/shared/empty-state';
import { RelativeTime } from '~/components/shared/relative-time';
import { Button } from '~/components/ui/button';
import { Input } from '~/components/ui/input';
import { Skeleton } from '~/components/ui/skeleton';
import { useRemoveLogo, useReports, useSetAccent, useUploadLogo } from '~/hooks/data';
import { getErrorMessage } from '~/lib/api-errors';
import { formatDay } from '~/lib/format';
import { cn } from '~/lib/utils';
import type { ReportBrandingDto, ReportsOverviewDto } from '~/types';

const SWATCHES = ['#3f74f2', '#ffc940', '#22c55e', '#ef4444', '#a855f7', '#14b8a6', '#f97316', '#ec4899'];

/**
 * Step 10: a branded report for the client at the end of each sprint. A sprint
 * is ready for its report when it has ended, or when all its items are done
 * in Jira.
 */
export function ReportsView({ projectId }: { projectId: string }) {
  const reports = useReports(projectId);
  const data = reports.data;
  return (
    <div className="flex flex-col gap-5">
      <StepHeader
        step={stepLabel('reports')}
        title="Sprint reports"
        description="At the end of each sprint, a report for the client in the project’s colours: what was delivered, how to try it, what’s next. Landscape, dark, ready to send as a PDF."
      />
      {!data ? (
        <Skeleton className="h-72 rounded-2xl" />
      ) : (
        <>
          <Branding projectId={projectId} branding={data.branding} />
          <Source data={data} />
          {data.planIssue ? (
            <EmptyState icon={DocumentText} title="No sprints yet" description={data.planIssue} action={<Button asChild><Link href={`/projects/${projectId}/plan`}>Plan</Link></Button>} />
          ) : (
            <SprintList projectId={projectId} data={data} />
          )}
        </>
      )}
    </div>
  );
}

function Source({ data }: { data: ReportsOverviewDto }) {
  if (data.jiraError) {
    return (
      <p className="flex gap-2.5 rounded-xl border border-warning/30 bg-warning-subtle px-3.5 py-3 text-[13px] text-warning-muted">
        <Warning2 className="mt-0.5 size-4 shrink-0" />
        Jira couldn’t say which items are done ({data.jiraError}). Until it can, tick what was done in each report.
      </p>
    );
  }
  return (
    <p className="flex gap-2.5 text-[13px] text-muted-foreground">
      <InfoCircle className="mt-0.5 size-4 shrink-0 text-brand-muted" />
      {data.source === 'jira'
        ? 'Done comes from Jira: a sprint is ready for its report when all its items are done there, or once it has ended.'
        : 'The backlog isn’t in Jira: a sprint is ready for its report once it has ended, and you tick what was done.'}
    </p>
  );
}

function Branding({ projectId, branding }: { projectId: string; branding: ReportBrandingDto }) {
  const upload = useUploadLogo(projectId);
  const remove = useRemoveLogo(projectId);
  const setAccent = useSetAccent(projectId);
  const input = React.useRef<HTMLInputElement>(null);
  const [hex, setHex] = React.useState(branding.accentColor);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    try {
      await upload.mutateAsync(file);
      toast.success('Logo saved');
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      if (input.current) input.current.value = '';
    }
  };
  const saveAccent = async (value: string) => {
    if (!/^#[0-9a-f]{6}$/i.test(value) || value.toLowerCase() === branding.accentColor) return;
    try {
      await setAccent.mutateAsync(value.toLowerCase());
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  return (
    <section className="grid gap-5 rounded-2xl border bg-fill-faint p-5 md:grid-cols-[minmax(0,260px)_minmax(0,1fr)]">
      <div className="relative flex h-36 flex-col justify-between overflow-hidden rounded-xl border border-white/10 bg-[#08090b] p-4 text-white" aria-label="How the reports look">
        <span aria-hidden className="pointer-events-none absolute inset-0" style={{ background: `radial-gradient(80% 90% at 100% 0%, ${branding.accentColor}55, transparent 70%)` }} />
        <div className="relative flex items-center justify-between gap-2">
          {branding.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- a local, user-uploaded image
            <img src={branding.logoUrl} alt={branding.name} className="max-h-7 max-w-36 object-contain" />
          ) : (
            <span className="flex items-center gap-2 text-sm font-semibold">
              <span className="grid size-6 place-items-center rounded-md text-xs font-bold" style={{ background: branding.accentColor }}>
                {branding.name.charAt(0).toUpperCase()}
              </span>
              {branding.name}
            </span>
          )}
          <span className="rounded-full border px-2 py-0.5 font-mono text-[9px] tracking-widest" style={{ borderColor: `${branding.accentColor}80`, color: branding.accentColor }}>
            REPORT
          </span>
        </div>
        <div className="relative">
          <p className="font-mono text-[10px] tracking-widest" style={{ color: branding.accentColor }}>
            SPRINT 04
          </p>
          <p className="text-lg font-semibold tracking-tight">Sprint report</p>
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-[15px] tracking-tight">Branding</h2>
          <p className="text-[13px] text-muted-foreground">The project’s logo and colour on every report. Without a logo, the project’s name is used.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="sr-only" aria-label="Logo file" onChange={(e) => pick(e.target.files?.[0])} />
          <Button variant="outline" onClick={() => input.current?.click()} loading={upload.isPending}>
            <GalleryAdd className="size-4" />
            {branding.logoUrl ? 'Replace the logo' : 'Add a logo'}
          </Button>
          {branding.logoUrl ? (
            <Button variant="ghost" onClick={() => remove.mutate(undefined, { onError: (e) => toast.error(getErrorMessage(e)) })} loading={remove.isPending}>
              <Trash className="size-4" />
              Remove
            </Button>
          ) : null}
          <span className="text-xs text-subtle-foreground">PNG, JPG, WebP or SVG, 2 MB at most. A light logo reads best on the dark pages.</span>
        </div>
        <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Accent colour">
          {SWATCHES.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={branding.accentColor === c}
              aria-label={c}
              onClick={() => {
                setHex(c);
                void saveAccent(c);
              }}
              className={cn('size-7 rounded-full border-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/50', branding.accentColor === c ? 'border-foreground' : 'border-transparent')}
              style={{ background: c }}
            />
          ))}
          <Input aria-label="Accent colour (hex)" value={hex} onChange={(e) => setHex(e.target.value)} onBlur={() => saveAccent(hex)} onKeyDown={(e) => e.key === 'Enter' && saveAccent(hex)} className="h-8 w-28 font-mono text-xs" />
        </div>
      </div>
    </section>
  );
}

const STATE = {
  upcoming: { label: 'Upcoming', tone: 'text-subtle-foreground border-border' },
  active: { label: 'In progress', tone: 'text-brand-muted border-brand/30 bg-brand-subtle' },
  ended: { label: 'Ended', tone: 'text-muted-foreground border-border-strong' },
} as const;

function SprintList({ projectId, data }: { projectId: string; data: ReportsOverviewDto }) {
  return (
    <ul className="flex flex-col divide-y rounded-2xl border bg-fill-faint" aria-label="Sprints">
      {data.sprints.map((s) => {
        const allDone = s.doneItems !== null && s.doneItems === s.items && s.items > 0;
        return (
          <li key={s.index} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5">
            <div className="flex min-w-0 flex-1 basis-64 flex-col gap-0.5">
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs text-brand-muted">Sprint {s.number}</span>
                <span className="truncate text-[13.5px] text-foreground">{s.name || `Sprint ${s.number}`}</span>
              </div>
              <span className="text-xs text-subtle-foreground">
                {formatDay(s.start, 'd MMM')} → {formatDay(s.end, 'd MMM')} · {s.items} items · {s.points} pts
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {allDone ? (
                <span className="rounded-full border border-success/30 bg-success-subtle px-2 py-0.5 text-success-muted">All done in Jira</span>
              ) : (
                <span className={cn('rounded-full border px-2 py-0.5', STATE[s.state].tone)}>{STATE[s.state].label}</span>
              )}
              {s.doneItems !== null && !allDone ? (
                <span className="text-subtle-foreground">
                  {s.doneItems}/{s.items} done
                </span>
              ) : null}
            </div>
            <div className="flex w-full items-center justify-end gap-3 sm:w-auto">
              {s.report?.generatedAt ? (
                <span className="text-xs text-subtle-foreground">
                  PDF <RelativeTime date={s.report.generatedAt} />
                </span>
              ) : s.report ? (
                <span className="text-xs text-subtle-foreground">Draft</span>
              ) : null}
              {s.state === 'upcoming' ? (
                <Button variant="ghost" size="sm" disabled>
                  Not started
                </Button>
              ) : (
                <Button variant={s.ready && !s.report?.generatedAt ? 'default' : 'outline'} size="sm" asChild>
                  <Link href={`/projects/${projectId}/reports/${s.index}`}>
                    {s.report ? 'Open the report' : s.ready ? 'Write the report' : 'Start the report'}
                    <ArrowRight2 className="size-3.5" />
                  </Link>
                </Button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
