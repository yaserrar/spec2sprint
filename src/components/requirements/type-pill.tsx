import { REQUIREMENT_TYPE_LABEL, type RequirementType } from '~/lib/ai-schemas';
import { cn } from '~/lib/utils';

const DOT: Record<RequirementType, string> = {
  FEATURE: 'bg-brand',
  BUSINESS_RULE: 'bg-warning',
  SCREEN: 'bg-info',
  NON_FUNCTIONAL: 'bg-success',
  CONSTRAINT: 'bg-subtle-foreground',
  OUT_OF_SCOPE: 'bg-danger',
};

export function TypePill({ type, className }: { type: RequirementType; className?: string }) {
  return (
    <span className={cn('inline-flex h-5 shrink-0 items-center gap-1.5 rounded-full border bg-fill px-2 text-[11px] text-muted-foreground', className)}>
      <span aria-hidden className={cn('size-1.5 rounded-full', DOT[type])} />
      {REQUIREMENT_TYPE_LABEL[type]}
    </span>
  );
}
