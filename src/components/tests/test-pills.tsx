import { TEST_KIND_LABEL, TEST_LEVEL_LABEL, TEST_MODE_LABEL, type TestKind, type TestLevel, type TestMode } from '~/lib/ai-schemas';
import { cn } from '~/lib/utils';
import { TEST_PRIORITY_LABEL, TEST_RESULT_LABEL, TEST_STATUS_LABEL, type TestPriority, type TestResult, type TestStatus } from '~/schemas/tests';

/** Small labels of a test case (test-plan spec §8.1): the words are the app's own (English) labels, never raw enums. */

const PILL = 'inline-flex h-5 shrink-0 items-center rounded-full border px-1.5 text-[11px] font-medium whitespace-nowrap';

const KIND_DOT: Record<TestKind, string> = {
  MAIN: 'bg-brand',
  EDGE: 'bg-warning',
  ERROR: 'bg-danger',
  PERMISSION: 'bg-info',
  NON_FUNCTIONAL: 'bg-success',
};

export function KindPill({ kind, className }: { kind: TestKind; className?: string }) {
  return (
    <span className={cn(PILL, 'gap-1.5 bg-fill px-2 font-normal text-muted-foreground', className)}>
      <span aria-hidden className={cn('size-1.5 rounded-full', KIND_DOT[kind])} />
      {TEST_KIND_LABEL[kind]}
    </span>
  );
}

/** Level and mode in one pill: "API · Automated". */
export function RunsPill({ level, mode, className }: { level: TestLevel; mode: TestMode; className?: string }) {
  return (
    <span className={cn(PILL, 'border-transparent bg-fill-raised px-2 font-normal text-muted-foreground', className)}>
      {TEST_LEVEL_LABEL[level]} · {TEST_MODE_LABEL[mode]}
    </span>
  );
}

export function CasePriorityPill({ priority, className }: { priority: TestPriority; className?: string }) {
  return (
    <span
      className={cn(
        PILL,
        priority === 'HIGH' ? 'border-brand-border bg-brand-subtle text-brand-muted' : priority === 'MEDIUM' ? 'border-border-strong text-muted-foreground' : 'border-dashed text-subtle-foreground',
        className,
      )}
    >
      {TEST_PRIORITY_LABEL[priority]}
    </span>
  );
}

export function CaseStatusPill({ status, className }: { status: TestStatus; className?: string }) {
  return (
    <span className={cn(PILL, status === 'REVIEWED' ? 'border-success/30 bg-success-subtle text-success-muted' : 'border-dashed border-border-strong text-muted-foreground', className)}>
      {TEST_STATUS_LABEL[status]}
    </span>
  );
}

export const RESULT_TONE: Record<TestResult, string> = {
  NOT_RUN: 'border-border-strong text-muted-foreground',
  PASSED: 'border-success/30 bg-success-subtle text-success-muted',
  FAILED: 'border-danger/30 bg-danger-subtle text-danger-muted',
  BLOCKED: 'border-warning/30 bg-warning-subtle text-warning-muted',
};

export function ResultPill({ result, className }: { result: TestResult; className?: string }) {
  return <span className={cn(PILL, RESULT_TONE[result], className)}>{TEST_RESULT_LABEL[result]}</span>;
}
