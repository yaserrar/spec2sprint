'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Add, Layer, Trash } from 'iconsax-react';
import { toast } from 'sonner';
import { FormError } from '~/components/forms/form-field';
import { DatePicker } from '~/components/shared/date-picker';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '~/components/ui/dialog';
import { Field, FieldDescription, FieldLabel } from '~/components/ui/field';
import { Input } from '~/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select';
import { Skeleton } from '~/components/ui/skeleton';
import { useActionToBacklog, useBacklog, useCreateRiskAction, usePlan, useProject, useRemoveRiskAction, useTeam, useUpdateRiskAction } from '~/hooks/data';
import { ACTION_KIND_LABEL, ACTION_KINDS, POINTS, type ActionKind } from '~/lib/ai-schemas';
import { getErrorMessage } from '~/lib/api-errors';
import { isBacklogAction, MITIGATION_EPIC_TITLE, mitigationItem } from '~/lib/risk/mitigation';
import { actionToBacklogBody, riskActionBody, type RiskActionPatch } from '~/schemas/risks';
import type { PlanConfig } from '~/lib/planner/planner';
import type { EpicDto, RiskActionDto, RiskDto, TeamRoleDto } from '~/types';
import { ownerText } from './risk-ui';
import { useReturnFocus } from '~/hooks/use-return-focus';

const MAX_ACTIONS = 6;
const onError = (e: unknown) => toast.error(getErrorMessage(e));

/**
 * A risk's mitigation actions (test-plan spec §3.6, §3.8): text, kind, due date
 * (date picker), done; a spike, buffer or task goes to the backlog in one
 * click, then shows its item and sprint. Each change is saved at once.
 */
export function RiskActions({ projectId, risk }: { projectId: string; risk: RiskDto }) {
  const [toBacklog, setToBacklog] = React.useState<RiskActionDto | null>(null);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-[13px] font-medium text-foreground">Actions</h3>
        <span className="text-xs text-subtle-foreground">
          {risk.actions.filter((a) => a.done).length}/{risk.actions.length} done
        </span>
      </div>
      {risk.actions.length ? (
        <ul className="flex flex-col gap-2">
          {risk.actions.map((a) => (
            <ActionRow key={a.id} projectId={projectId} action={a} onToBacklog={() => setToBacklog(a)} />
          ))}
        </ul>
      ) : (
        <p className="text-[13px] text-subtle-foreground">No action yet. High and critical risks need one, with an owner.</p>
      )}
      {risk.actions.length < MAX_ACTIONS ? <NewAction projectId={projectId} riskId={risk.id} /> : <p className="text-xs text-subtle-foreground">Six actions at most.</p>}
      <ToBacklogDialog projectId={projectId} risk={risk} action={toBacklog} onOpenChange={(open) => !open && setToBacklog(null)} />
    </div>
  );
}

