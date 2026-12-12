'use client';

import * as React from 'react';
import Link from 'next/link';
import { parseAsString, useQueryState } from 'nuqs';
import { Add, ArrowLeft2, Eye, Filter, MagicStar, SearchNormal1, TickCircle, Warning2 } from 'iconsax-react';
import { toast } from 'sonner';
import { PriorityPill, RolePill } from '~/components/backlog/pills';
import { confirm } from '~/components/shared/confirm-dialog';
import { EmptyState } from '~/components/shared/empty-state';
import { Highlight } from '~/components/shared/highlight';
import { Kbd } from '~/components/shared/kbd';
import { Button } from '~/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '~/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select';
import { useReviewTestCases } from '~/hooks/data';
import { useHotkey } from '~/hooks/use-hotkey';
import { TEST_KIND_LABEL, TEST_KINDS, TEST_LEVEL_LABEL, TEST_LEVELS, TEST_MODE_LABEL, TEST_MODES } from '~/lib/ai-schemas';
import { plural } from '~/lib/format';
import { cn } from '~/lib/utils';
import { TEST_RESULT_LABEL, TEST_RESULTS, TEST_STATUS_LABEL, TEST_STATUSES } from '~/schemas/tests';
import type { TestCaseDto, TestPlanDto, TestPlanItemDto } from '~/types';
import { TestCaseSheet, type CaseItem, type NewCase } from './test-case-sheet';
import { CasePriorityPill, CaseStatusPill, KindPill, ResultPill, RunsPill } from './test-pills';

const ALL = '__all__';

type Filters = {
  query: string;
  kind: string;
  level: string;
  mode: string;
  status: string;
  result: string;
  flag: string;
};
const NO_FILTERS: Filters = {
  query: '',
  kind: ALL,
  level: ALL,
  mode: ALL,
  status: ALL,
  result: ALL,
  flag: ALL,
};

/** Filters about the cases themselves (the item flag "criteria without case" is about the item). */
const caseFiltering = (f: Filters) => f.kind !== ALL || f.level !== ALL || f.mode !== ALL || f.status !== ALL || f.result !== ALL || f.flag === 'review' || f.flag === 'unopened';

function caseMatches(c: TestCaseDto, f: Filters) {
  if (f.kind !== ALL && c.kind !== f.kind) return false;
  if (f.level !== ALL && c.level !== f.level) return false;
  if (f.mode !== ALL && c.mode !== f.mode) return false;
  if (f.status !== ALL && c.status !== f.status) return false;
  if (f.result !== ALL && c.result !== f.result) return false;
  if (f.flag === 'review' && !c.needsReview) return false;
  if (f.flag === 'unopened' && c.seenAt) return false;
  return true;
}

const caseText = (c: TestCaseDto) => `${c.code} ${c.title} ${c.expected}`.toLowerCase();

/** The cases of an item the filters and the search keep (all of them when the search matches the item). */
function shownCases(item: TestPlanItemDto, f: Filters) {
  const q = f.query.trim().toLowerCase();
  const titleHit = !q || item.title.toLowerCase().includes(q);
  return item.cases.filter((c) => caseMatches(c, f) && (titleHit || caseText(c).includes(q)));
}

function itemMatches(item: TestPlanItemDto, f: Filters) {
  if (f.flag === 'uncovered' && !item.uncoveredCriteria.length) return false;
  const q = f.query.trim().toLowerCase();
  const titleHit = !q || item.title.toLowerCase().includes(q);
  if (!caseFiltering(f)) return titleHit || item.cases.some((c) => caseText(c).includes(q));
  return shownCases(item, f).length > 0;
}

const drafts = (cases: TestCaseDto[]) => cases.filter((c) => c.status === 'DRAFT');

/** An item Claude drafts for: active, not a template, not mitigation work, with criteria (test-plan spec §3.1). */
export const draftable = (item: TestPlanItemDto) => item.status === 'ACTIVE' && !item.isTemplate && item.riskCode === null && item.acceptanceCriteria.length > 0;

const caseItem = (item: TestPlanItemDto): CaseItem => ({
  id: item.id,
  title: item.title,
  priority: item.priority,
  riskLevel: item.riskLevel,
  acceptanceCriteria: item.acceptanceCriteria,
  requirementCodes: item.requirementCodes,
});

