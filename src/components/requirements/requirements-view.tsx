'use client';

import * as React from 'react';
import Link from 'next/link';
import { parseAsString, useQueryState } from 'nuqs';
import { Add, ArrowRight2, ClipboardText, Layer, SearchNormal1, TickCircle } from 'iconsax-react';
import { toast } from 'sonner';
import { JobProgress } from '~/components/project/job-progress';
import { StepHeader } from '~/components/project/step-header';
import { stepLabel } from '~/constants/steps';
import { confirm } from '~/components/shared/confirm-dialog';
import { EmptyState } from '~/components/shared/empty-state';
import { Highlight } from '~/components/shared/highlight';
import { Kbd } from '~/components/shared/kbd';
import { SpecStatusPill } from '~/components/spec/spec-status';
import { Button } from '~/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select';
import { Skeleton } from '~/components/ui/skeleton';
import { useExtract, useJob, useMergeRequirements, useReviewSpec, useSpec, useSpecs } from '~/hooks/data';
import { useHotkey } from '~/hooks/use-hotkey';
import { REQUIREMENT_TYPE_LABEL, REQUIREMENT_TYPES } from '~/lib/ai-schemas';
import { getErrorMessage } from '~/lib/api-errors';
import { plural } from '~/lib/format';
import { cn } from '~/lib/utils';
import type { RequirementDto, SpecVersionDto } from '~/types';
import { RequirementSheet } from './requirement-sheet';
import { SplitDialog } from './split-dialog';
import { TypePill } from './type-pill';

const ALL = '__all__';

/** The version to show: the one in the URL, else the one waiting for review, else the active one. */
function pickVersion(versions: SpecVersionDto[], wanted: string | null) {
  return versions.find((v) => v.id === wanted) ?? versions.find((v) => v.status === 'REVIEW' || v.status === 'EXTRACTING') ?? versions.find((v) => v.isActive) ?? versions[0] ?? null;
}

/**
 * Step 2 (spec §3.1): the requirement list Claude extracted, to check before
 * anything is generated. A lookup page: sticky search (/), modules on the
 * side, matches highlighted, rows open an editor with the source page.
 */
