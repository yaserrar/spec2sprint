'use client';

import * as React from 'react';
import Link from 'next/link';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { Add, ArrowRight2, ClipboardTick, CloseCircle, MagicStar, Scissor, Trash, Warning2 } from 'iconsax-react';
import { toast } from 'sonner';
import { FormError, FormField } from '~/components/forms/form-field';
import { confirm } from '~/components/shared/confirm-dialog';
import { MultiCombobox } from '~/components/shared/multi-combobox';
import { Button } from '~/components/ui/button';
import { Field, FieldDescription, FieldLabel } from '~/components/ui/field';
import { Input } from '~/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '~/components/ui/sheet';
import { Switch } from '~/components/ui/switch';
import { useCreateItem, useEstimateItem, useProject, useRemoveItem, useSpec, useUpdateItem } from '~/hooks/data';
import { POINTS, PRIORITY_VALUES, type ItemType, type Priority } from '~/lib/ai-schemas';
import { getErrorMessage } from '~/lib/api-errors';
import { plural } from '~/lib/format';
import { itemBody } from '~/schemas/backlog';
import type { BacklogDto, ItemDto } from '~/types';
import { PRIORITY_LABEL } from './pills';

type Values = {
  epicId: string;
  type: ItemType;
  title: string;
  description: string;
  criteria: string[];
  points: string;
  pointsRationale: string;
  role: string;
  priority: Priority;
  requirementIds: string[];
  dependsOn: string[];
  descoped: boolean;
};

/** Edit an item (or create one in `epicId`): every field, plus a new estimate from the AI. */
export function ItemSheet({
  projectId,
  backlog,
  item,
  newInEpic,
  onOpenChange,
  onSplit,
}: {
  projectId: string;
  backlog: BacklogDto;
  item: ItemDto | null;
  newInEpic: string | null;
  onOpenChange: (open: boolean) => void;
  onSplit: (item: ItemDto) => void;
}) {
  const open = Boolean(item || newInEpic);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="window w-full gap-0 p-0 sm:m-3 sm:h-[calc(100%-1.5rem)] sm:max-w-[640px] sm:rounded-2xl">
        {open ? <Body key={item?.id ?? `new-${newInEpic}`} projectId={projectId} backlog={backlog} item={item} epicId={item?.epicId ?? newInEpic!} onDone={() => onOpenChange(false)} onSplit={onSplit} /> : null}
      </SheetContent>
    </Sheet>
  );
}

