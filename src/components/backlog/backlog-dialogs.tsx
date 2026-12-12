'use client';

import * as React from 'react';
import { Add, CloseCircle } from 'iconsax-react';
import { toast } from 'sonner';
import { confirm } from '~/components/shared/confirm-dialog';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '~/components/ui/dialog';
import { Field, FieldLabel } from '~/components/ui/field';
import { Input } from '~/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select';
import { Textarea } from '~/components/ui/textarea';
import { useCreateEpic, useSplitItem, useUpdateEpic } from '~/hooks/data';
import { POINTS } from '~/lib/ai-schemas';
import { getErrorMessage } from '~/lib/api-errors';
import type { RegenerateLoss } from '~/schemas/backlog';
import type { EpicDto, ItemDto } from '~/types';

/**
 * The API refused to regenerate because it would delete reviewed work (409
 * CONFIRMATION_REQUIRED, test-plan spec §3.1): what goes, from the counts in
 * its `details`. Resolves true for "Regenerate anyway".
 */
export function confirmRegenerateLoss(loss: RegenerateLoss): Promise<boolean> {
  const lines: [number, string, string][] = [
    [loss.reviewedCases, 'reviewed test case', 'reviewed test cases'],
    [loss.manualCases, 'test case written by hand', 'test cases written by hand'],
    [loss.casesWithResult, 'recorded test result', 'recorded test results'],
    [loss.linkedActions, 'mitigation item linked to a risk', 'mitigation items linked to a risk'],
  ];
  return confirm({
    title: 'Regenerating deletes reviewed work',
    description: (
      <>
        Every epic and item is replaced, and these go with them:
        <span className="mx-auto my-2 flex w-fit flex-col gap-1 sm:mx-0">
          {lines
            .filter(([n]) => n > 0)
            .map(([n, one, many]) => (
              <span key={one} className="flex items-baseline gap-2">
                <span className="min-w-6 text-right font-mono text-foreground">{n}</span>
                {n === 1 ? one : many}
              </span>
            ))}
        </span>
        Test case codes are not reused, and the risks keep their actions, unlinked from the backlog.
      </>
    ),
    confirmLabel: 'Regenerate anyway',
    destructive: true,
  });
}

/** An item too big for a sprint becomes several, chained (each part waits for the previous one). */
export function SplitItemDialog({ projectId, item, onOpenChange }: { projectId: string; item: ItemDto | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={Boolean(item)} onOpenChange={onOpenChange}>
      <DialogContent className="window rounded-2xl! sm:max-w-lg">{item ? <SplitBody projectId={projectId} item={item} onDone={() => onOpenChange(false)} /> : null}</DialogContent>
    </Dialog>
  );
}

function SplitBody({ projectId, item, onDone }: { projectId: string; item: ItemDto; onDone: () => void }) {
  const half: number = POINTS.filter((p) => p <= Math.max(1, item.points / 2)).at(-1) ?? 1;
  const [parts, setParts] = React.useState<{ title: string; points: number }[]>([
    { title: `${item.title} (part 1)`, points: half },
    { title: `${item.title} (part 2)`, points: half },
  ]);
  const split = useSplitItem(projectId);
  const [error, setError] = React.useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (parts.some((p) => !p.title.trim())) return setError('Every part needs a title.');
        split.mutate({ id: item.id, parts: parts.map((p) => ({ title: p.title.trim(), points: p.points })) }, { onSuccess: () => (toast.success('Item split'), onDone()), onError: (err) => setError(getErrorMessage(err)) });
      }}
    >
      <DialogHeader>
        <DialogTitle>Split “{item.title}”</DialogTitle>
        <DialogDescription>Each part keeps the role, priority and requirements, and waits for the previous part.</DialogDescription>
      </DialogHeader>
      <ol className="flex flex-col gap-2">
        {parts.map((p, i) => (
          <li key={i} className="flex items-center gap-2">
            <Input aria-label={`Title of part ${i + 1}`} value={p.title} onChange={(e) => setParts((x) => x.map((y, n) => (n === i ? { ...y, title: e.target.value } : y)))} />
            <Select value={String(p.points)} onValueChange={(v) => setParts((x) => x.map((y, n) => (n === i ? { ...y, points: Number(v) } : y)))}>
              <SelectTrigger className="w-20 shrink-0" aria-label={`Points of part ${i + 1}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                {POINTS.map((pt) => (
                  <SelectItem key={pt} value={String(pt)}>
                    {pt}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {parts.length > 2 ? (
              <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove part ${i + 1}`} onClick={() => setParts((x) => x.filter((_, n) => n !== i))}>
                <CloseCircle className="size-4" />
              </Button>
            ) : null}
          </li>
        ))}
      </ol>
      {error ? <p role="alert" className="text-[13px] text-danger-muted">{error}</p> : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="button" size="sm" variant="ghost" disabled={parts.length >= 6} onClick={() => setParts((x) => [...x, { title: `${item.title} (part ${x.length + 1})`, points: half }])}>
          <Add className="size-4" />
          Another part
        </Button>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" loading={split.isPending}>
            Split
          </Button>
        </div>
      </div>
    </form>
  );
}

/** Create an epic, or rename one. */
export function EpicDialog({ projectId, epic, open, onOpenChange }: { projectId: string; epic: EpicDto | null; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="window rounded-2xl! sm:max-w-lg">{open ? <EpicBody projectId={projectId} epic={epic} onDone={() => onOpenChange(false)} /> : null}</DialogContent>
    </Dialog>
  );
}

function EpicBody({ projectId, epic, onDone }: { projectId: string; epic: EpicDto | null; onDone: () => void }) {
  const [title, setTitle] = React.useState(epic?.title ?? '');
  const [description, setDescription] = React.useState(epic?.description ?? '');
  const create = useCreateEpic(projectId);
  const update = useUpdateEpic(projectId);
  const [error, setError] = React.useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!title.trim()) return setError('Give the epic a title.');
        const body = { title: title.trim(), description: description.trim() };
        const done = { onSuccess: () => (toast.success(epic ? 'Epic saved' : 'Epic added'), onDone()), onError: (err: unknown) => setError(getErrorMessage(err)) };
        if (epic) update.mutate({ id: epic.id, body }, done);
        else create.mutate(body, done);
      }}
    >
      <DialogHeader>
        <DialogTitle>{epic ? 'Edit the epic' : 'New epic'}</DialogTitle>
        <DialogDescription>A group of items, usually one module of the spec.</DialogDescription>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor="epic-title">Title</FieldLabel>
        <Input id="epic-title" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
      </Field>
      <Field>
        <FieldLabel htmlFor="epic-description">Description</FieldLabel>
        <Textarea id="epic-description" value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      {error ? <p role="alert" className="text-[13px] text-danger-muted">{error}</p> : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" loading={create.isPending || update.isPending}>
          {epic ? 'Save' : 'Add epic'}
        </Button>
      </div>
    </form>
  );
}
