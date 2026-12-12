'use client';

import * as React from 'react';
import { format } from 'date-fns';
import { Add, CloseCircle, Warning2 } from 'iconsax-react';
import { EmptyState } from '~/components/shared/empty-state';
import { Button } from '~/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select';
import { RISK_CATEGORIES, RISK_CATEGORY_LABEL } from '~/lib/ai-schemas';
import { CLIENT_OWNER } from '~/lib/risk/risk-labels';
import { cn } from '~/lib/utils';
import { RISK_LEVEL_LABEL, RISK_LEVELS, RISK_SOURCE_LABEL, RISK_SOURCES, RISK_STATUS_LABEL, RISK_STATUSES } from '~/schemas/risks';
import type { RiskDto, RiskTrend } from '~/types';
import type { CellCodes } from './heat-map';
import { LevelPill, ownerText, SourceIcon, StatusPill, TrendMark } from './risk-ui';

const ALL = '__all__';

type Filters = { level: string; category: string; owner: string; status: string; source: string; review: boolean };
const NO_FILTERS: Filters = { level: ALL, category: ALL, owner: ALL, status: ALL, source: ALL, review: false };

function matches(r: RiskDto, f: Filters, cell: CellCodes | null) {
  if (cell && !cell.codes.includes(r.code)) return false;
  if (f.level !== ALL && r.level !== f.level) return false;
  if (f.category !== ALL && r.category !== f.category) return false;
  if (f.owner !== ALL && r.owner !== f.owner) return false;
  if (f.status !== ALL && r.status !== f.status) return false;
  if (f.source !== ALL && r.source !== f.source) return false;
  if (f.review && !r.needsReview) return false;
  return true;
}

/**
 * The register (test-plan spec §8.2): every risk, most critical first (the
 * API sorts them), with its level, porteur, status, trend since the last
 * snapshot, actions and last review. A row opens the risk sheet.
 */
