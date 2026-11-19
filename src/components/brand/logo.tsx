import { cn } from '~/lib/utils';

/**
 * Spec2Sprint mark: a blue squircle crossed by light slats, carrying a page
 * whose lines turn into three sprint bars of growing length.
 */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn('size-6 shrink-0', className)}>
      <defs>
        <linearGradient id="s2s-fill" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--brand-hover)" />
          <stop offset="1" stopColor="var(--brand)" />
        </linearGradient>
        <clipPath id="s2s-clip">
          <rect width="32" height="32" rx="8" />
        </clipPath>
      </defs>
      <g clipPath="url(#s2s-clip)">
        <rect width="32" height="32" fill="url(#s2s-fill)" />
        <path d="M-4 30 30 -4h5L1 30Z M6 36 40 2v5L11 36Z" fill="white" opacity="0.14" />
      </g>
      <g fill="var(--brand-foreground)">
        <rect x="8" y="9" width="7" height="2.4" rx="1.2" />
        <rect x="8" y="14.8" width="11" height="2.4" rx="1.2" />
        <rect x="8" y="20.6" width="16" height="2.4" rx="1.2" />
      </g>
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <LogoMark />
      <span className="text-[14px] font-semibold tracking-tight text-foreground">Spec2Sprint</span>
    </span>
  );
}
