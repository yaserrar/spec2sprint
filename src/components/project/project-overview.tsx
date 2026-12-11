'use client';

import Link from 'next/link';
import { ArrowRight2, TickCircle } from 'iconsax-react';
import { Button } from '~/components/ui/button';
import { Skeleton } from '~/components/ui/skeleton';
import { STEPS, nextStep } from '~/constants/steps';
import { useProject } from '~/hooks/data';
import { formatDay } from '~/lib/format';
import { cn } from '~/lib/utils';
import { StepHeader } from './step-header';

/** Where the project stands: the numbers, and each step with what to do next. */
export function ProjectOverview({ projectId }: { projectId: string }) {
  const project = useProject(projectId);
  const p = project.data;
  if (!p) return <Skeleton className="h-96 rounded-2xl" />;
  const next = nextStep(p);
  return (
    <div className="flex flex-col gap-6">
      <StepHeader
        step="Overview"
        title={p.name}
        description={p.context || (p.clientName ? `For ${p.clientName}.` : undefined)}
        actions={
          next ? (
            <Button asChild>
              <Link href={`/projects/${p.id}/${next.path}`}>
                {next.hint}
                <ArrowRight2 className="size-4" />
              </Link>
            </Button>
          ) : null
        }
      />
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[
          ['Spec', p.activeSpec ? `v${p.activeSpec.version} · ${p.activeSpec.pageCount} p.` : '—'],
          ['Requirements', p.stats.requirements || '—'],
          ['Items', p.stats.items || '—'],
          ['Points', p.stats.points || '—'],
          ['End date', p.stats.endDate ? formatDay(p.stats.endDate) : '—'],
        ].map(([label, value]) => (
          <div key={label as string} className="flex flex-col gap-1 rounded-xl border bg-fill-faint px-4 py-3">
            <dt className="text-xs text-subtle-foreground">{label}</dt>
            <dd className="font-mono text-lg tabular-nums text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      <ol className="flex flex-col divide-y overflow-hidden rounded-2xl border bg-fill-faint">
        {STEPS.map((step, n) => {
          const state = p.steps[step.key];
          return (
            <li key={step.key}>
              <Link href={`/projects/${p.id}/${step.path}`} className="flex items-center gap-4 px-4 py-3.5 outline-none hover:bg-fill focus-visible:bg-fill">
                <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-full border font-mono text-xs', state === 'done' ? 'border-brand-border bg-brand-subtle text-brand' : state === 'attention' ? 'border-warning/30 bg-warning-subtle text-warning-muted' : 'text-subtle-foreground')}>
                  {state === 'done' ? <TickCircle className="size-4" /> : n + 1}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-[14px] font-medium text-foreground">{step.label}</span>
                  <span className="truncate text-[13px] text-muted-foreground">{step.hint}</span>
                </span>
                <span className={cn('shrink-0 text-xs', state === 'ready' ? 'text-brand-muted' : state === 'attention' ? 'text-warning-muted' : 'text-subtle-foreground')}>
                  {state === 'done' ? 'Done' : state === 'ready' ? (step.optional ? 'Optional' : 'Next') : state === 'attention' ? 'Needs you' : 'Later'}
                </span>
                <ArrowRight2 className="size-4 shrink-0 text-subtle-foreground" />
              </Link>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
