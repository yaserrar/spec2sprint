'use client';

import * as React from 'react';
import Link from 'next/link';
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Add, ArrowRight2, Edit2, Layer, MagicStar, More, Trash, Warning2 } from 'iconsax-react';
import { toast } from 'sonner';
import { JobProgress } from '~/components/project/job-progress';
import { StepHeader } from '~/components/project/step-header';
import { stepLabel } from '~/constants/steps';
import { confirm } from '~/components/shared/confirm-dialog';
import { EmptyState } from '~/components/shared/empty-state';
import { Highlight } from '~/components/shared/highlight';
import { Button } from '~/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '~/components/ui/dropdown-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select';
import { Skeleton } from '~/components/ui/skeleton';
import { isRunning, useBacklog, useGenerateBacklog, useJob, useMergeItems, useMoveItem, useProject, useRemoveEpic } from '~/hooks/data';
import { POINTS, PRIORITY_VALUES } from '~/lib/ai-schemas';
import { getErrorMessage, isApiError } from '~/lib/api-errors';
import { plural } from '~/lib/format';
import { cn } from '~/lib/utils';
import { regenerateLossSchema } from '~/schemas/backlog';
import type { EpicDto, ItemDto } from '~/types';
import { confirmRegenerateLoss, EpicDialog, SplitItemDialog } from './backlog-dialogs';
import { ItemSheet } from './item-sheet';
import { PointsBadge, PriorityPill, PRIORITY_LABEL, RolePill } from './pills';

const ALL = '__all__';

type Filters = { query: string; role: string; priority: string; points: string; flag: string };

function matches(i: ItemDto, f: Filters) {
  const q = f.query.trim().toLowerCase();
  if (q && !`${i.title} ${i.description} ${i.requirementCodes.join(' ')}`.toLowerCase().includes(q)) return false;
  if (f.role !== ALL && i.role !== f.role) return false;
  if (f.priority !== ALL && i.priority !== f.priority) return false;
  if (f.points !== ALL && String(i.points) !== f.points) return false;
  if (f.flag === 'uncovering' && (i.requirementIds.length || i.isTemplate)) return false;
  if (f.flag === 'review' && !i.needsReview) return false;
  if (f.flag === 'notests' && i.tests.total > 0) return false;
  if (f.flag === 'descoped' && i.status !== 'DESCOPED') return false;
  if (f.flag !== 'descoped' && i.status === 'DESCOPED' && f.flag !== ALL) return false;
  return true;
}

/**
 * Step 3 (spec §3.2): the backlog. Claude drafts it one module at a time from
 * the reviewed requirements; everything is editable here: drag items to
 * reorder or move them between epics, open one to edit it, select several
 * to merge them.
 */
