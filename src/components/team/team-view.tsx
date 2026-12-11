'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Add, ArrowDown2, ArrowRight2, CloseCircle } from 'iconsax-react';
import { toast } from 'sonner';
import { StepHeader } from '~/components/project/step-header';
import { stepLabel } from '~/constants/steps';
import { DatePicker } from '~/components/shared/date-picker';
import { MultiDatePicker } from '~/components/shared/multi-date-picker';
import { FormError } from '~/components/forms/form-field';
import { Button } from '~/components/ui/button';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel, DropdownMenuTrigger } from '~/components/ui/dropdown-menu';
import { Field, FieldDescription, FieldError, FieldLabel } from '~/components/ui/field';
import { Input } from '~/components/ui/input';
import { Skeleton } from '~/components/ui/skeleton';
import { useBacklog, useSaveTeam, useTeam } from '~/hooks/data';
import { getErrorMessage } from '~/lib/api-errors';
import { addDays, toIso, weekday } from '~/lib/planner/dates';
import { roleCapacity } from '~/lib/planner/planner';
import { cn } from '~/lib/utils';
import { teamBody } from '~/schemas/plan';
import type { TeamDto } from '~/types';

type Row = { role: string; people: string; velocity: string; alsoDoes: string[] };
type Draft = { rows: Row[]; sprintWeeks: 1 | 2; startDate: string | null; focus: string; deadline: string | null; nonWorkingDays: string[] };

/**
 * Points one person delivers per week. A team coding with Claude Code (or a
 * similar assistant) turns routine screens, APIs and tests around much
 * faster: the presets say so explicitly instead of hiding it in estimates.
 */
const PACES = [
  { key: 'classic', label: 'Classic', perWeek: 8, hint: 'Hand-written code, the usual Scrum pace.' },
  { key: 'ai-assisted', label: 'AI-assisted', perWeek: 16, hint: 'Developers use an AI assistant for part of the work.' },
  { key: 'ai-first', label: 'AI-first', perWeek: 24, hint: 'Most code is written with Claude Code or similar, reviewed by the team.' },
] as const;
const DEFAULT_PER_WEEK = 24;

/** A role that sounds full-stack helps every other role except QA by default. */
const helpsByDefault = (role: string, all: string[]) =>
  /^(dev|developer|developers|full-?stack)$/.test(role) ? all.filter((r) => r !== role && !/qa|test/.test(r)) : [];

const nextMonday = () => {
  const today = toIso(Date.now());
  return addDays(today, (8 - weekday(today)) % 7 || 7);
};

function initial(team: TeamDto): Draft {
  const s = team.settings;
  const weeks = (s?.sprintWeeks ?? 1) as 1 | 2;
  const known = new Map(team.roles.map((r) => [r.role, r]));
  const roles = [...team.roles.map((r) => r.role), ...team.projectRoles.filter((r) => !known.has(r))];
  return {
    rows: roles.map((role) => {
      const saved = known.get(role);
      return saved
        ? { role, people: String(saved.people), velocity: String(saved.velocity), alsoDoes: saved.alsoDoes }
        : { role, people: '1', velocity: String(DEFAULT_PER_WEEK * weeks), alsoDoes: helpsByDefault(role, roles) };
    }),
    sprintWeeks: weeks,
    startDate: s?.startDate ?? nextMonday(),
    focus: String(Math.round((s?.focusFactor ?? 0.8) * 100)),
    deadline: s?.deadline ?? null,
    nonWorkingDays: s?.nonWorkingDays ?? [],
  };
}

/** Step 5 (spec §3.3): who builds it, at what pace, on which calendar. */
export function TeamView({ projectId }: { projectId: string }) {
  const team = useTeam(projectId);
  if (!team.data) return <Skeleton className="h-96 rounded-2xl" />;
  return <TeamForm key={JSON.stringify(team.data)} projectId={projectId} team={team.data} />;
}

