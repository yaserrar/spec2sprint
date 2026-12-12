import * as React from 'react';
import { ArrowDown, ArrowUp, Cpu, Edit2, MagicStar, Minus } from 'iconsax-react';
import { formatOwner } from '~/lib/risk/risk-labels';
import { cn } from '~/lib/utils';
import { RISK_LEVEL_LABEL, RISK_SOURCE_LABEL, RISK_STATUS_LABEL, type RiskLevel, type RiskSource, type RiskStatus } from '~/schemas/risks';
import type { RiskTrend } from '~/types';

/**
 * Small pieces shared by the risk map page (test-plan spec §8.2). Colours come
 * from the `--risk-*` tokens; the level is always written, never only coloured.
 */

/** Static class names per level (Tailwind only sees whole strings). */
export const LEVEL_TONE: Record<RiskLevel, { swatch: string; cell: string; ring: string }> = {
  LOW: { swatch: 'bg-risk-low', cell: 'bg-risk-low/12 hover:bg-risk-low/20', ring: 'border-risk-low/45' },
  MODERATE: { swatch: 'bg-risk-moderate', cell: 'bg-risk-moderate/14 hover:bg-risk-moderate/24', ring: 'border-risk-moderate/50' },
  HIGH: { swatch: 'bg-risk-high', cell: 'bg-risk-high/14 hover:bg-risk-high/24', ring: 'border-risk-high/50' },
  CRITICAL: { swatch: 'bg-risk-critical', cell: 'bg-risk-critical/14 hover:bg-risk-critical/24', ring: 'border-risk-critical/50' },
};

export function LevelPill({ level, className }: { level: RiskLevel; className?: string }) {
  return (
    <span className={cn('inline-flex h-5 shrink-0 items-center gap-1.5 rounded-full border px-2 text-[11px] font-medium text-foreground', LEVEL_TONE[level].ring, className)}>
      <span aria-hidden className={cn('size-2 rounded-full', LEVEL_TONE[level].swatch)} />
      {RISK_LEVEL_LABEL[level]}
    </span>
  );
}

const STATUS_TONE: Record<RiskStatus, string> = {
  DRAFT: 'border-dashed text-subtle-foreground',
  OPEN: 'border-border-strong text-muted-foreground',
  MITIGATING: 'border-brand-border bg-brand-subtle text-brand-muted',
  OCCURRED: 'border-danger/30 bg-danger-subtle text-danger-muted',
  CLOSED: 'border-success/30 bg-success-subtle text-success-muted',
};

export function StatusPill({ status, className }: { status: RiskStatus; className?: string }) {
  return <span className={cn('inline-flex h-5 shrink-0 items-center rounded-full border px-2 text-[11px]', STATUS_TONE[status], className)}>{RISK_STATUS_LABEL[status]}</span>;
}

const SOURCE_ICON = { COMPUTED: Cpu, AI: MagicStar, MANUAL: Edit2 } as const;

/** Where the risk comes from: computed by code, drafted by Claude, or written by hand. */
export function SourceIcon({ source, className }: { source: RiskSource; className?: string }) {
  const Icon = SOURCE_ICON[source];
  return (
    <span title={RISK_SOURCE_LABEL[source]} className={cn('relative inline-flex shrink-0 items-center text-subtle-foreground', className)}>
      <Icon aria-hidden className="size-3.5" />
      <span className="sr-only">{RISK_SOURCE_LABEL[source]}</span>
    </span>
  );
}

const TREND_TEXT: Record<RiskTrend, string> = { NEW: 'New since the last snapshot', UP: 'Up since the last snapshot', DOWN: 'Down since the last snapshot', STABLE: 'Stable since the last snapshot', CLOSED: 'Closed since the last snapshot', OCCURRED: 'Occurred since the last snapshot' };

/** The move since the latest snapshot: an arrow, or a word for new, closed and occurred. */
export function TrendMark({ trend }: { trend: RiskTrend | undefined }) {
  if (!trend) return null;
  const label = TREND_TEXT[trend];
  if (trend === 'UP' || trend === 'DOWN' || trend === 'STABLE') {
    const Icon = trend === 'UP' ? ArrowUp : trend === 'DOWN' ? ArrowDown : Minus;
    return (
      <span title={label} className={cn('relative inline-flex shrink-0 items-center', trend === 'UP' ? 'text-danger-muted' : trend === 'DOWN' ? 'text-success-muted' : 'text-subtle-foreground')}>
        <Icon aria-hidden className="size-3.5" />
        <span className="sr-only">{label}</span>
      </span>
    );
  }
  return (
    <span title={label} className="shrink-0 text-[11px] text-muted-foreground">
      {trend === 'NEW' ? 'new' : trend === 'CLOSED' ? 'closed' : 'occurred'}
    </span>
  );
}

/** The porteur in the app's words: "Backend developer (Karim B.)", "Project lead". */
export const ownerText = (owner: string, ownerName: string) => formatOwner(owner, ownerName, 'en');

/** Today as a calendar day (`yyyy-mm-dd`), in the user's time zone: the default COPIL date. */
export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Saves a file the API returned (the client document PDF). */
export function saveFile({ blob, fileName }: { blob: Blob; fileName: string }) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Focus handling for the sheets and dialogs of this page, which open from
 * state rather than from a Radix trigger: Radix gives focus back only to its
 * own trigger (else to the body), so keyboard users would lose their place.
 * This gives it back to the control that opened it, when it's still there.
 * `focusFirst: false` focuses the panel itself instead of its first field, so
 * opening an existing risk doesn't select its title, ready to be typed over.
 */
export function useReturnFocus({ focusFirst = true }: { focusFirst?: boolean } = {}) {
  const opener = React.useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus: (event: Event) => {
      opener.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
      if (focusFirst) return;
      event.preventDefault();
      if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
    },
    onCloseAutoFocus: (event: Event) => {
      const el = opener.current;
      opener.current = null;
      if (!el?.isConnected) return;
      event.preventDefault();
      el.focus();
    },
  };
}
