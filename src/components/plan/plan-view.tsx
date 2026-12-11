'use client';

import * as React from 'react';
import Link from 'next/link';
import { DndContext, KeyboardSensor, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { ArrowRight2, Calendar2, Danger, Edit2, Flag2, Lock1, MagicStar, Scissor, TickCircle, UserAdd, Warning2 } from 'iconsax-react';
import { toast } from 'sonner';
import { JobProgress } from '~/components/project/job-progress';
import { StepHeader } from '~/components/project/step-header';
import { stepLabel } from '~/constants/steps';
import { EmptyState } from '~/components/shared/empty-state';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '~/components/ui/dialog';
import { Input } from '~/components/ui/input';
import { Skeleton } from '~/components/ui/skeleton';
import { Textarea } from '~/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '~/components/ui/tooltip';
import { isRunning, useJob, useNameSprints, usePinItem, usePlan, useRenameSprint, useUnpinAll } from '~/hooks/data';
import { getErrorMessage } from '~/lib/api-errors';
import { formatDay, plural } from '~/lib/format';
import { cn } from '~/lib/utils';
import type { SprintPlan } from '~/lib/planner/planner';
import type { PlanDto, SprintName } from '~/types';
import { PointsBadge, PriorityPill } from '~/components/backlog/pills';

type OkPlan = Extract<PlanDto, { state: 'ok' }>;

/**
 * Step 6 (spec §3.4–3.5): the plan comes from deterministic code (same input,
 * same plan). Drag an item to another sprint to pin it there: the plan warns
 * when that breaks a dependency or overloads a role, but allows it.
 */
export function PlanView({ projectId }: { projectId: string }) {
  const plan = usePlan(projectId);
  const job = useJob(projectId, 'NAME_SPRINTS');
  const name = useNameSprints(projectId);
  const unpin = useUnpinAll(projectId);
  const data = plan.data;

  return (
    <div className="flex flex-col">
      <StepHeader
        step={stepLabel('plan')}
        title="Sprint plan"
        description="Computed by plain code from the backlog and the team: dependencies first, then priority, within each role’s capacity. The same input always gives the same plan."
        actions={
          data?.state === 'ok' ? (
            <>
              {Object.values(data.items).some((i) => i.pinned) ? (
                <Button variant="ghost" loading={unpin.isPending} onClick={() => unpin.mutate(undefined, { onSuccess: () => toast.success('Every item is back with the planner') })}>
                  Undo manual moves
                </Button>
              ) : null}
              <Button variant="outline" loading={name.isPending} disabled={isRunning(job)} onClick={() => name.mutate(undefined, { onError: (e) => toast.error(getErrorMessage(e)) })}>
                <MagicStar className="size-4" />
                {Object.keys(data.names).length ? 'Rename the sprints' : 'Name the sprints'}
              </Button>
              <Button asChild>
                <Link href={`/projects/${projectId}/coverage`}>
                  Coverage
                  <ArrowRight2 className="size-4" />
                </Link>
              </Button>
            </>
          ) : null
        }
      />
      <JobProgress job={job} label="Naming the sprints" className="mb-5" />
      {data?.state === 'ok' && data.staleNames > 0 && !isRunning(job) ? (
        <p className="mb-5 flex items-start gap-2 rounded-xl border bg-fill-faint px-4 py-3 text-[13px] text-muted-foreground">
          <Warning2 className="mt-0.5 size-4 shrink-0 text-warning-muted" />
          <span>
            The plan changed since the sprints were named, so names that no longer match their sprint are hidden. Name the sprints again to get names and goals for what each sprint now holds.
          </span>
        </p>
      ) : null}
      {!data ? (
        <Skeleton className="h-96 rounded-2xl" />
      ) : data.state === 'not-ready' ? (
        <EmptyState
          icon={Calendar2}
          title="Not ready to plan"
          description={data.reason}
          action={
            <Button asChild>
              <Link href={`/projects/${projectId}/${data.reason.includes('team') ? 'team' : 'backlog'}`}>{data.reason.includes('team') ? 'Describe the team' : 'Backlog'}</Link>
            </Button>
          }
        />
      ) : data.state === 'invalid' ? (
        <div className="flex flex-col gap-3">
          <p className="text-[14px] text-foreground">The plan can’t be computed yet:</p>
          <ul className="flex flex-col gap-2">
            {data.errors.map((e, i) => (
              <li key={i} className="flex gap-2.5 rounded-xl border border-danger/25 bg-danger-subtle px-3.5 py-3 text-[13px] text-danger-muted">
                <Danger className="mt-0.5 size-4 shrink-0" />
                <span className="flex-1">{e.message}</span>
                <Link className="shrink-0 underline underline-offset-4" href={`/projects/${projectId}/${e.kind === 'NO_PEOPLE' ? 'team' : 'backlog'}`}>
                  {e.kind === 'NO_PEOPLE' ? 'Team' : 'Backlog'}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <PlanBody projectId={projectId} data={data} />
      )}
    </div>
  );
}

function PlanBody({ projectId, data }: { projectId: string; data: OkPlan }) {
  const { plan } = data;
  const [renaming, setRenaming] = React.useState<number | null>(null);
  const deadline = plan.deadline;
  return (
    <div className="flex flex-col gap-5">
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Tile label="End date" value={formatDay(plan.endDate)} tone={deadline ? (deadline.met ? 'good' : 'bad') : undefined} />
        <Tile label="Sprints" value={`${plan.sprints.length} × ${data.sprintWeeks} wk`} />
        <Tile label="Points" value={plan.totalPoints} />
        <Tile label="Team velocity" value={`${plan.teamVelocity} / sprint`} />
        <Tile
          label="Deadline"
          value={deadline ? formatDay(deadline.date) : '—'}
          hint={deadline ? (deadline.met ? 'Met' : `${plural(deadline.daysLate, 'working day')} late`) : 'None set'}
          tone={deadline ? (deadline.met ? 'good' : 'bad') : undefined}
        />
      </dl>

      {data.whatIf && !data.whatIf.met ? <WhatIfPanel data={data} /> : null}

      {plan.warnings.length ? (
        <details className="group rounded-xl border bg-fill-faint px-4 py-3 text-[13px]" open={plan.warnings.length <= 3}>
          <summary className="flex cursor-pointer list-none items-center gap-2 text-foreground">
            <Warning2 className="size-4 text-warning-muted" />
            {plural(plan.warnings.length, 'thing')} to know about this plan
          </summary>
          <ul className="mt-2.5 flex flex-col gap-1.5 pl-6 text-muted-foreground">
            {plan.warnings.map((w, i) => (
              <li key={i} className="list-disc">
                {w.message}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <SprintBoard projectId={projectId} data={data} onRename={setRenaming} />
      <RenameDialog projectId={projectId} index={renaming} current={renaming !== null ? data.names[renaming] : undefined} onOpenChange={(open) => !open && setRenaming(null)} />
    </div>
  );
}

function Tile({ label, value, hint, tone }: { label: string; value: React.ReactNode; hint?: string; tone?: 'good' | 'bad' }) {
  return (
    <div className={cn('flex flex-col gap-1 rounded-xl border bg-fill-faint px-4 py-3', tone === 'good' && 'border-success/25', tone === 'bad' && 'border-danger/25')}>
      <dt className="text-xs text-subtle-foreground">{label}</dt>
      <dd className={cn('font-mono text-lg tabular-nums text-foreground', tone === 'bad' && 'text-danger-muted')}>{value}</dd>
      {hint ? <dd className={cn('text-xs', tone === 'good' ? 'text-success-muted' : tone === 'bad' ? 'text-danger-muted' : 'text-subtle-foreground')}>{hint}</dd> : null}
    </div>
  );
}

/** Spec §3.5: add people, cut scope, or move the date. All three come from the planner. */
function WhatIfPanel({ data }: { data: OkPlan }) {
  const w = data.whatIf!;
  const people = Object.values(data.plan.capacityPerSprint).length;
  const cutItems = w.cutScope?.itemIds.map((id) => data.items[id]!).filter(Boolean) ?? [];
  return (
    <section aria-label="Making the deadline" className="flex flex-col gap-4 rounded-2xl border border-danger/25 bg-danger-subtle/30 p-5">
      <p className="text-[14.5px] leading-relaxed text-foreground">
        With this team you finish on <strong>{formatDay(w.endDate)}</strong>. To make <strong>{formatDay(w.deadline)}</strong>:
      </p>
      <div className="grid gap-3 lg:grid-cols-3">
        <Option icon={UserAdd} title="Add capacity">
          {w.addCapacity.length ? (
            <ul className="flex flex-col gap-1.5">
              {w.addCapacity.map((o, i) => (
                <li key={i}>
                  {o.role ? (
                    <>
                      +{plural(o.extraPeople, `${o.role} developer`)}
                    </>
                  ) : (
                    <>+{o.extraPeople} in every role ({people} roles)</>
                  )}{' '}
                  <span className="text-subtle-foreground">→ ends {formatDay(o.endDate, 'd MMM')}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p>Up to 5 more people per role isn’t enough: dependencies set the pace.</p>
          )}
        </Option>
        <Option icon={Scissor} title="Cut scope">
          {w.cutScope ? (
            <div className="flex flex-col gap-2">
              <p>
                Drop {plural(cutItems.length, 'item')} ({w.cutScope.points} points) <span className="text-subtle-foreground">→ ends {formatDay(w.cutScope.endDate, 'd MMM')}</span>
              </p>
              <ul className="flex flex-col gap-1 text-[12.5px]">
                {cutItems.map((i) => (
                  <li key={i.id} className="flex items-center gap-2">
                    <PriorityPill priority={i.priority} />
                    <span className="truncate">{i.title}</span>
                  </li>
                ))}
              </ul>
              {w.uncoveredByCut.length ? (
                <p className="text-[12.5px] text-warning-muted">Leaves uncovered: {w.uncoveredByCut.map((r) => r.code).join(', ')}</p>
              ) : (
                <p className="text-[12.5px] text-subtle-foreground">Every requirement stays covered.</p>
              )}
            </div>
          ) : (
            <p>{w.cutScopeBlocked}</p>
          )}
        </Option>
        <Option icon={Flag2} title="Move the date">
          <p>
            The earliest realistic date with the current team is <strong>{formatDay(w.endDate)}</strong>.
          </p>
        </Option>
      </div>
    </section>
  );
}

function Option({ icon: Icon, title, children }: { icon: typeof Flag2; title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 rounded-xl border bg-fill-faint p-4 text-[13px] text-muted-foreground">
      <h3 className="flex items-center gap-2 text-[13.5px] font-medium text-foreground">
        <Icon className="size-4 text-brand" />
        {title}
      </h3>
      {children}
    </div>
  );
}

function SprintBoard({ projectId, data, onRename }: { projectId: string; data: OkPlan; onRename: (index: number) => void }) {
  const pin = usePinItem(projectId);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor));
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over) return;
    const itemId = String(active.id);
    const sprint = Number(String(over.id).replace('sprint-', ''));
    if (data.plan.placement[itemId] === sprint) return;
    pin.mutate({ id: itemId, sprint }, { onSuccess: () => toast.success(`Moved to sprint ${sprint + 1}`) });
  };
  const roles = Object.keys(data.plan.capacityPerSprint);
  return (
    <DndContext sensors={sensors} onDragEnd={onDragEnd}>
      <div className="-mx-3 overflow-x-auto px-3 pb-3 scrollbar-thin sm:-mx-4 sm:px-4">
        <ol className="flex w-max gap-3 select-none">
          {data.plan.sprints.map((s) => (
            <SprintColumn key={s.index} sprint={s} data={data} roles={roles} name={data.names[s.index]} onRename={() => onRename(s.index)} onUnpin={(id) => pin.mutate({ id, sprint: null })} />
          ))}
        </ol>
      </div>
    </DndContext>
  );
}

function SprintColumn({ sprint, data, roles, name, onRename, onUnpin }: { sprint: SprintPlan; data: OkPlan; roles: string[]; name?: SprintName; onRename: () => void; onUnpin: (id: string) => void }) {
  const { setNodeRef, isOver } = useDroppable({ id: `sprint-${sprint.index}` });
  const points = sprint.itemIds.reduce((n, id) => n + (data.items[id]?.points ?? 0), 0);
  return (
    <li ref={setNodeRef} aria-label={`Sprint ${sprint.index + 1}`} className={cn('flex w-72 shrink-0 flex-col gap-3 rounded-2xl border bg-fill-faint p-3 transition-colors', isOver && 'border-brand-border bg-brand-subtle/30')}>
      <header className="flex flex-col gap-1 px-1">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[11px] text-brand-muted">SPRINT {sprint.index + 1}</span>
          <Button size="icon-xs" variant="ghost" aria-label={`Rename sprint ${sprint.index + 1}`} onClick={onRename}>
            <Edit2 />
          </Button>
        </div>
        <h3 className="text-[14px] leading-snug font-medium text-foreground">{name?.name ?? `Sprint ${sprint.index + 1}`}</h3>
        <p className="text-xs text-subtle-foreground">
          {formatDay(sprint.start, 'd MMM')} → {formatDay(sprint.end, 'd MMM')} · {sprint.workingDays} days · {points} pt
        </p>
        {name?.goal ? <p className="text-[12.5px] leading-relaxed text-muted-foreground">{name.goal}</p> : null}
      </header>
      <ul className="flex flex-col gap-1.5 px-1" aria-label="Load per role">
        {roles.map((role) => {
          const load = sprint.load[role]!;
          const over = load.used > load.capacity;
          return (
            <li key={role} className="flex items-center gap-2 text-[11.5px]">
              <span className="w-16 truncate text-muted-foreground">{role}</span>
              <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-fill-raised">
                <span className={cn('block h-full rounded-full', over ? 'bg-danger' : 'bg-brand')} style={{ width: `${load.capacity ? Math.min(100, (load.used / load.capacity) * 100) : load.used ? 100 : 0}%` }} />
              </span>
              <span className={cn('w-12 text-right font-mono', over ? 'text-danger-muted' : 'text-subtle-foreground')}>
                {load.used}/{load.capacity}
              </span>
            </li>
          );
        })}
      </ul>
      <ul className="flex min-h-16 flex-col gap-1.5">
        {sprint.itemIds.map((id) => (
          <PlanItem key={id} data={data} id={id} onUnpin={() => onUnpin(id)} />
        ))}
        {!sprint.itemIds.length ? <li className="rounded-lg border border-dashed px-3 py-4 text-center text-xs text-subtle-foreground">Nothing planned</li> : null}
      </ul>
    </li>
  );
}

function PlanItem({ data, id, onUnpin }: { data: OkPlan; id: string; onUnpin: () => void }) {
  const item = data.items[id]!;
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id });
  const warning = data.plan.warnings.find((w) => w.kind === 'PIN_BEFORE_DEPENDENCY' && w.itemId === id);
  const helper = data.plan.helpedBy?.[id];
  return (
    <li
      ref={setNodeRef}
      style={transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined}
      className={cn('flex cursor-grab touch-none items-center gap-2 rounded-lg border bg-fill px-2 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/50', isDragging && 'z-30 cursor-grabbing shadow-xl', warning && 'border-warning/40')}
      {...attributes}
      {...listeners}
      aria-label={`${item.title}, ${item.points} points, ${item.role}${helper ? `, done by ${helper}` : ''}. Drag to another sprint.`}
    >
      <PointsBadge points={item.points} className="size-5 text-[11px]" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[12.5px] text-foreground">{item.title}</span>
        <span className="truncate text-[11px] text-subtle-foreground">
          {item.role}
          {helper ? <span className="text-brand-muted"> → {helper}</span> : null} · {item.epic}
        </span>
      </span>
      {item.pinned ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="Moved by hand: give it back to the planner"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={onUnpin}
              className={cn('shrink-0 rounded p-0.5 outline-none hover:bg-fill-raised focus-visible:ring-2 focus-visible:ring-ring/50', warning ? 'text-warning-muted' : 'text-brand-muted')}
            >
              <Lock1 className="size-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent className="max-w-64">{warning ? warning.message : 'Moved by hand. Click to give it back to the planner.'}</TooltipContent>
        </Tooltip>
      ) : null}
    </li>
  );
}

function RenameDialog({ projectId, index, current, onOpenChange }: { projectId: string; index: number | null; current?: SprintName; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={index !== null} onOpenChange={onOpenChange}>
      <DialogContent className="window rounded-2xl! sm:max-w-lg">
        {index !== null ? <RenameBody key={index} projectId={projectId} index={index} current={current} onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function RenameBody({ projectId, index, current, onDone }: { projectId: string; index: number; current?: SprintName; onDone: () => void }) {
  const rename = useRenameSprint(projectId);
  const [name, setName] = React.useState(current?.name ?? `Sprint ${index + 1}`);
  const [goal, setGoal] = React.useState(current?.goal ?? '');
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        rename.mutate({ index, body: { name: name.trim(), goal: goal.trim() } }, { onSuccess: () => (toast.success('Sprint renamed'), onDone()) });
      }}
    >
      <DialogHeader>
        <DialogTitle>Sprint {index + 1}</DialogTitle>
        <DialogDescription>A short name, and a goal the client understands: what works at the end of the sprint.</DialogDescription>
      </DialogHeader>
      <Input aria-label="Sprint name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
      <Textarea aria-label="Sprint goal" value={goal} onChange={(e) => setGoal(e.target.value)} maxLength={400} placeholder="Patients can book and cancel an appointment." />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" loading={rename.isPending}>
          <TickCircle className="size-4" />
          Save
        </Button>
      </div>
    </form>
  );
}