function TeamForm({ projectId, team }: { projectId: string; team: TeamDto }) {
  const router = useRouter();
  const save = useSaveTeam(projectId);
  const backlog = useBacklog(projectId);
  const [draft, setDraft] = React.useState<Draft>(() => initial(team));
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [formError, setFormError] = React.useState<string | null>(null);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const setRow = <K extends keyof Row>(i: number, key: K, value: Row[K]) => set('rows', draft.rows.map((r, n) => (n === i ? { ...r, [key]: value } : r)));
  const names = draft.rows.map((r) => r.role.trim().toLowerCase()).filter(Boolean);
  const pace = PACES.find((p) => draft.rows.every((r) => Number(r.velocity) === p.perWeek * draft.sprintWeeks));
  const setPace = (perWeek: number) => set('rows', draft.rows.map((r) => ({ ...r, velocity: String(perWeek * draft.sprintWeeks) })));

  const focus = Number(draft.focus) / 100;
  const capacity = draft.rows.map((r) => ({
    role: r.role.trim().toLowerCase(),
    points: roleCapacity({ role: r.role, people: Number(r.people) || 0, velocity: Number(r.velocity) || 0 }, { sprintWeeks: draft.sprintWeeks, startDate: '', focusFactor: focus || 0, nonWorkingDays: [] }),
  }));
  const total = capacity.reduce((n, c) => n + c.points, 0);
  const usedRoles = new Set(backlog.data?.epics.flatMap((e) => e.items.filter((i) => i.status === 'ACTIVE').map((i) => i.role)) ?? []);
  const canDo = (role: string) =>
    capacity.some((c, i) => c.points > 0 && (c.role === role || draft.rows[i]!.alsoDoes.includes(role)));
  const missing = [...usedRoles].filter((r) => !canDo(r));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});
    setFormError(null);
    const body = {
      roles: draft.rows
        .filter((r) => r.role.trim())
        .map((r) => ({ role: r.role, people: Number(r.people), velocity: Number(r.velocity), alsoDoes: r.alsoDoes.filter((a) => names.includes(a)) })),
      sprintWeeks: draft.sprintWeeks,
      startDate: draft.startDate ?? '',
      focusFactor: Number(draft.focus) / 100,
      deadline: draft.deadline,
      nonWorkingDays: draft.nonWorkingDays,
    };
    const parsed = teamBody.safeParse(body);
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const i of parsed.error.issues) next[i.path.join('.')] ??= i.message;
      return setErrors(next);
    }
    try {
      const saved = await save.mutateAsync(parsed.data);
      toast.success('Team saved', saved.clearedMoves ? { description: `The sprints changed: ${saved.clearedMoves} item${saved.clearedMoves === 1 ? '' : 's'} moved by hand went back to the planner.` } : undefined);
      router.push(`/projects/${projectId}/plan`);
    } catch (err) {
      setFormError(getErrorMessage(err));
    }
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col">
      <StepHeader
        step={stepLabel('team')}
        title="Team and capacity"
        description="Who builds it, how many points each person delivers per sprint, and the calendar. The planner fills the sprints from this."
        actions={
          team.settings ? (
            <Button variant="outline" asChild>
              <Link href={`/projects/${projectId}/plan`}>
                Plan
                <ArrowRight2 className="size-4" />
              </Link>
            </Button>
          ) : null
        }
      />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-w-0 flex-col gap-6">
          <section className="flex min-w-0 flex-col gap-4 rounded-2xl border bg-fill-faint p-5">
            <div className="flex flex-col gap-1">
              <h2 className="text-[15px] tracking-tight">Roles</h2>
              <p className="text-[13px] text-muted-foreground">
                Velocity: the points one person of that role delivers in a full sprint. Pick the team’s pace, then adjust a role after a few sprints. “Also does”: the other roles’ items it picks up when they’re full, like a full-stack developer.
              </p>
            </div>
            <div className="flex flex-col gap-2">
              <div role="radiogroup" aria-label="Team pace" className="flex w-fit max-w-full flex-wrap rounded-lg border bg-fill p-0.5">
                {PACES.map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    role="radio"
                    aria-checked={pace?.key === p.key}
                    onClick={() => setPace(p.perWeek)}
                    className={cn('rounded-md px-3 py-1.5 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring/50', pace?.key === p.key ? 'bg-fill-raised text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground')}
                  >
                    {p.label} <span className="font-mono text-xs text-subtle-foreground">{p.perWeek}/wk</span>
                  </button>
                ))}
              </div>
              <p className="text-xs text-subtle-foreground">{pace ? pace.hint : 'Custom pace: velocities set by hand.'} Points per person per week; a 2-week sprint doubles them.</p>
            </div>
            <div className="min-w-0 overflow-x-auto">
              <table className="w-full min-w-[600px] table-fixed text-[13px]">
                <thead>
                  <tr className="text-left text-xs text-subtle-foreground">
                    <th className="pb-2 font-normal">Role</th>
                    <th className="w-20 pb-2 font-normal">People</th>
                    <th className="w-24 pb-2 font-normal">Velocity</th>
                    <th className="w-48 pb-2 font-normal">Also does</th>
                    <th className="w-20 pb-2 text-right font-normal">Per sprint</th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody>
                  {draft.rows.map((r, i) => (
                    <tr key={i} className="align-top">
                      <td className="py-1 pr-2">
                        <Input aria-label={`Role ${i + 1}`} value={r.role} onChange={(e) => setRow(i, 'role', e.target.value)} aria-invalid={Boolean(errors[`roles.${i}.role`]) || undefined} />
                        {errors[`roles.${i}.role`] ? <p className="pt-1 text-xs text-destructive">{errors[`roles.${i}.role`]}</p> : null}
                      </td>
                      <td className="py-1 pr-2">
                        <Input aria-label={`People in ${r.role || `role ${i + 1}`}`} inputMode="numeric" value={r.people} onChange={(e) => setRow(i, 'people', e.target.value)} aria-invalid={Boolean(errors[`roles.${i}.people`]) || undefined} />
                      </td>
                      <td className="py-1 pr-2">
                        <Input aria-label={`Velocity of ${r.role || `role ${i + 1}`}`} inputMode="numeric" value={r.velocity} onChange={(e) => setRow(i, 'velocity', e.target.value)} aria-invalid={Boolean(errors[`roles.${i}.velocity`]) || undefined} />
                      </td>
                      <td className="py-1 pr-2">
                        <AlsoDoes role={r.role.trim().toLowerCase()} value={r.alsoDoes} options={names} onChange={(v) => setRow(i, 'alsoDoes', v)} />
                      </td>
                      <td className="py-1 text-right align-middle font-mono tabular-nums text-foreground">{capacity[i]!.points}</td>
                      <td className="py-1 pl-1 align-middle">
                        <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove ${r.role || 'this role'}`} disabled={draft.rows.length <= 1} onClick={() => set('rows', draft.rows.filter((_, n) => n !== i))}>
                          <CloseCircle className="size-4" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {errors.roles ? <p className="text-[13px] text-destructive">{errors.roles}</p> : null}
            <Button type="button" variant="ghost" size="sm" className="w-fit" onClick={() => set('rows', [...draft.rows, { role: '', people: '1', velocity: String((pace?.perWeek ?? DEFAULT_PER_WEEK) * draft.sprintWeeks), alsoDoes: [] }])}>
              <Add className="size-4" />
              Role
            </Button>
          </section>

          <section className="grid gap-5 rounded-2xl border bg-fill-faint p-5 sm:grid-cols-2">
            <Field>
              <FieldLabel>Sprint length</FieldLabel>
              <div role="radiogroup" aria-label="Sprint length" className="flex w-fit self-start rounded-lg border bg-fill p-0.5">
                {([1, 2] as const).map((w) => (
                  <button
                    key={w}
                    type="button"
                    role="radio"
                    aria-checked={draft.sprintWeeks === w}
                    onClick={() => {
                      // Velocities follow the sprint length.
                      const factor = w / draft.sprintWeeks;
                      setDraft((d) => ({ ...d, sprintWeeks: w, rows: d.rows.map((r) => ({ ...r, velocity: String(Math.max(1, Math.round((Number(r.velocity) || 0) * factor))) })) }));
                    }}
                    className={cn('rounded-md px-3 py-1.5 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring/50', draft.sprintWeeks === w ? 'bg-fill-raised text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground')}
                  >
                    {w === 1 ? '1 week' : '2 weeks'}
                  </button>
                ))}
              </div>
            </Field>
            <Field data-invalid={errors.startDate ? true : undefined}>
              <FieldLabel htmlFor="start-date">First sprint starts</FieldLabel>
              <DatePicker id="start-date" value={draft.startDate} onChange={(v) => set('startDate', v)} clearable={false} aria-invalid={Boolean(errors.startDate)} />
              <FieldError errors={errors.startDate ? [{ message: errors.startDate }] : []} />
            </Field>
            <Field data-invalid={errors.focusFactor ? true : undefined}>
              <FieldLabel htmlFor="focus">Focus factor</FieldLabel>
              <div className="flex items-center gap-3">
                <input id="focus" type="range" min={30} max={100} step={5} value={draft.focus} onChange={(e) => set('focus', e.target.value)} className="w-full accent-brand" />
                <span className="w-12 shrink-0 text-right font-mono text-[13px] text-foreground">{draft.focus}%</span>
              </div>
              <FieldDescription>Time spent on planned work. The rest goes to meetings, reviews and bugs.</FieldDescription>
            </Field>
            <Field data-invalid={errors.deadline ? true : undefined}>
              <FieldLabel htmlFor="deadline">Deadline (optional)</FieldLabel>
              <DatePicker id="deadline" value={draft.deadline} onChange={(v) => set('deadline', v)} placeholder="No deadline" aria-invalid={Boolean(errors.deadline)} />
              {errors.deadline ? <FieldError errors={[{ message: errors.deadline }]} /> : <FieldDescription>The plan says whether it’s met, and what to change if not.</FieldDescription>}
            </Field>
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor="days-off">Non-working days (optional)</FieldLabel>
              <MultiDatePicker id="days-off" value={draft.nonWorkingDays} onChange={(v) => set('nonWorkingDays', v)} defaultMonth={draft.startDate ?? undefined} />
              <FieldDescription>Public holidays and team days off. Weekends are already excluded.</FieldDescription>
            </Field>
          </section>
          <FormError message={formError} />
        </div>

        <aside className="flex min-w-0 flex-col gap-4 xl:sticky xl:top-2 xl:self-start">
          <div className="flex flex-col gap-3 rounded-2xl border bg-fill-faint p-5">
            <p className="text-xs text-subtle-foreground">Team velocity per sprint</p>
            <p className="font-mono text-3xl tabular-nums text-foreground">{total}</p>
            <ul className="flex flex-col gap-1.5 text-[13px]">
              {capacity
                .filter((c) => c.role)
                .map((c) => (
                  <li key={c.role} className="flex items-center gap-2">
                    <span className="w-20 truncate text-muted-foreground">{c.role}</span>
                    <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-fill-raised">
                      <span className="block h-full rounded-full bg-brand" style={{ width: `${total ? (c.points / total) * 100 : 0}%` }} />
                    </span>
                    <span className="w-8 text-right font-mono text-foreground">{c.points}</span>
                  </li>
                ))}
            </ul>
            {backlog.data?.totals.points && total ? (
              <p className="text-[13px] text-muted-foreground">
                {backlog.data.totals.points} points of backlog: at least {Math.ceil(backlog.data.totals.points / total)} sprints if every role could take any item. The plan shows the real count.
              </p>
            ) : null}
            {missing.length ? <p className="text-[13px] text-warning-muted">Items need {missing.join(', ')}: add people for {missing.length === 1 ? 'it' : 'them'}, or the plan can’t place them.</p> : null}
          </div>
          <Button type="submit" size="lg" loading={save.isPending}>
            Save and plan the sprints
            <ArrowRight2 className="size-4" />
          </Button>
        </aside>
      </div>
    </form>
  );
}

/** The other roles whose items this role picks up when their own role is full. */
function AlsoDoes({ role, value, options, onChange }: { role: string; value: string[]; options: string[]; onChange: (value: string[]) => void }) {
  const others = options.filter((o) => o !== role);
  const shown = value.filter((v) => others.includes(v));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" className="h-9 w-full justify-between px-2.5 font-normal" aria-label={`Roles ${role || 'this role'} also does`} disabled={!others.length}>
          <span className={cn('truncate', !shown.length && 'text-subtle-foreground')}>{shown.length ? shown.join(', ') : 'Only its own'}</span>
          <ArrowDown2 className="size-3.5 shrink-0 text-subtle-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuLabel className="text-xs font-normal text-subtle-foreground">Picks up these items when their role is full</DropdownMenuLabel>
        {others.map((o) => (
          <DropdownMenuCheckboxItem
            key={o}
            checked={shown.includes(o)}
            onSelect={(e) => e.preventDefault()}
            onCheckedChange={(checked) => onChange(checked ? [...shown, o].sort() : shown.filter((v) => v !== o))}
          >
            {o}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
