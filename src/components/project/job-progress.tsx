'use client';

import { Danger, MagicStar } from 'iconsax-react';
import { Button } from '~/components/ui/button';
import { Spinner } from '~/components/ui/spinner';
import { isRunning } from '~/hooks/data';
import { cn } from '~/lib/utils';
import type { JobDto } from '~/types';

/**
 * An AI step in progress (what it's doing, a bar when it has several parts),
 * or its error with a retry. Renders nothing once it has succeeded.
 */
export function JobProgress({ job, onRetry, retrying, label, className }: { job: JobDto | null; onRetry?: () => void; retrying?: boolean; label: string; className?: string }) {
  if (!job || job.status === 'SUCCEEDED') return null;
  if (job.status === 'FAILED') {
    return (
      <div role="alert" className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-danger/25 bg-danger-subtle px-3.5 py-3 text-[13px] text-danger-muted', className)}>
        <Danger className="size-4 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="font-medium">{label} failed.</span> {job.error}
        </span>
        {onRetry ? (
          <Button size="xs" variant="outline" onClick={onRetry} loading={retrying}>
            Try again
          </Button>
        ) : null}
      </div>
    );
  }
  const ratio = job.total ? Math.min(1, job.done / job.total) : null;
  return (
    <div role="status" aria-live="polite" className={cn('flex flex-col gap-2.5 rounded-xl border border-brand-border bg-brand-subtle/50 px-3.5 py-3', className)}>
      <div className="flex items-center gap-2.5 text-[13px]">
        {isRunning(job) ? <Spinner className="size-4 text-brand" /> : <MagicStar className="size-4 text-brand" />}
        <span className="font-medium text-foreground">{label}</span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{job.step}</span>
        {ratio !== null && job.total > 1 ? (
          <span className="shrink-0 font-mono text-xs text-subtle-foreground">
            {job.done}/{job.total}
          </span>
        ) : null}
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-fill-raised">
        <div
          className={cn('h-full rounded-full bg-brand transition-[width] duration-500', ratio === null && 'w-1/3 animate-[s2s-indeterminate_1.4s_ease-in-out_infinite]')}
          style={ratio !== null ? { width: `${Math.max(6, ratio * 100)}%` } : undefined}
        />
      </div>
    </div>
  );
}