export function BacklogView({ projectId }: { projectId: string }) {
  const project = useProject(projectId);
  const backlog = useBacklog(projectId);
  const job = useJob(projectId, 'BACKLOG');
  const generate = useGenerateBacklog(projectId);
  const move = useMoveItem(projectId);
  const merge = useMergeItems(projectId);
  const [filters, setFilters] = React.useState<Filters>({ query: '', role: ALL, priority: ALL, points: ALL, flag: ALL });
  const [editing, setEditing] = React.useState<ItemDto | null>(null);
  const [adding, setAdding] = React.useState<string | null>(null);
  const [splitting, setSplitting] = React.useState<ItemDto | null>(null);
  const [epicDialog, setEpicDialog] = React.useState<{ epic: EpicDto | null } | null>(null);
  const [selected, setSelected] = React.useState<string[]>([]);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

  const data = backlog.data;
  const reviewed = Boolean(project.data?.activeSpec);
  const generating = isRunning(job);
  const filtering = filters.query || filters.role !== ALL || filters.priority !== ALL || filters.points !== ALL || filters.flag !== ALL;

  // Reviewed test cases, results or mitigation items would be deleted: the API asks first (test-plan spec §3.1).
  const run = (confirmLoss: boolean) =>
    generate.mutate(
      { confirmLoss },
      {
        onError: async (e) => {
          const loss = isApiError(e, 'CONFIRMATION_REQUIRED') ? regenerateLossSchema.safeParse(e.details) : null;
          if (!confirmLoss && loss?.success) {
            if (await confirmRegenerateLoss(loss.data)) run(true);
            return;
          }
          toast.error(getErrorMessage(e));
        },
      },
    );

  const start = async () => {
    if (data?.totals.items) {
      const ok = await confirm({
        title: 'Draft the backlog again?',
        description: 'Every epic and item is replaced, with your edits and the sprint moves.',
        confirmLabel: 'Replace the backlog',
        destructive: true,
      });
      if (!ok) return;
    }
    run(false);
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!data || !over || active.id === over.id) return;
    const itemId = String(active.id);
    const overId = String(over.id);
    const targetEpic = data.epics.find((e) => e.id === overId) ?? data.epics.find((e) => e.items.some((i) => i.id === overId));
    if (!targetEpic) return;
    const index = targetEpic.id === overId ? targetEpic.items.length : targetEpic.items.findIndex((i) => i.id === overId);
    move.mutate({ id: itemId, epicId: targetEpic.id, position: index });
  };

  // Keep the open item in sync with the latest backlog.
  const current = editing && data ? (data.epics.flatMap((e) => e.items).find((i) => i.id === editing.id) ?? null) : editing;

  return (
    <div className="flex flex-col">
      <StepHeader
        step={stepLabel('backlog')}
        title="Backlog"
        description={data?.totals.items ? `${plural(data.epics.length, 'epic')}, ${plural(data.totals.items, 'item')}, ${plural(data.totals.points, 'point')}.` : 'Claude drafts epics, stories and tasks from the reviewed requirements, one module at a time.'}
        actions={
          reviewed ? (
            <>
              {data?.epics.length ? (
                <Button variant="outline" onClick={() => setEpicDialog({ epic: null })}>
                  <Add className="size-4" />
                  Epic
                </Button>
              ) : null}
              <Button variant={data?.totals.items ? 'outline' : 'default'} onClick={start} loading={generate.isPending} disabled={generating}>
                <MagicStar className="size-4" />
                {data?.totals.items ? 'Draft again' : 'Draft the backlog'}
              </Button>
              {data?.totals.items ? (
                <Button asChild>
                  <Link href={`/projects/${projectId}/team`}>
                    Team
                    <ArrowRight2 className="size-4" />
                  </Link>
                </Button>
              ) : null}
            </>
          ) : null
        }
      />

      <JobProgress job={job} label="Drafting the backlog" onRetry={start} retrying={generate.isPending} className="mb-5" />

      {!reviewed ? (
        <EmptyState
          icon={Layer}
          title="Review the requirements first"
          description="The backlog is drafted from the reviewed requirement list, so nothing the spec asks for is forgotten."
          action={
            <Button asChild>
              <Link href={`/projects/${projectId}/requirements`}>Requirements</Link>
            </Button>
          }
        />
      ) : backlog.isPending ? (
        <Skeleton className="h-96 rounded-2xl" />
      ) : !data?.epics.length ? (
        generating ? null : (
          <EmptyState
            icon={MagicStar}
            title="No backlog yet"
            description="Claude writes one epic per module, with stories and tasks, acceptance criteria, points, a role and dependencies. Standard foundation work is added too."
            action={
              <Button onClick={start} loading={generate.isPending}>
                <MagicStar className="size-4" />
                Draft the backlog
              </Button>
            }
          />
        )
      ) : (
        <>
          <div className="sticky top-0 z-20 -mx-1 mb-4 flex flex-col gap-2 bg-background/85 px-1 py-2 backdrop-blur">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                value={filters.query}
                onChange={(e) => setFilters((f) => ({ ...f, query: e.target.value }))}
                placeholder="Search items or codes…"
                aria-label="Search items"
                className="h-9 min-w-48 flex-1 rounded-lg border bg-fill px-3 text-[13.5px] outline-none placeholder:text-subtle-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              />
              <FilterSelect label="Role" value={filters.role} onChange={(role) => setFilters((f) => ({ ...f, role }))} options={data.roles.map((r) => [r, r])} />
              <FilterSelect label="Priority" value={filters.priority} onChange={(priority) => setFilters((f) => ({ ...f, priority }))} options={PRIORITY_VALUES.map((p) => [p, PRIORITY_LABEL[p]])} />
              <FilterSelect label="Points" value={filters.points} onChange={(points) => setFilters((f) => ({ ...f, points }))} options={POINTS.map((p) => [String(p), `${p} points`])} />
              <FilterSelect
                label="Show"
                value={filters.flag}
                onChange={(flag) => setFilters((f) => ({ ...f, flag }))}
                options={[
                  ['uncovering', 'Covering no requirement'],
                  ['review', 'To check (spec changed)'],
                  ['notests', 'No test case'],
                  ['descoped', 'Descoped'],
                ]}
                allLabel="Everything"
              />
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted-foreground">
              <span>
                <strong className="font-mono font-medium text-foreground">{data.totals.points}</strong> points
              </span>
              {Object.entries(data.totals.byRole)
                .sort((a, b) => b[1] - a[1])
                .map(([role, pts]) => (
                  <span key={role}>
                    {role} <span className="font-mono text-foreground">{pts}</span>
                  </span>
                ))}
              {data.totals.descoped ? <span>{data.totals.descoped} descoped</span> : null}
              {selected.length ? (
                <span className="ml-auto flex items-center gap-2 rounded-lg border border-brand-border bg-brand-subtle/50 py-1 pr-1 pl-2.5">
                  {selected.length} selected
                  <Button
                    size="xs"
                    disabled={selected.length < 2}
                    loading={merge.isPending}
                    onClick={async () => {
                      if (await confirm({ title: `Merge ${selected.length} items?`, description: 'They become the first one: points added, criteria, requirements and dependencies combined.', confirmLabel: 'Merge' })) {
                        merge.mutate(selected, { onSuccess: () => (setSelected([]), toast.success('Items merged')) });
                      }
                    }}
                  >
                    Merge
                  </Button>
                  <Button size="xs" variant="ghost" onClick={() => setSelected([])}>
                    Clear
                  </Button>
                </span>
              ) : null}
            </div>
          </div>

          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <div className="flex flex-col gap-4">
              {data.epics.map((epic) => {
                const items = epic.items.filter((i) => matches(i, filters));
                if (filtering && !items.length) return null;
                return (
                  <EpicCard
                    key={epic.id}
                    projectId={projectId}
                    epic={epic}
                    items={items}
                    query={filters.query}
                    draggable={!filtering}
                    selected={selected}
                    onToggle={(id) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))}
                    onOpen={setEditing}
                    onAdd={() => setAdding(epic.id)}
                    onEdit={() => setEpicDialog({ epic })}
                  />
                );
              })}
              {filtering && !data.epics.some((e) => e.items.some((i) => matches(i, filters))) ? <EmptyState size="sm" title="Nothing matches" description="Clear the filters to see every item." /> : null}
            </div>
          </DndContext>
        </>
      )}

      {data ? (
        <ItemSheet
          projectId={projectId}
          backlog={data}
          item={current}
          newInEpic={adding}
          onOpenChange={(open) => !open && (setEditing(null), setAdding(null))}
          onSplit={(item) => (setEditing(null), setSplitting(item))}
        />
      ) : null}
      <SplitItemDialog projectId={projectId} item={splitting} onOpenChange={(open) => !open && setSplitting(null)} />
      <EpicDialog projectId={projectId} epic={epicDialog?.epic ?? null} open={Boolean(epicDialog)} onOpenChange={(open) => !open && setEpicDialog(null)} />
    </div>
  );
}