function ActionRow({ projectId, action, onToBacklog }: { projectId: string; action: RiskActionDto; onToBacklog: () => void }) {
  const update = useUpdateRiskAction(projectId);
  const remove = useRemoveRiskAction(projectId);
  const [text, setText] = React.useState(action.text);
  const save = (body: RiskActionPatch) => update.mutate({ id: action.id, body }, { onError });
  // The text last sent: Enter then blur save it once.
  const sent = React.useRef(action.text);
  const saveText = () => {
    const next = text.trim();
    if (!next) setText(action.text);
    else if (next !== action.text && next !== sent.current) {
      sent.current = next;
      save({ text: next });
    }
  };
  const id = React.useId();

  return (
    <li className="flex flex-col gap-2 rounded-xl border bg-fill-faint p-2.5">
      <div className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={action.done}
          onChange={(e) => save({ done: e.target.checked })}
          aria-label={`Done: ${action.text}`}
          className="size-4 shrink-0 accent-brand"
        />
        <Input
          aria-label="Action"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={saveText}
          onKeyDown={(e) => {
            // The row sits in the risk sheet's form: Enter saves the action, it doesn't submit the risk.
            if (e.key === 'Enter') {
              e.preventDefault();
              saveText();
            }
          }}
          className={action.done ? 'text-muted-foreground line-through' : undefined}
        />
        <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove the action “${action.text}”`} loading={remove.isPending} onClick={() => remove.mutate(action.id, { onError })}>
          <Trash className="size-4" />
        </Button>
      </div>
      <div className="relative grid gap-2 pl-6 sm:grid-cols-2">
        <Select value={action.kind} onValueChange={(kind) => save({ kind: kind as ActionKind })}>
          <SelectTrigger aria-label={`Kind of “${action.text}”`} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {ACTION_KINDS.map((k) => (
              <SelectItem key={k} value={k} disabled={Boolean(action.item) && !isBacklogAction(k)}>
                {ACTION_KIND_LABEL[k]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <label htmlFor={`${id}-due`} className="sr-only">{`Due date of “${action.text}”`}</label>
        <DatePicker id={`${id}-due`} value={action.dueDate} onChange={(dueDate) => save({ dueDate })} placeholder="Due date" />
      </div>
      {action.item ? (
        <p className="flex min-w-0 items-center gap-1.5 pl-6 text-xs text-muted-foreground">
          <Layer className="size-3.5 shrink-0" />
          <span className="truncate">In the backlog: {action.item.title}</span>
          <span className="shrink-0 text-subtle-foreground">· {action.item.status === 'DESCOPED' ? 'descoped' : action.item.sprintIndex !== null ? `sprint ${action.item.sprintIndex + 1}` : 'not planned yet'}</span>
        </p>
      ) : isBacklogAction(action.kind) ? (
        <div className="pl-6">
          <Button type="button" size="xs" variant="outline" onClick={onToBacklog}>
            <Add className="size-3.5" />
            Add to backlog
          </Button>
        </div>
      ) : action.kind === 'DECISION' || action.kind === 'CONTRACT' ? (
        <p className="pl-6 text-xs text-subtle-foreground">For the steering committee and the contract, not the backlog.</p>
      ) : null}
    </li>
  );
}

function NewAction({ projectId, riskId }: { projectId: string; riskId: string }) {
  const create = useCreateRiskAction(projectId);
  const [text, setText] = React.useState('');
  const [kind, setKind] = React.useState<ActionKind>('TASK');
  const [dueDate, setDueDate] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const id = React.useId();

  const submit = () => {
    const parsed = riskActionBody.safeParse({ text, kind, dueDate });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check the action');
      return;
    }
    setError(null);
    create.mutate(
      { riskId, body: parsed.data },
      {
        onSuccess: () => {
          setText('');
          setDueDate(null);
        },
        onError: (e) => setError(getErrorMessage(e)),
      },
    );
  };

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-dashed p-2.5">
      <Input
        aria-label="New action"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            submit();
          }
        }}
        placeholder="Run a spike on the payment sandbox"
      />
      <div className="relative grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <Select value={kind} onValueChange={(v) => setKind(v as ActionKind)}>
          <SelectTrigger aria-label="Kind of the new action" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {ACTION_KINDS.map((k) => (
              <SelectItem key={k} value={k}>
                {ACTION_KIND_LABEL[k]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <label htmlFor={`${id}-due`} className="sr-only">
          Due date of the new action
        </label>
        <DatePicker id={`${id}-due`} value={dueDate} onChange={setDueDate} placeholder="Due date" />
        <Button type="button" variant="outline" onClick={submit} loading={create.isPending}>
          <Add className="size-4" />
          Add
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-xs text-danger-muted">
          {error}
        </p>
      ) : null}
    </div>
  );
}

const MITIGATION_EPIC = '__mitigation__';

/** "Add to backlog": role, points, epic and title, prefilled by code (`mitigationItem`). */
function ToBacklogDialog({ projectId, risk, action, onOpenChange }: { projectId: string; risk: RiskDto; action: RiskActionDto | null; onOpenChange: (open: boolean) => void }) {
  const focus = useReturnFocus();
  return (
    <Dialog open={Boolean(action)} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" {...focus}>
        {action ? <ToBacklogForm key={action.id} projectId={projectId} risk={risk} action={action} onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function ToBacklogForm({ projectId, risk, action, onDone }: { projectId: string; risk: RiskDto; action: RiskActionDto; onDone: () => void }) {
  const project = useProject(projectId);
  const team = useTeam(projectId);
  const plan = usePlan(projectId);
  const backlog = useBacklog(projectId);
  if (project.isPending || team.isPending || plan.isPending || backlog.isPending) {
    return (
      <div className="flex flex-col gap-4">
        <DialogHeader>
          <DialogTitle>Add to the backlog</DialogTitle>
          <DialogDescription>Reading the team and the plan…</DialogDescription>
        </DialogHeader>
        <Skeleton className="h-48 rounded-xl" />
      </div>
    );
  }
  const settings = team.data?.settings ?? null;
  return (
    <ToBacklogFields
      projectId={projectId}
      risk={risk}
      action={action}
      roles={project.data?.roles ?? []}
      team={team.data?.roles ?? []}
      config={settings ? { sprintWeeks: settings.sprintWeeks, startDate: settings.startDate, focusFactor: settings.focusFactor, nonWorkingDays: settings.nonWorkingDays, deadline: settings.deadline } : null}
      lastSprintIndex={plan.data?.state === 'ok' ? plan.data.plan.sprints.length - 1 : null}
      epics={(backlog.data?.epics ?? []).filter((e) => e.title !== MITIGATION_EPIC_TITLE)}
      onDone={onDone}
    />
  );
}

function ToBacklogFields({
  projectId,
  risk,
  action,
  roles,
  team,
  config,
  lastSprintIndex,
  epics,
  onDone,
}: {
  projectId: string;
  risk: RiskDto;
  action: RiskActionDto;
  roles: string[];
  team: TeamRoleDto[];
  config: PlanConfig | null;
  lastSprintIndex: number | null;
  epics: EpicDto[];
  onDone: () => void;
}) {
  const router = useRouter();
  const send = useActionToBacklog(projectId);
  const kind = isBacklogAction(action.kind) ? action.kind : 'TASK';
  const teamRoles = team.map((r) => r.role);
  const prefill = mitigationItem({ risk: { code: risk.code, title: risk.title, owner: risk.owner, shared: risk.clientVisible && risk.status !== 'DRAFT' }, action: { text: action.text, kind }, roles: teamRoles.length ? teamRoles : roles, team, config, lastSprintIndex });

  const [title, setTitle] = React.useState(prefill.title);
  const [role, setRole] = React.useState(roles.includes(prefill.role) ? prefill.role : (roles[0] ?? prefill.role));
  const [points, setPoints] = React.useState(String(prefill.points));
  const [epic, setEpic] = React.useState(MITIGATION_EPIC);
  const [error, setError] = React.useState<string | null>(null);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    // The dialog is portalled, but React events still bubble up the component tree: without this, the risk sheet's form submits too (and closes the sheet).
    event.stopPropagation();
    const parsed = actionToBacklogBody.safeParse({ epicId: epic === MITIGATION_EPIC ? null : epic, role, points: Number(points), title });
    if (!parsed.success) {
      setError(parsed.error.issues.map((i) => i.message).join(' · '));
      return;
    }
    setError(null);
    send.mutate(
      { id: action.id, body: parsed.data },
      {
        onSuccess: () => {
          toast.success(`Added to the backlog: ${parsed.data.title} (${parsed.data.points} ${parsed.data.points === 1 ? 'pt' : 'pts'})`, {
            action: { label: 'Backlog', onClick: () => router.push(`/projects/${projectId}/backlog`) },
          });
          onDone();
        },
        onError: (e) => setError(getErrorMessage(e)),
      },
    );
  };

  return (
    <form onSubmit={submit} noValidate className="flex min-w-0 flex-col gap-5">
      <DialogHeader>
        <DialogTitle>Add to the backlog</DialogTitle>
        <DialogDescription>
          A must-have task that mitigates {risk.code}.{' '}
          {kind === 'BUFFER' && prefill.pinnedSprint !== null ? 'A buffer is pinned to the last sprint, where slack is protected.' : 'The planner places it like any other item.'}
        </DialogDescription>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor="to-backlog-title">Title</FieldLabel>
        <Input id="to-backlog-title" value={title} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="to-backlog-role">Role</FieldLabel>
          <Select value={role} onValueChange={setRole} disabled={!roles.length}>
            <SelectTrigger id="to-backlog-role" className="w-full">
              <SelectValue placeholder="No role yet" />
            </SelectTrigger>
            <SelectContent position="popper">
              {roles.map((r) => (
                <SelectItem key={r} value={r}>
                  {ownerText(r, '')}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor="to-backlog-points">Points</FieldLabel>
          <Select value={points} onValueChange={setPoints}>
            <SelectTrigger id="to-backlog-points" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              {POINTS.map((p) => (
                <SelectItem key={p} value={String(p)}>
                  {p}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {kind === 'BUFFER' ? <FieldDescription>The most a sprint of this role holds, so the buffer always fits.</FieldDescription> : null}
        </Field>
      </div>
      <Field>
        <FieldLabel htmlFor="to-backlog-epic">Epic</FieldLabel>
        <Select value={epic} onValueChange={setEpic}>
          <SelectTrigger id="to-backlog-epic" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" className="max-h-72">
            <SelectItem value={MITIGATION_EPIC}>{MITIGATION_EPIC_TITLE}</SelectItem>
            {epics.map((e) => (
              <SelectItem key={e.id} value={e.id}>
                {e.title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FieldDescription>“{MITIGATION_EPIC_TITLE}” is added at the end of the backlog the first time.</FieldDescription>
      </Field>
      <FormError message={error} />
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" loading={send.isPending}>
          Add to backlog
        </Button>
      </DialogFooter>
    </form>
  );
}
