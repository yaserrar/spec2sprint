import type { Priority } from '~/lib/ai-schemas';
import { cn } from '~/lib/utils';

export const PRIORITY_LABEL: Record<Priority, string> = { MUST: 'Must', SHOULD: 'Should', COULD: 'Could' };

export function PriorityPill({ priority, className }: { priority: Priority; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex h-5 shrink-0 items-center rounded-full border px-1.5 text-[11px] font-medium',
        priority === 'MUST' ? 'border-brand-border bg-brand-subtle text-brand-muted' : priority === 'SHOULD' ? 'border-border-strong text-muted-foreground' : 'border-dashed text-subtle-foreground',
        className,
      )}
    >
      {PRIORITY_LABEL[priority]}
    </span>
  );
}

export function RolePill({ role, className }: { role: string; className?: string }) {
  return <span className={cn('inline-flex h-5 shrink-0 items-center rounded-full bg-fill-raised px-2 text-[11px] text-muted-foreground', className)}>{role}</span>;
}

export function PointsBadge({ points, className }: { points: number; className?: string }) {
  return (
    <span aria-label={`${points} points`} className={cn('inline-flex size-6 shrink-0 items-center justify-center rounded-md border bg-fill font-mono text-xs tabular-nums text-foreground', className)}>
      {points}
    </span>
  );
}