export function RequirementsView({ projectId }: { projectId: string }) {
  const specs = useSpecs(projectId);
  const [specParam, setSpecParam] = useQueryState('spec', parseAsString);
  const version = pickVersion(specs.data ?? [], specParam);
  const detail = useSpec(version?.id);
  const job = useJob(projectId, 'EXTRACT');
  const review = useReviewSpec(projectId, version?.id ?? '');
  const extract = useExtract(projectId, version?.id ?? '');
  const merge = useMergeRequirements(projectId, version?.id ?? '');

  const [query, setQuery] = React.useState('');
  const [type, setType] = React.useState<string>(ALL);
  const [selected, setSelected] = React.useState<string[]>([]);
  const [editing, setEditing] = React.useState<RequirementDto | 'new' | null>(null);
  const [splitting, setSplitting] = React.useState<RequirementDto | null>(null);
  const search = React.useRef<HTMLInputElement>(null);
  useHotkey('/', () => search.current?.focus());

  if (specs.isPending) return <Skeleton className="h-96 rounded-2xl" />;
  if (!version) {
    return (
      <>
        <StepHeader step={stepLabel('requirements')} title="Requirements" />
        <EmptyState
          icon={ClipboardText}
          title="No spec yet"
          description="Upload the client’s spec first: Claude lists its requirements here."
          action={
            <Button asChild>
              <Link href={`/projects/${projectId}/spec`}>Upload the spec</Link>
            </Button>
          }
        />
      </>
    );
  }

  const spec = detail.data?.spec ?? version;
  const all = detail.data?.requirements ?? [];
  const q = query.trim().toLowerCase();
  const shown = all.filter(
    (r) => (type === ALL || r.type === type) && (!q || `${r.code} ${r.title} ${r.text} ${r.module}`.toLowerCase().includes(q)),
  );
  const modules = detail.data?.modules ?? [];
  const byModule = modules.map((m) => ({ module: m, items: shown.filter((r) => r.module === m) })).filter((g) => g.items.length);
  const reviewing = spec.status === 'REVIEW';
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  return (
    <div className="flex flex-col">
      <StepHeader
        step={stepLabel('requirements')}
        title={reviewing ? 'Check what Claude found' : 'Requirements'}
        description={
          reviewing
            ? 'Fix titles, merge duplicates, split what states several things, add what’s missing. Then mark the list as reviewed: the backlog is drafted from it.'
            : `${plural(all.length, 'requirement')} in version ${spec.version}, each linked to its page in the spec.`
        }
        actions={
          <>
            {(specs.data?.length ?? 0) > 1 ? (
              <Select value={version.id} onValueChange={(v) => (setSelected([]), void setSpecParam(v))}>
                <SelectTrigger className="w-auto min-w-36" aria-label="Spec version">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper" align="end">
                  {specs.data!.map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      Version {v.version}
                      {v.isActive ? ' (active)' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
            <Button variant="outline" onClick={() => setEditing('new')} disabled={spec.status === 'EXTRACTING'}>
              <Add className="size-4" />
              Add
            </Button>
            {reviewing ? (
              <Button
                loading={review.isPending}
                onClick={async () => {
                  const ok = await confirm({
                    title: 'Mark the list as reviewed?',
                    description: spec.isActive || !specs.data?.some((v) => v.isActive)
                      ? `The backlog will be drafted from these ${all.length} requirements. You can still edit them afterwards.`
                      : `Then the Changes step compares these ${all.length} requirements with the active version.`,
                    confirmLabel: 'Mark as reviewed',
                  });
                  if (ok) review.mutate(undefined, { onSuccess: () => toast.success('Requirements reviewed') });
                }}
              >
                <TickCircle className="size-4" />
                Mark as reviewed
              </Button>
            ) : spec.status === 'REVIEWED' ? (
              <Button asChild>
                <Link href={`/projects/${projectId}/${spec.isActive ? 'backlog' : 'changes'}`}>
                  {spec.isActive ? <Layer className="size-4" /> : null}
                  {spec.isActive ? 'Backlog' : 'See the changes'}
                  <ArrowRight2 className="size-4" />
                </Link>
              </Button>
            ) : null}
          </>
        }
      />

      {spec.status === 'EXTRACTING' || spec.status === 'FAILED' ? (
        <JobProgress
          job={job ?? (spec.status === 'FAILED' ? { id: 'x', kind: 'EXTRACT', status: 'FAILED', step: null, done: 0, total: 0, error: spec.error, createdAt: '', finishedAt: null } : null)}
          label="Reading the spec"
          onRetry={() => extract.mutate(undefined, { onError: (e) => toast.error(getErrorMessage(e)) })}
          retrying={extract.isPending}
          className="mb-5"
        />
      ) : null}

      {detail.isPending ? (
        <Skeleton className="h-96 rounded-2xl" />
      ) : all.length ? (
        <>
          <div className="sticky top-0 z-20 -mx-1 mb-4 flex flex-wrap items-center gap-2 bg-background/85 px-1 py-2 backdrop-blur">
            <label className="relative flex min-w-56 flex-1 items-center">
              <SearchNormal1 aria-hidden className="pointer-events-none absolute left-2.5 size-4 text-subtle-foreground" />
              <input
                ref={search}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Escape' && (setQuery(''), e.currentTarget.blur())}
                placeholder="Search codes, titles, text…"
                aria-label="Search requirements"
                className="h-9 w-full rounded-lg border bg-fill pr-10 pl-8 text-[13.5px] outline-none placeholder:text-subtle-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              />
              {query ? null : <Kbd className="pointer-events-none absolute right-2">/</Kbd>}
            </label>
            <Select value={type} onValueChange={setType}>
              <SelectTrigger className="w-44" aria-label="Filter by type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value={ALL}>All types</SelectItem>
                {REQUIREMENT_TYPES.map((t) => (
                  <SelectItem key={t} value={t}>
                    {REQUIREMENT_TYPE_LABEL[t]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="text-[13px] text-muted-foreground">
              {shown.length === all.length ? plural(all.length, 'requirement') : `${shown.length} of ${all.length}`}
            </span>
            <SpecStatusPill status={spec.status} />
            {selected.length ? (
              <div className="ml-auto flex items-center gap-2 rounded-lg border border-brand-border bg-brand-subtle/50 py-1 pr-1 pl-2.5 text-[13px]">
                {selected.length} selected
                <Button
                  size="xs"
                  disabled={selected.length < 2}
                  loading={merge.isPending}
                  onClick={async () => {
                    const codes = all.filter((r) => selected.includes(r.id)).map((r) => r.code);
                    const ok = await confirm({ title: `Merge ${codes.join(', ')}?`, description: `They become ${codes[0]}: texts, pages and covering items are combined.`, confirmLabel: 'Merge' });
                    if (ok) merge.mutate(selected, { onSuccess: () => (setSelected([]), toast.success('Merged')) });
                  }}
                >
                  Merge
                </Button>
                <Button size="xs" variant="ghost" onClick={() => setSelected([])}>
                  Clear
                </Button>
              </div>
            ) : null}
          </div>

          <div className="grid gap-6 lg:grid-cols-[180px_minmax(0,1fr)]">
            <nav aria-label="Modules" className="hidden lg:block">
              <ul className="sticky top-16 flex flex-col gap-0.5 text-[13px]">
                {byModule.map((g) => (
                  <li key={g.module}>
                    <a href={`#module-${slug(g.module)}`} className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-muted-foreground hover:bg-fill hover:text-foreground">
                      <span className="truncate">{g.module}</span>
                      <span className="font-mono text-[11px] text-subtle-foreground">{g.items.length}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
            <div className="flex min-w-0 flex-col gap-6">
              {byModule.length ? (
                byModule.map((g) => (
                  <section key={g.module} id={`module-${slug(g.module)}`} className="scroll-mt-16" aria-label={g.module}>
                    <h2 className="mb-2 flex items-center gap-2 px-1 text-[13px] font-medium text-foreground">
                      {g.module}
                      <span className="font-mono text-[11px] text-subtle-foreground">{g.items.length}</span>
                    </h2>
                    <ul className="flex flex-col divide-y overflow-hidden rounded-xl border bg-fill-faint">
                      {g.items.map((r) => (
                        <RequirementRow key={r.id} r={r} query={query} active={spec.isActive} selected={selected.includes(r.id)} onToggle={() => toggle(r.id)} onOpen={() => setEditing(r)} />
                      ))}
                    </ul>
                  </section>
                ))
              ) : (
                <EmptyState size="sm" icon={SearchNormal1} title="Nothing matches" description="Try another word, or clear the filters." />
              )}
            </div>
          </div>
        </>
      ) : spec.status !== 'EXTRACTING' && spec.status !== 'FAILED' ? (
        <EmptyState icon={ClipboardText} title="No requirement" description="Claude found none in this PDF. Add them by hand, or read the spec again." />
      ) : null}

      <RequirementSheet
        projectId={projectId}
        spec={spec}
        requirement={editing === 'new' ? null : editing}
        modules={modules}
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        onSplit={(r) => (setEditing(null), setSplitting(r))}
      />
      <SplitDialog projectId={projectId} specId={spec.id} requirement={splitting} onOpenChange={(open) => !open && setSplitting(null)} />
    </div>
  );
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');

function RequirementRow({ r, query, active, selected, onToggle, onOpen }: { r: RequirementDto; query: string; active: boolean; selected: boolean; onToggle: () => void; onOpen: () => void }) {
  return (
    <li className={cn('group flex items-start gap-3 px-3 py-3 transition-colors hover:bg-fill', selected && 'bg-brand-subtle/30')}>
      <input type="checkbox" checked={selected} onChange={onToggle} aria-label={`Select ${r.code}`} className="mt-1 size-4 shrink-0 accent-brand" />
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 flex-col gap-1 text-left outline-none focus-visible:rounded-md focus-visible:ring-3 focus-visible:ring-ring/50">
        <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="font-mono text-xs text-brand-muted">
            <Highlight text={r.code} query={query} />
          </span>
          <span className="text-[14px] font-medium text-foreground">
            <Highlight text={r.title} query={query} />
          </span>
        </span>
        <span className="line-clamp-2 text-[13px] leading-relaxed text-muted-foreground">
          <Highlight text={r.text} query={query} />
        </span>
        {r.status === 'OUT_OF_SCOPE' ? <span className="text-xs text-danger-muted">Out of scope: {r.outOfScopeReason}</span> : null}
      </button>
      <div className="flex shrink-0 flex-col items-end gap-1.5">
        <TypePill type={r.type} />
        <span className="flex items-center gap-1.5 text-[11px] text-subtle-foreground">
          {r.sourcePages.length ? <span className="font-mono">p{r.sourcePages.join(', ')}</span> : null}
          {active && r.type !== 'OUT_OF_SCOPE' && r.status !== 'OUT_OF_SCOPE' ? (
            <span className={r.itemIds.length ? 'text-success-muted' : 'text-warning-muted'}>{r.itemIds.length ? `${r.itemIds.length} item${r.itemIds.length === 1 ? '' : 's'}` : 'not covered'}</span>
          ) : null}
        </span>
      </div>
    </li>
  );
}