/**
 * The Cases view (test-plan spec §8.1): epics and items on the left, the
 * selected item's criteria with their cases on the right. At narrow widths
 * the two panes become list, then detail with a back button.
 */
export function CasesView({ projectId, plan, onDraftItem, draftBusy }: { projectId: string; plan: TestPlanDto; onDraftItem: (item: TestPlanItemDto) => void; draftBusy: boolean }) {
  const [itemParam, setItemParam] = useQueryState('item', parseAsString);
  const [filters, setFilters] = React.useState<Filters>(NO_FILTERS);
  const [open, setOpen] = React.useState<{ caseId: string } | null>(null);
  const [adding, setAdding] = React.useState<NewCase | null>(null);
  const search = React.useRef<HTMLInputElement>(null);
  useHotkey('/', () => search.current?.focus());

  const items = plan.epics.flatMap((e) => e.items);
  const filtering = (Object.keys(NO_FILTERS) as (keyof Filters)[]).some((key) => filters[key] !== NO_FILTERS[key]);
  const epics = plan.epics.map((e) => ({ ...e, shown: e.items.filter((i) => itemMatches(i, filters)) })).filter((e) => e.shown.length || !filtering);
  const visible = epics.flatMap((e) => e.shown);
  const selected = items.find((i) => i.id === itemParam) ?? null;
  // Wide screens always show a detail: the chosen item, else the first listed one with cases to look at.
  const detail = selected ?? visible.find((i) => i.cases.length || draftable(i)) ?? visible[0] ?? null;
  const openCase = open ? (items.flatMap((i) => i.cases).find((c) => c.id === open.caseId) ?? null) : null;
  const openItem = openCase ? (items.find((i) => i.id === openCase.itemId) ?? null) : null;
  const active = (Object.keys(NO_FILTERS) as (keyof Filters)[]).filter((key) => key !== 'query' && filters[key] !== NO_FILTERS[key]).length;

  // Narrow screens show the list or the detail: the pane that had focus is hidden, so focus moves to the
  // one shown (the item's heading, or back to the item in the list), which screen readers then announce.
  const pendingFocus = React.useRef<{ to: 'detail' } | { to: 'list'; itemId: string } | null>(null);
  const select = (id: string | null) => {
    pendingFocus.current = id ? { to: 'detail' } : selected ? { to: 'list', itemId: selected.id } : null;
    void setItemParam(id);
  };
  React.useEffect(() => {
    const target = pendingFocus.current;
    pendingFocus.current = null;
    if (!target) return;
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused !== document.body && focused.offsetParent !== null) return;
    const el =
      target.to === 'detail' ? document.querySelector<HTMLElement>('[data-item-heading]') : document.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(target.itemId)}"]`);
    el?.focus();
  }, [itemParam]);

  const filterControls = (className?: string) => (
    <>
      <FilterSelect className={className} label="Kind" value={filters.kind} onChange={(kind) => setFilters((f) => ({ ...f, kind }))} options={TEST_KINDS.map((k) => [k, TEST_KIND_LABEL[k]])} />
      <FilterSelect className={className} label="Level" value={filters.level} onChange={(level) => setFilters((f) => ({ ...f, level }))} options={TEST_LEVELS.map((l) => [l, TEST_LEVEL_LABEL[l]])} />
      <FilterSelect className={className} label="Mode" value={filters.mode} onChange={(mode) => setFilters((f) => ({ ...f, mode }))} options={TEST_MODES.map((m) => [m, TEST_MODE_LABEL[m]])} />
      <FilterSelect className={className} label="Status" value={filters.status} onChange={(status) => setFilters((f) => ({ ...f, status }))} options={TEST_STATUSES.map((st) => [st, TEST_STATUS_LABEL[st]])} />
      <FilterSelect className={className} label="Result" value={filters.result} onChange={(result) => setFilters((f) => ({ ...f, result }))} options={TEST_RESULTS.map((r) => [r, TEST_RESULT_LABEL[r]])} />
      <FilterSelect
        className={className}
        label="Show"
        value={filters.flag}
        onChange={(flag) => setFilters((f) => ({ ...f, flag }))}
        allLabel="Everything"
        options={[
          ['review', 'Needs review'],
          ['uncovered', 'Criteria without case'],
          ['unopened', 'Not opened'],
        ]}
      />
      {filtering ? (
        <Button size="sm" variant="ghost" className={className} onClick={() => setFilters(NO_FILTERS)}>
          Clear
        </Button>
      ) : null}
    </>
  );

  return (
    <div className="flex flex-col">
      <div className="bg-background/85 sticky top-0 z-20 -mx-1 mb-4 flex flex-col gap-2 px-1 py-2 backdrop-blur">
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative flex min-w-48 flex-1 items-center">
            <SearchNormal1 aria-hidden className="text-subtle-foreground pointer-events-none absolute left-2.5 size-4" />
            <input
              ref={search}
              type="search"
              value={filters.query}
              onChange={(e) => setFilters((f) => ({ ...f, query: e.target.value }))}
              onKeyDown={(e) => e.key === 'Escape' && (setFilters((f) => ({ ...f, query: '' })), e.currentTarget.blur())}
              placeholder="Search items, codes, cases…"
              aria-label="Search test cases"
              className="bg-fill placeholder:text-subtle-foreground focus-visible:border-ring focus-visible:ring-ring/50 h-9 w-full rounded-lg border pr-10 pl-8 text-[13.5px] outline-none focus-visible:ring-3"
            />
            {filters.query ? null : <Kbd className="pointer-events-none absolute right-2">/</Kbd>}
          </label>
          {/* Narrow screens: the filters sit behind one button, so the sticky bar stays one row high and nothing scrolls sideways. */}
          <Popover>
            <PopoverTrigger asChild>
              <Button size="sm" variant="outline" className={cn('h-9 sm:hidden', active && 'border-brand-border text-foreground')}>
                <Filter className="size-4" />
                Filters{active ? ` · ${active}` : ''}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="flex w-[min(18rem,calc(100vw-2rem))] flex-col gap-2 p-3">
              {filterControls('w-full')}
            </PopoverContent>
          </Popover>
          <div className="hidden sm:contents">{filterControls()}</div>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[300px_minmax(0,1fr)]">
        <nav aria-label="Items" className={cn('min-w-0 flex-col gap-4', selected ? 'hidden lg:flex' : 'flex')}>
          {epics.map((epic) => (
            <EpicList key={epic.id} projectId={projectId} epic={epic} items={epic.shown} query={filters.query} current={detail?.id ?? null} onSelect={select} />
          ))}
          {filtering && !visible.length ? <EmptyState size="sm" icon={SearchNormal1} title="Nothing matches" description="Try another word, or clear the filters." /> : null}
          {plan.noCriteria.length ? (
            <NoCriteria
              projectId={projectId}
              items={plan.noCriteria}
              onWrite={(item) =>
                setAdding({
                  item: { ...item, acceptanceCriteria: [], requirementCodes: [] },
                  criterionIndex: null,
                })
              }
            />
          ) : null}
        </nav>

        <div className={cn('min-w-0 flex-col', selected ? 'flex' : 'hidden lg:flex')}>
          {detail ? (
            <ItemDetail
              key={detail.id}
              projectId={projectId}
              item={detail}
              filters={filters}
              onBack={() => select(null)}
              onOpen={(c) => setOpen({ caseId: c.id })}
              onAdd={(criterionIndex) => setAdding({ item: caseItem(detail), criterionIndex })}
              onDraft={() => onDraftItem(detail)}
              draftBusy={draftBusy}
            />
          ) : plan.epics.length ? (
            <EmptyState size="sm" icon={SearchNormal1} title="No item selected" description="Pick an item on the left to see its criteria and cases." />
          ) : (
            <EmptyState size="sm" icon={Warning2} title="No item has acceptance criteria" description="Test cases are written from acceptance criteria. Add some to the items in the backlog, or write cases by hand." />
          )}
        </div>
      </div>

      <TestCaseSheet projectId={projectId} item={openItem ? caseItem(openItem) : null} testCase={openCase} newCase={adding} onOpenChange={(o) => !o && (setOpen(null), setAdding(null))} />
    </div>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
  allLabel,
  className,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: string[][];
  allLabel?: string;
  className?: string;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className={cn('w-auto min-w-24 shrink-0', value !== ALL && 'border-brand-border text-foreground', className)} aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        <SelectItem value={ALL}>{allLabel ?? `Any ${label.toLowerCase()}`}</SelectItem>
        {options.map(([v, l]) => (
          <SelectItem key={v} value={v!}>
            {l}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Asks before marking drafts reviewed: how many, and how many were never opened. */
async function confirmReview(cases: TestCaseDto[], scope: string) {
  const unopened = cases.filter((c) => !c.seenAt).length;
  return confirm({
    title: `Mark ${plural(cases.length, 'case')} of ${scope} reviewed?`,
    description: unopened ? `${plural(unopened, 'case was', 'cases were')} never opened. Reviewed cases go to Jira and the QA export, and take results.` : 'Reviewed cases go to Jira and the QA export, and take results.',
    confirmLabel: unopened ? `Mark ${cases.length} reviewed (${unopened} not opened)` : `Mark ${cases.length} reviewed`,
  });
}

function EpicList({
  projectId,
  epic,
  items,
  query,
  current,
  onSelect,
}: {
  projectId: string;
  epic: TestPlanDto['epics'][number];
  items: TestPlanItemDto[];
  query: string;
  current: string | null;
  onSelect: (id: string) => void;
}) {
  const review = useReviewTestCases(projectId);
  const pending = drafts(epic.items.filter((i) => i.status === 'ACTIVE').flatMap((i) => i.cases));
  return (
    <section aria-label={epic.title} className="bg-fill-faint overflow-hidden rounded-xl border">
      <header className="flex items-start gap-2 border-b px-3 py-2.5">
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 className="text-foreground truncate text-[13.5px] font-medium">{epic.title}</h2>
          <p className="text-subtle-foreground text-xs">{epic.read.total ? `${epic.read.seen} of ${epic.read.total} read` : 'No case yet'}</p>
        </div>
        {pending.length ? (
          <Button
            size="xs"
            variant="ghost"
            loading={review.isPending}
            onClick={async () => {
              if (await confirmReview(pending, `“${epic.title}”`)) {
                review.mutate(
                  pending.map((c) => c.id),
                  { onSuccess: ({ count }) => toast.success(`${plural(count, 'case')} reviewed`) },
                );
              }
            }}
          >
            <TickCircle className="size-3.5" />
            Mark all reviewed
          </Button>
        ) : null}
      </header>
      <ul className="flex flex-col divide-y">
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              onClick={() => onSelect(item.id)}
              data-item-id={item.id}
              aria-current={item.id === current ? 'true' : undefined}
              className={cn(
                'hover:bg-fill focus-visible:ring-ring/50 relative flex w-full items-start gap-2.5 px-3 py-2.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-inset',
                item.id === current && 'bg-brand-subtle/40 hover:bg-brand-subtle/50',
                item.status === 'DESCOPED' && 'opacity-55',
              )}
            >
              <span
                aria-hidden
                className={cn(
                  'mt-0.5 inline-flex h-5 min-w-6 shrink-0 items-center justify-center rounded-md border px-1 font-mono text-[11px] tabular-nums',
                  item.cases.length ? 'bg-fill text-foreground' : 'text-subtle-foreground border-dashed',
                )}
              >
                {item.cases.length}
              </span>
              <span className="sr-only">{plural(item.cases.length, 'case')}:</span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className={cn('text-foreground text-[13px] leading-snug', item.status === 'DESCOPED' && 'line-through')}>
                  <Highlight text={item.title} query={query} />
                </span>
                <ItemFlags item={item} />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ItemFlags({ item }: { item: TestPlanItemDto }) {
  const review = item.cases.filter((c) => c.needsReview).length;
  // Standard and mitigation items are not drafted and leave the counts: a missing case there is no warning.
  const expected = draftable(item);
  const flags = [
    !item.cases.length ? { tone: expected ? 'text-warning-muted' : 'text-subtle-foreground', text: 'no case' } : null,
    expected && item.cases.length && item.uncoveredCriteria.length
      ? {
          tone: 'text-warning-muted',
          text: `${plural(item.uncoveredCriteria.length, 'criterion', 'criteria')} without case`,
        }
      : null,
    review ? { tone: 'text-warning-muted', text: `${review} to review` } : null,
    item.cases.length && !drafts(item.cases).length && !review ? { tone: 'text-success-muted', text: 'all reviewed' } : null,
    item.status === 'DESCOPED' ? { tone: 'text-subtle-foreground', text: 'descoped' } : null,
  ].filter((f): f is { tone: string; text: string } => f !== null);
  if (!flags.length) return null;
  return (
    <span className="flex flex-wrap gap-x-2 text-[11.5px]">
      {flags.map((f) => (
        <span key={f.text} className={f.tone}>
          {f.text}
        </span>
      ))}
    </span>
  );
}

function NoCriteria({ projectId, items, onWrite }: { projectId: string; items: TestPlanDto['noCriteria']; onWrite: (item: TestPlanDto['noCriteria'][number]) => void }) {
  return (
    <section aria-label="No acceptance criteria" className="flex flex-col gap-2 rounded-xl border border-dashed p-3">
      <h2 className="text-foreground text-[13px] font-medium">No acceptance criteria</h2>
      <p className="text-muted-foreground text-xs">Claude drafts cases from criteria: add some in the backlog, or write cases by hand.</p>
      <ul className="flex flex-col gap-1">
        {items.map((item) => (
          <li key={item.id} className="flex items-center gap-2 text-[13px]">
            <span className="text-muted-foreground min-w-0 flex-1 truncate" title={item.title}>
              {item.title}
            </span>
            <Button size="xs" variant="ghost" onClick={() => onWrite(item)} aria-label={`Write a case for “${item.title}”`}>
              <Add className="size-3.5" />
              Case
            </Button>
          </li>
        ))}
      </ul>
      <Button size="sm" variant="ghost" className="w-fit" asChild>
        <Link href={`/projects/${projectId}/backlog`}>Open the backlog</Link>
      </Button>
    </section>
  );
}

function ItemDetail({
  projectId,
  item,
  filters,
  onBack,
  onOpen,
  onAdd,
  onDraft,
  draftBusy,
}: {
  projectId: string;
  item: TestPlanItemDto;
  filters: Filters;
  onBack: () => void;
  onOpen: (c: TestCaseDto) => void;
  onAdd: (criterionIndex: number | null) => void;
  onDraft: () => void;
  draftBusy: boolean;
}) {
  const review = useReviewTestCases(projectId);
  const shown = shownCases(item, filters);
  const hidden = item.cases.length - shown.length;
  const pending = drafts(item.cases);
  const criteria = item.acceptanceCriteria;
  const onCriterion = (i: number) => shown.filter((c) => c.criterionIndex === i);
  const wholeItem = shown.filter((c) => c.criterionIndex === null || c.criterionIndex >= criteria.length);

  return (
    <section aria-label={item.title} className="flex flex-col gap-4">
      <Button size="sm" variant="ghost" className="w-fit lg:hidden" onClick={onBack}>
        <ArrowLeft2 className="size-4" />
        All items
      </Button>
      <header className="bg-fill-faint flex flex-col gap-3 rounded-xl border p-4">
        <div className="flex flex-col gap-1.5">
          <span className="text-subtle-foreground flex flex-wrap items-center gap-2 text-[11px]">
            <span className={cn('font-medium uppercase', item.type === 'STORY' ? 'text-brand-muted' : 'text-subtle-foreground')}>{item.type === 'STORY' ? 'Story' : 'Task'}</span>
            <PriorityPill priority={item.priority} />
            <RolePill role={item.role} />
            {item.jiraKey ? <span className="text-muted-foreground font-mono">{item.jiraKey}</span> : null}
            {item.sprintIndex !== null ? <span>Sprint {item.sprintIndex + 1}</span> : null}
            {item.riskCode ? <span className="text-muted-foreground">Mitigation of {item.riskCode}</span> : null}
            {item.isTemplate ? <span>Standard item</span> : null}
            {item.status === 'DESCOPED' ? <span className="text-warning-muted">Descoped: its cases leave the counts and exports</span> : null}
          </span>
          <h2 data-item-heading tabIndex={-1} className="text-foreground focus-visible:ring-ring/50 rounded-sm text-[16px] font-medium tracking-tight wrap-anywhere outline-none focus-visible:ring-3">
            {item.title}
          </h2>
          {item.requirementCodes.length ? <p className="text-subtle-foreground font-mono text-xs">{item.requirementCodes.join(' ')}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => onAdd(null)}>
            <Add className="size-4" />
            Add a case
          </Button>
          {pending.length ? (
            <Button
              size="sm"
              variant="outline"
              loading={review.isPending}
              onClick={async () => {
                if (await confirmReview(pending, 'this item')) {
                  review.mutate(
                    pending.map((c) => c.id),
                    { onSuccess: ({ count }) => toast.success(`${plural(count, 'case')} reviewed`) },
                  );
                }
              }}
            >
              <TickCircle className="size-4" />
              Mark all reviewed
            </Button>
          ) : null}
          {draftable(item) ? (
            <Button size="sm" variant="ghost" onClick={onDraft} disabled={draftBusy}>
              <MagicStar className="size-4" />
              Draft cases for this item
            </Button>
          ) : null}
        </div>
        {hidden > 0 ? <p className="text-subtle-foreground text-xs">{plural(hidden, 'case')} hidden by the filters.</p> : null}
      </header>

      {criteria.map((criterion, i) => {
        const cases = onCriterion(i);
        const missing = item.uncoveredCriteria.includes(i);
        return (
          <section key={i} aria-label={`Criterion ${i + 1}`} className="flex flex-col gap-2">
            <h3 className="text-foreground flex items-start gap-2 px-1 text-[13px]">
              <span className="text-brand-muted mt-px shrink-0 font-mono text-[11px]">AC{i + 1}</span>
              <span className="min-w-0 flex-1 wrap-anywhere">{criterion}</span>
              <Button size="icon-sm" variant="ghost" className="-my-1 shrink-0" aria-label={`Add a case for criterion ${i + 1}`} onClick={() => onAdd(i)}>
                <Add className="size-4" />
              </Button>
            </h3>
            {cases.length ? (
              <CaseList cases={cases} query={filters.query} onOpen={onOpen} />
            ) : missing && draftable(item) ? (
              <p className="border-warning/40 text-warning-muted flex items-center gap-2 rounded-lg border border-dashed px-3 py-2 text-[12.5px]">
                <Warning2 className="size-4 shrink-0" />
                No case checks this criterion.
              </p>
            ) : missing ? (
              <p className="text-subtle-foreground px-1 text-[12.5px]">No case yet.</p>
            ) : (
              <p className="text-subtle-foreground px-3 text-[12.5px]">Its cases are hidden by the filters.</p>
            )}
          </section>
        );
      })}

      <section aria-label="Whole item" className="flex flex-col gap-2">
        <h3 className="text-foreground flex items-center gap-2 px-1 text-[13px]">
          <span className="min-w-0 flex-1">Whole item</span>
          <span className="text-subtle-foreground text-xs">permissions, non-functional</span>
        </h3>
        {wholeItem.length ? <CaseList cases={wholeItem} query={filters.query} onOpen={onOpen} /> : <p className="text-subtle-foreground px-1 text-[12.5px]">No item-wide case.</p>}
      </section>
    </section>
  );
}

function CaseList({ cases, query, onOpen }: { cases: TestCaseDto[]; query: string; onOpen: (c: TestCaseDto) => void }) {
  return (
    <ul className="bg-fill-faint flex flex-col divide-y overflow-hidden rounded-xl border">
      {cases.map((c) => (
        <li key={c.id}>
          <button
            type="button"
            onClick={() => onOpen(c)}
            data-case-id={c.id}
            className="hover:bg-fill focus-visible:ring-ring/50 relative flex w-full flex-col gap-1.5 px-3 py-2.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-inset"
          >
            <span className="flex min-w-0 items-start gap-2">
              <span className="text-brand-muted mt-px shrink-0 font-mono text-xs">
                <Highlight text={c.code} query={query} />
              </span>
              <span className="text-foreground min-w-0 flex-1 text-[13.5px] leading-snug wrap-anywhere">
                <Highlight text={c.title} query={query} />
              </span>
              {!c.seenAt ? (
                <span title="Not opened yet" className="text-brand mt-0.5 shrink-0">
                  <Eye className="size-3.5" />
                  <span className="sr-only">Not opened yet</span>
                </span>
              ) : null}
            </span>
            <span className="flex flex-wrap items-center gap-1.5">
              <KindPill kind={c.kind} />
              <RunsPill level={c.level} mode={c.mode} />
              <CasePriorityPill priority={c.priority} />
              <CaseStatusPill status={c.status} />
              {c.result !== 'NOT_RUN' ? <ResultPill result={c.result} /> : null}
              {c.needsReview ? (
                <span className="text-warning-muted inline-flex items-center gap-1 text-[11px]">
                  <Warning2 className="size-3.5" />
                  {c.reviewNote ?? 'to review'}
                </span>
              ) : null}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