export function RiskRegister({
  risks,
  trend,
  cell,
  onClearCell,
  onOpen,
  onAdd,
}: {
  risks: RiskDto[];
  trend: Record<string, RiskTrend>;
  /** The heat map cell filtered on, with its codes as they are now. */
  cell: CellCodes | null;
  onClearCell: () => void;
  onOpen: (risk: RiskDto) => void;
  onAdd: () => void;
}) {
  const [filters, setFilters] = React.useState<Filters>(NO_FILTERS);
  const set = <K extends keyof Filters>(key: K, value: Filters[K]) => setFilters((f) => ({ ...f, [key]: value }));
  const owners = [...new Set(risks.map((r) => r.owner))].sort();
  const shown = risks.filter((r) => matches(r, filters, cell));
  const filtering = Boolean(cell) || JSON.stringify(filters) !== JSON.stringify(NO_FILTERS);

  return (
    <section aria-labelledby="register-title" className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="register-title" className="text-[14.5px] font-medium tracking-tight text-foreground">
          Register <span className="font-mono text-xs font-normal text-subtle-foreground">{filtering ? `${shown.length} of ${risks.length}` : risks.length}</span>
        </h2>
        <Button size="sm" variant="outline" onClick={onAdd}>
          <Add className="size-4" />
          Add a risk
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <FilterSelect label="Level" value={filters.level} onChange={(v) => set('level', v)} options={RISK_LEVELS.map((l) => [l, RISK_LEVEL_LABEL[l]])} />
        <FilterSelect label="Category" value={filters.category} onChange={(v) => set('category', v)} options={RISK_CATEGORIES.map((c) => [c, RISK_CATEGORY_LABEL[c]])} />
        <FilterSelect label="Owner" value={filters.owner} onChange={(v) => set('owner', v)} options={owners.map((o) => [o, ownerText(o, '')])} />
        <FilterSelect label="Status" value={filters.status} onChange={(v) => set('status', v)} options={RISK_STATUSES.map((s) => [s, RISK_STATUS_LABEL[s]])} />
        <FilterSelect label="Source" value={filters.source} onChange={(v) => set('source', v)} options={RISK_SOURCES.map((s) => [s, RISK_SOURCE_LABEL[s]])} />
        <button
          type="button"
          aria-pressed={filters.review}
          onClick={() => set('review', !filters.review)}
          className={cn('h-9 rounded-md border px-3 text-[13px] outline-none focus-visible:ring-3 focus-visible:ring-ring/50', filters.review ? 'border-brand-border bg-brand-subtle text-foreground' : 'bg-fill text-muted-foreground hover:text-foreground')}
        >
          Needs review
        </button>
        {cell ? (
          <span className="inline-flex h-7 items-center gap-1 rounded-full border border-brand-border bg-brand-subtle py-0.5 pr-1 pl-2.5 text-xs text-foreground">
            Cell {cell.label}
            <button type="button" aria-label="Clear the cell filter" onClick={onClearCell} className="rounded-full text-subtle-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50">
              <CloseCircle className="size-3.5" />
            </button>
          </span>
        ) : null}
        {filtering ? (
          <Button size="sm" variant="ghost" onClick={() => (setFilters(NO_FILTERS), onClearCell())}>
            Clear
          </Button>
        ) : null}
      </div>

      {shown.length ? (
        <ul className="flex flex-col divide-y overflow-hidden rounded-2xl border bg-fill-faint">
          {shown.map((r) => (
            <li key={r.id}>
              <RiskRow risk={r} trend={trend[r.code]} onOpen={() => onOpen(r)} />
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState size="sm" title="Nothing matches" description="Clear the filters to see every risk." />
      )}
    </section>
  );
}

function RiskRow({ risk, trend, onOpen }: { risk: RiskDto; trend: RiskTrend | undefined; onOpen: () => void }) {
  const done = risk.actions.filter((a) => a.done).length;
  const quiet = risk.status === 'CLOSED' || risk.status === 'DRAFT';
  return (
    <button type="button" onClick={onOpen} className={cn('relative flex w-full min-w-0 flex-col gap-1.5 px-3.5 py-3 text-left outline-none hover:bg-fill focus-visible:bg-fill focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset', quiet && 'opacity-75')}>
      <span className="flex w-full min-w-0 items-center gap-2">
        <span className="shrink-0 font-mono text-xs text-brand-muted">{risk.code}</span>
        <span className={cn('min-w-0 flex-1 truncate text-[13.5px] text-foreground', risk.status === 'CLOSED' && 'line-through')}>{risk.title}</span>
        {risk.needsReview ? (
          <span title={risk.reviewNote ?? 'Needs review'} className="relative shrink-0 text-warning-muted">
            <Warning2 aria-hidden className="size-3.5" />
            <span className="sr-only">Needs review</span>
          </span>
        ) : null}
        <TrendMark trend={trend} />
        <LevelPill level={risk.level} />
      </span>
      <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-subtle-foreground">
        <span>{RISK_CATEGORY_LABEL[risk.category]}</span>
        <span className="font-mono">
          P{risk.probability} · I{risk.impact}
        </span>
        <span className="flex min-w-0 items-center gap-1">
          <span className="truncate text-muted-foreground">{ownerText(risk.owner, risk.ownerName)}</span>
          {risk.owner === CLIENT_OWNER ? <span className="rounded-full border border-info/30 bg-info-subtle px-1.5 text-[10.5px] text-info-muted">Client</span> : null}
        </span>
        <StatusPill status={risk.status} />
        {risk.actions.length ? (
          <span>
            {done}/{risk.actions.length} {risk.actions.length === 1 ? 'action' : 'actions'}
          </span>
        ) : (
          <span>no action</span>
        )}
        <span>{risk.reviewedAt ? `reviewed ${format(new Date(risk.reviewedAt), 'd MMM')}` : 'never reviewed'}</span>
        {risk.clientVisible ? null : <span className="rounded-full bg-fill-raised px-1.5 text-[10.5px] text-muted-foreground">internal</span>}
        <SourceIcon source={risk.source} />
      </span>
    </button>
  );
}

function FilterSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: (readonly [string, string])[] }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className={cn('w-auto min-w-24', value !== ALL && 'border-brand-border text-foreground')} aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" className="max-h-72">
        <SelectItem value={ALL}>{`Any ${label.toLowerCase()}`}</SelectItem>
        {options.map(([v, l]) => (
          <SelectItem key={v} value={v}>
            {l}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