function FilterSelect({ label, value, onChange, options, allLabel }: { label: string; value: string; onChange: (v: string) => void; options: string[][]; allLabel?: string }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className={cn('w-auto min-w-28', value !== ALL && 'border-brand-border text-foreground')} aria-label={label}>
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

function EpicCard({
  projectId,
  epic,
  items,
  query,
  draggable,
  selected,
  onToggle,
  onOpen,
  onAdd,
  onEdit,
}: {
  projectId: string;
  epic: EpicDto;
  items: ItemDto[];
  query: string;
  draggable: boolean;
  selected: string[];
  onToggle: (id: string) => void;
  onOpen: (item: ItemDto) => void;
  onAdd: () => void;
  onEdit: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: epic.id });
  const remove = useRemoveEpic(projectId);
  return (
    <section aria-label={epic.title} className={cn('overflow-hidden rounded-2xl border bg-fill-faint transition-colors', isOver && 'border-brand-border')}>
      <header className="flex items-center gap-3 border-b px-4 py-3">
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 className="truncate text-[14.5px] font-medium tracking-tight text-foreground">{epic.title}</h2>
          {epic.description ? <p className="truncate text-[12.5px] text-muted-foreground">{epic.description}</p> : null}
        </div>
        <span className="shrink-0 text-[12.5px] text-muted-foreground">
          {plural(epic.items.filter((i) => i.status === 'ACTIVE').length, 'item')} · <span className="font-mono text-foreground">{epic.points}</span> pt
        </span>
        <Button size="icon-sm" variant="ghost" aria-label={`Add an item to ${epic.title}`} onClick={onAdd}>
          <Add className="size-4" />
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label={`More for ${epic.title}`}>
              <More className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onEdit}>
              <Edit2 className="size-4" />
              Edit
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={async () => {
                if (await confirm({ title: `Delete “${epic.title}”?`, description: `Its ${plural(epic.items.length, 'item')} are deleted too.`, confirmLabel: 'Delete', destructive: true })) remove.mutate(epic.id);
              }}
              className="text-danger-muted"
            >
              <Trash className="size-4" />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <SortableContext id={epic.id} items={items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
        <ul ref={setNodeRef} className="flex min-h-12 flex-col divide-y">
          {items.map((item) => (
            <ItemRow key={item.id} item={item} query={query} draggable={draggable} selected={selected.includes(item.id)} onToggle={() => onToggle(item.id)} onOpen={() => onOpen(item)} />
          ))}
          {!items.length ? <li className="px-4 py-3 text-[13px] text-subtle-foreground">Empty: drop items here, or add one.</li> : null}
        </ul>
      </SortableContext>
    </section>
  );
}