function Body({ projectId, backlog, item, epicId, onDone, onSplit }: { projectId: string; backlog: BacklogDto; item: ItemDto | null; epicId: string; onDone: () => void; onSplit: (item: ItemDto) => void }) {
  const project = useProject(projectId);
  const spec = useSpec(project.data?.activeSpec?.id);
  const create = useCreateItem(projectId);
  const update = useUpdateItem(projectId);
  const remove = useRemoveItem(projectId);
  const estimate = useEstimateItem();
  const [suggestion, setSuggestion] = React.useState<{ points: number; rationale: string } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const roles = [...new Set([...backlog.roles, ...(item ? [item.role] : [])])];

  const form = useForm<Values>({
    defaultValues: {
      epicId,
      type: item?.type ?? 'STORY',
      title: item?.title ?? '',
      description: item?.description ?? '',
      criteria: item?.acceptanceCriteria.length ? item.acceptanceCriteria : [''],
      points: String(item?.points ?? 3),
      pointsRationale: item?.pointsRationale ?? '',
      role: item?.role ?? roles[0] ?? 'backend',
      priority: item?.priority ?? 'SHOULD',
      requirementIds: item?.requirementIds ?? [],
      dependsOn: item?.dependsOn ?? [],
      descoped: item?.status === 'DESCOPED',
    },
  });
  const criteria = useWatch({ control: form.control, name: 'criteria' });

  const submit = form.handleSubmit(async (v) => {
    setError(null);
    form.clearErrors();
    const body = {
      epicId: v.epicId,
      type: v.type,
      title: v.title,
      description: v.description,
      acceptanceCriteria: v.criteria.map((c) => c.trim()).filter(Boolean),
      points: Number(v.points),
      pointsRationale: v.pointsRationale.trim() || null,
      role: v.role,
      priority: v.priority,
      requirementIds: v.requirementIds,
      dependsOn: v.dependsOn,
    };
    const parsed = itemBody.safeParse(body);
    if (!parsed.success) {
      for (const i of parsed.error.issues) form.setError(i.path[0] as keyof Values, { message: i.message });
      return;
    }
    try {
      if (item) {
        await update.mutateAsync({ id: item.id, body: { ...parsed.data, status: v.descoped ? 'DESCOPED' : 'ACTIVE', needsReview: false } });
        toast.success('Item saved');
      } else {
        await create.mutateAsync(parsed.data);
        toast.success('Item added');
      }
      onDone();
    } catch (e) {
      setError(getErrorMessage(e));
    }
  });

  const allItems = backlog.epics.flatMap((e) => e.items.map((i) => ({ ...i, epic: e.title })));
  const requirementOptions = (spec.data?.requirements ?? [])
    .filter((r) => r.type !== 'OUT_OF_SCOPE')
    .map((r) => ({ value: r.id, label: `${r.code} ${r.title}`, hint: r.itemIds.length ? `${r.itemIds.length}` : 'uncovered', group: r.module }));
  const dependencyOptions = allItems
    .filter((i) => i.id !== item?.id && i.status === 'ACTIVE')
    .map((i) => ({ value: i.id, label: i.title, hint: `${i.points} pt`, group: i.epic }));

  return (
    <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-col gap-1 border-b px-5 pt-5 pr-14 pb-4">
        <SheetTitle className="text-lg font-semibold tracking-tight">{item ? item.title : 'New item'}</SheetTitle>
        <SheetDescription className="text-[13px] text-muted-foreground">
          {item ? `${item.type === 'STORY' ? 'Story' : 'Task'} in “${backlog.epics.find((e) => e.id === item.epicId)?.title}”${item.isTemplate ? ' · standard item, remove it if it doesn’t apply' : ''}` : 'A story (users see it) or a task (technical work).'}
        </SheetDescription>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-5 scrollbar-thin">
        {item?.needsReview || item?.reviewNote ? (
          <p className="flex gap-2 rounded-xl border border-warning/30 bg-warning-subtle px-3 py-2.5 text-[13px] text-warning-muted">
            <Warning2 className="mt-0.5 size-4 shrink-0" />
            {item.reviewNote ?? 'Check this item.'} Saving marks it as checked.
          </p>
        ) : null}
        {item?.unresolvedDeps.length ? (
          <p className="flex gap-2 rounded-xl border bg-fill px-3 py-2.5 text-[13px] text-muted-foreground">
            <Warning2 className="mt-0.5 size-4 shrink-0" />
            Claude said it waits for {item.unresolvedDeps.map((d) => `“${d}”`).join(', ')}, which matched no item. Pick the right ones below.
          </p>
        ) : null}
        <FormField control={form.control} name="title" label="Title" />
        <div className="grid gap-4 sm:grid-cols-3">
          <Controller control={form.control} name="type" render={({ field }) => <SelectField id="item-type" label="Type" value={field.value} onChange={field.onChange} options={[['STORY', 'Story'], ['TASK', 'Task']]} />} />
          <Controller control={form.control} name="role" render={({ field }) => <SelectField id="item-role" label="Role" value={field.value} onChange={field.onChange} options={roles.map((r) => [r, r])} />} />
          <Controller control={form.control} name="priority" render={({ field }) => <SelectField id="item-priority" label="Priority" value={field.value} onChange={field.onChange} options={PRIORITY_VALUES.map((p) => [p, PRIORITY_LABEL[p]])} />} />
        </div>
        <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
          <Controller control={form.control} name="points" render={({ field }) => <SelectField id="item-points" label="Points" value={field.value} onChange={field.onChange} options={POINTS.map((p) => [String(p), String(p)])} />} />
          <FormField control={form.control} name="pointsRationale" label="Why this estimate" placeholder="Two screens and a payment provider." />
        </div>
        {item ? (
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <Button
              type="button"
              size="sm"
              variant="outline"
              loading={estimate.isPending}
              onClick={() => estimate.mutate(item.id, { onSuccess: setSuggestion, onError: (e) => toast.error(getErrorMessage(e)) })}
            >
              <MagicStar className="size-4" />
              Estimate again
            </Button>
            {suggestion ? (
              <span className="flex flex-wrap items-center gap-2 text-muted-foreground">
                Claude says <strong className="font-mono text-foreground">{suggestion.points}</strong>: {suggestion.rationale}
                <Button
                  type="button"
                  size="xs"
                  onClick={() => {
                    form.setValue('points', String(suggestion.points), { shouldDirty: true });
                    form.setValue('pointsRationale', suggestion.rationale, { shouldDirty: true });
                    setSuggestion(null);
                  }}
                >
                  Use it
                </Button>
              </span>
            ) : null}
          </div>
        ) : null}
        <FormField control={form.control} name="description" type="textarea" label="Description" className="[&_textarea]:min-h-20" />
        <Field>
          <FieldLabel>Acceptance criteria</FieldLabel>
          <ol className="flex flex-col gap-2">
            {criteria.map((c, i) => (
              <li key={i} className="flex items-center gap-2">
                <span className="w-4 shrink-0 text-right font-mono text-[11px] text-subtle-foreground">{i + 1}</span>
                <Input
                  aria-label={`Criterion ${i + 1}`}
                  value={c}
                  onChange={(e) => form.setValue('criteria', criteria.map((x, n) => (n === i ? e.target.value : x)), { shouldDirty: true })}
                  placeholder="Testable: what is true when it works"
                />
                <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove criterion ${i + 1}`} onClick={() => form.setValue('criteria', criteria.filter((_, n) => n !== i))}>
                  <CloseCircle className="size-4" />
                </Button>
              </li>
            ))}
          </ol>
          <Button type="button" size="sm" variant="ghost" className="w-fit" disabled={criteria.length >= 12} onClick={() => form.setValue('criteria', [...criteria, ''])}>
            <Add className="size-4" />
            Criterion
          </Button>
          <FieldDescription>Two to five is usually right.</FieldDescription>
        </Field>
        {item ? <TestsLine projectId={projectId} item={item} /> : null}
        <Controller
          control={form.control}
          name="requirementIds"
          render={({ field }) => (
            <Field>
              <FieldLabel htmlFor="item-reqs">Requirements it covers</FieldLabel>
              <MultiCombobox id="item-reqs" options={requirementOptions} value={field.value} onChange={field.onChange} placeholder="Search requirements…" addLabel="Link a requirement" />
            </Field>
          )}
        />
        <Controller
          control={form.control}
          name="dependsOn"
          render={({ field }) => (
            <Field>
              <FieldLabel htmlFor="item-deps">Waits for</FieldLabel>
              <MultiCombobox id="item-deps" options={dependencyOptions} value={field.value} onChange={field.onChange} placeholder="Search items…" addLabel="Add a dependency" />
              <FieldDescription>The planner puts this item in a later sprint than these. Loops are refused.</FieldDescription>
            </Field>
          )}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Controller
            control={form.control}
            name="epicId"
            render={({ field }) => <SelectField id="item-epic" label="Epic" value={field.value} onChange={field.onChange} options={backlog.epics.map((e) => [e.id, e.title])} />}
          />
          {item ? (
            <Controller
              control={form.control}
              name="descoped"
              render={({ field }) => (
                <div className="flex items-end">
                  <label className="flex h-9 w-full items-center justify-between gap-3 rounded-md border bg-fill-faint px-3 text-[13px] text-muted-foreground">
                    Descoped (not planned)
                    <Switch checked={field.value} onCheckedChange={field.onChange} aria-label="Descoped" />
                  </label>
                </div>
              )}
            />
          ) : null}
        </div>
        <FormError message={error} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-fill-faint px-4 py-3">
        <div className="flex gap-1">
          {item ? (
            <>
              <Button type="button" variant="ghost" size="sm" onClick={() => onSplit(item)}>
                <Scissor className="size-4" />
                Split
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                loading={remove.isPending}
                onClick={async () => {
                  if (await confirm({ title: `Delete “${item.title}”?`, description: 'Its links to requirements and other items go too.', confirmLabel: 'Delete', destructive: true })) {
                    remove.mutate(item.id, { onSuccess: onDone });
                  }
                }}
              >
                <Trash className="size-4" />
                Delete
              </Button>
            </>
          ) : null}
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" loading={create.isPending || update.isPending}>
            {item ? 'Save' : 'Add item'}
          </Button>
        </div>
      </div>
    </form>
  );
}

/** The item's test cases (test-plan spec §8.1), with a link to them in the test plan. */
function TestsLine({ projectId, item }: { projectId: string; item: ItemDto }) {
  const { total, reviewed } = item.tests;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border bg-fill-faint px-3 py-2.5 text-[13px]">
      <ClipboardTick className="size-4 shrink-0 text-subtle-foreground" />
      <span className="min-w-0 flex-1 text-muted-foreground">
        <span className="text-foreground">Tests</span> · {total ? `${plural(total, 'case')} · ${reviewed} reviewed` : 'no test case yet'}
      </span>
      <Link href={`/projects/${projectId}/tests?view=cases&item=${item.id}`} className="inline-flex items-center gap-1 rounded-md text-brand-muted outline-none hover:text-brand focus-visible:ring-3 focus-visible:ring-ring/50">
        {total ? 'Open in the test plan' : 'Test plan'}
        <ArrowRight2 className="size-3.5" />
      </Link>
    </div>
  );
}

function SelectField({ id, label, value, onChange, options }: { id: string; label: string; value: string; onChange: (v: string) => void; options: (readonly [string, string])[] | string[][] }) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper" className="max-h-72">
          {options.map(([v, l]) => (
            <SelectItem key={v} value={v!}>
              {l}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}
