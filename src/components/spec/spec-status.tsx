import { cn } from '~/lib/utils';
import type { SpecStatus } from '~/types';

const META: Record<SpecStatus, { label: string; tone: string }> = {
  UPLOADED: { label: 'Uploaded', tone: 'border-border-strong text-muted-foreground' },
  EXTRACTING: { label: 'Reading…', tone: 'border-brand-border bg-brand-subtle text-brand-muted' },
  REVIEW: { label: 'To review', tone: 'border-warning/30 bg-warning-subtle text-warning-muted' },
  REVIEWED: { label: 'Reviewed', tone: 'border-success/30 bg-success-subtle text-success-muted' },
  FAILED: { label: 'Failed', tone: 'border-danger/25 bg-danger-subtle text-danger-muted' },
};

export function SpecStatusPill({ status, className }: { status: SpecStatus; className?: string }) {
  const m = META[status];
  return <span className={cn('inline-flex h-5 items-center rounded-full border px-2 text-[11px] font-medium', m.tone, className)}>{m.label}</span>;
}