function ItemRow({ item, query, draggable, selected, onToggle, onOpen }: { item: ItemDto; query: string; draggable: boolean; selected: boolean; onToggle: () => void; onOpen: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id, disabled: !draggable });
  const descoped = item.status === 'DESCOPED';
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn('group relative flex items-center gap-3 bg-fill-faint px-3 py-2.5 hover:bg-fill', isDragging && 'z-10 opacity-80 shadow-lg', selected && 'bg-brand-subtle/30', descoped && 'opacity-55')}
    >
      {draggable ? (
        <button type="button" aria-label={`Move “${item.title}”`} className="-ml-1 hidden cursor-grab touch-none rounded px-0.5 text-subtle-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 sm:block" {...attributes} {...listeners}>
          <span aria-hidden className="grid grid-cols-2 gap-0.5">
            {Array.from({ length: 6 }).map((_, n) => (
              <span key={n} className="size-[3px] rounded-full bg-current" />
            ))}
          </span>
        </button>
      ) : null}
      <input type="checkbox" checked={selected} onChange={onToggle} aria-label={`Select “${item.title}”`} className="size-4 shrink-0 accent-brand" />
      <PointsBadge points={item.points} />
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 flex-col gap-0.5 text-left outline-none focus-visible:rounded-md focus-visible:ring-3 focus-visible:ring-ring/50">
        <span className="flex min-w-0 items-center gap-2">
          <span className={cn('shrink-0 text-[11px] font-medium uppercase', item.type === 'STORY' ? 'text-brand-muted' : 'text-subtle-foreground')}>{item.type === 'STORY' ? 'Story' : 'Task'}</span>
          <span className={cn('truncate text-[13.5px] text-foreground', descoped && 'line-through')}>
            <Highlight text={item.title} query={query} />
          </span>
        </span>
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 text-[11.5px] text-subtle-foreground">
          {item.requirementCodes.length ? (
            <span className="font-mono">
              <Highlight text={item.requirementCodes.join(' ')} query={query} />
            </span>
          ) : item.isTemplate ? (
            <span>standard item</span>
          ) : (
            <span className="text-warning-muted">covers no requirement</span>
          )}
          {item.dependsOn.length ? <span>waits for {item.dependsOn.length}</span> : null}
        </span>
      </button>
      {item.needsReview ? (
        <span title={item.reviewNote ?? 'Check this item'} className="flex shrink-0 items-center gap-1 text-[11px] text-warning-muted">
          <Warning2 className="size-3.5" />
          <span className="hidden md:inline">to check</span>
        </span>
      ) : item.unresolvedDeps.length ? (
        <span title={`Unknown dependencies: ${item.unresolvedDeps.join(', ')}`} className="shrink-0 text-warning-muted">
          <Warning2 className="size-3.5" />
        </span>
      ) : null}
      <RolePill role={item.role} className="hidden sm:inline-flex" />
      <PriorityPill priority={item.priority} />
    </li>
  );
}
