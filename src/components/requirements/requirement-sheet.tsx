'use client';

import * as React from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { Scissor, Trash } from 'iconsax-react';
import { toast } from 'sonner';
import { FormError, FormField } from '~/components/forms/form-field';
import { PdfPage } from '~/components/spec/pdf-page';
import { confirm } from '~/components/shared/confirm-dialog';
import { Button } from '~/components/ui/button';
import { Field, FieldError, FieldLabel } from '~/components/ui/field';
import { Input } from '~/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '~/components/ui/sheet';
import { Switch } from '~/components/ui/switch';
import { useAddRequirement, useRemoveRequirement, useUpdateRequirement } from '~/hooks/data';
import { REQUIREMENT_TYPE_LABEL, REQUIREMENT_TYPES, type RequirementType } from '~/lib/ai-schemas';
import { getErrorMessage } from '~/lib/api-errors';
import { requirementBody } from '~/schemas/spec';
import { apiClient } from '~/services/api';
import type { RequirementDto, SpecVersionDto } from '~/types';

type Values = {
  code: string;
  type: RequirementType;
  title: string;
  text: string;
  module: string;
  pages: string;
  outOfScope: boolean;
  outOfScopeReason: string;
};

const parsePages = (text: string) =>
  [...new Set(text.split(/[\s,;]+/).flatMap((part) => {
    const range = part.match(/^(\d+)-(\d+)$/);
    if (range) {
      const [a, b] = [Number(range[1]), Number(range[2])];
      return a <= b && b - a < 50 ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : [];
    }
    return /^\d+$/.test(part) ? [Number(part)] : [];
  }))].sort((a, b) => a - b);

/**
 * Edit one requirement, with its source page next to the form (spec §3.1).
 * `requirement` null = a new one.
 */
export function RequirementSheet({
  projectId,
  spec,
  requirement,
  modules,
  open,
  onOpenChange,
  onSplit,
}: {
  projectId: string;
  spec: SpecVersionDto;
  requirement: RequirementDto | null;
  modules: string[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSplit: (r: RequirementDto) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="window gap-0 p-0 sm:m-3 sm:h-[calc(100%-1.5rem)] sm:max-w-[min(1100px,calc(100vw-1.5rem))] sm:rounded-2xl w-full">
        {open ? <Body key={requirement?.id ?? 'new'} projectId={projectId} spec={spec} requirement={requirement} modules={modules} onDone={() => onOpenChange(false)} onSplit={onSplit} /> : null}
      </SheetContent>
    </Sheet>
  );
}

function Body({
  projectId,
  spec,
  requirement,
  modules,
  onDone,
  onSplit,
}: {
  projectId: string;
  spec: SpecVersionDto;
  requirement: RequirementDto | null;
  modules: string[];
  onDone: () => void;
  onSplit: (r: RequirementDto) => void;
}) {
  const add = useAddRequirement(projectId, spec.id);
  const update = useUpdateRequirement(projectId, spec.id);
  const remove = useRemoveRequirement(projectId, spec.id);
  const [error, setError] = React.useState<string | null>(null);
  const [page, setPage] = React.useState(requirement?.sourcePages[0] ?? 1);
  const form = useForm<Values>({
    defaultValues: {
      code: requirement?.code ?? '',
      type: requirement?.type ?? 'FEATURE',
      title: requirement?.title ?? '',
      text: requirement?.text ?? '',
      module: requirement?.module ?? modules[0] ?? '',
      pages: requirement?.sourcePages.join(', ') ?? '',
      outOfScope: requirement?.status === 'OUT_OF_SCOPE',
      outOfScopeReason: requirement?.outOfScopeReason ?? '',
    },
  });
  const outOfScope = useWatch({ control: form.control, name: 'outOfScope' });
  const pending = add.isPending || update.isPending;

  const submit = form.handleSubmit(async (values) => {
    setError(null);
    form.clearErrors();
    const body = { code: values.code, type: values.type, title: values.title, text: values.text, module: values.module, sourcePages: parsePages(values.pages) };
    const parsed = requirementBody.safeParse(body);
    if (!parsed.success) {
      for (const i of parsed.error.issues) form.setError((i.path[0] === 'sourcePages' ? 'pages' : i.path[0]) as keyof Values, { message: i.message });
      return;
    }
    if (values.outOfScope && !values.outOfScopeReason.trim()) return form.setError('outOfScopeReason', { message: 'Say why it’s out of scope' });
    try {
      if (requirement) {
        await update.mutateAsync({
          id: requirement.id,
          body: {
            ...parsed.data,
            status: values.outOfScope ? 'OUT_OF_SCOPE' : spec.reviewedAt || requirement.status === 'REVIEWED' ? 'REVIEWED' : 'NEW',
            outOfScopeReason: values.outOfScope ? values.outOfScopeReason.trim() : null,
          },
        });
        toast.success(`${parsed.data.code} saved`);
      } else {
        await add.mutateAsync(parsed.data);
        toast.success(`${parsed.data.code} added`);
      }
      onDone();
    } catch (e) {
      setError(getErrorMessage(e));
    }
  });

  const pages = parsePages(useWatch({ control: form.control, name: 'pages' }));
  return (
    <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <div className="flex flex-col gap-1 border-b px-5 pt-5 pr-14 pb-4">
          <SheetTitle className="text-lg font-semibold tracking-tight">{requirement ? `${requirement.code} · ${requirement.title}` : 'New requirement'}</SheetTitle>
          <SheetDescription className="text-[13px] text-muted-foreground">
            {requirement ? `Version ${spec.version} · ${requirement.itemIds.length ? `covered by ${requirement.itemIds.length} item${requirement.itemIds.length === 1 ? '' : 's'}` : 'not covered yet'}` : 'Something the spec asks for that Claude missed.'}
          </SheetDescription>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-5 scrollbar-thin">
          <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
            <FormField control={form.control} name="code" label="Code" placeholder="F-12" />
            <Controller
              control={form.control}
              name="type"
              render={({ field }) => (
                <Field>
                  <FieldLabel htmlFor="req-type">Type</FieldLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id="req-type" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent position="popper">
                      {REQUIREMENT_TYPES.map((t) => (
                        <SelectItem key={t} value={t}>
                          {REQUIREMENT_TYPE_LABEL[t]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}
            />
          </div>
          <FormField control={form.control} name="title" label="Title" />
          <FormField control={form.control} name="text" type="textarea" label="Requirement" className="[&_textarea]:min-h-28" />
          <div className="grid gap-4 sm:grid-cols-[1fr_9rem]">
            <Controller
              control={form.control}
              name="module"
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.error ? true : undefined}>
                  <FieldLabel htmlFor="req-module">Module</FieldLabel>
                  <Input id="req-module" list="req-modules" value={field.value} onChange={field.onChange} aria-invalid={Boolean(fieldState.error) || undefined} />
                  <datalist id="req-modules">
                    {modules.map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                  <FieldError errors={[fieldState.error]} />
                </Field>
              )}
            />
            <FormField control={form.control} name="pages" label="Pages" placeholder="3, 4" />
          </div>
          <Controller
            control={form.control}
            name="outOfScope"
            render={({ field }) => (
              <div className="flex flex-col gap-3 rounded-xl border bg-fill-faint p-3.5">
                <div className="flex items-start justify-between gap-4">
                  <label htmlFor="req-oos" className="flex flex-col gap-0.5">
                    <span className="text-[13.5px] font-medium text-foreground">Out of scope</span>
                    <span className="text-[13px] text-muted-foreground">Intentionally left out of the plan: coverage won’t flag it.</span>
                  </label>
                  <Switch id="req-oos" checked={field.value} onCheckedChange={field.onChange} />
                </div>
                {outOfScope ? <FormField control={form.control} name="outOfScopeReason" label="Why" placeholder="Planned for phase 2, agreed with the client on 12 March." /> : null}
              </div>
            )}
          />
          <FormError message={error} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-fill-faint px-4 py-3">
          <div className="flex gap-1">
            {requirement ? (
              <>
                <Button type="button" variant="ghost" size="sm" onClick={() => onSplit(requirement)}>
                  <Scissor className="size-4" />
                  Split
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  loading={remove.isPending}
                  onClick={async () => {
                    const ok = await confirm({
                      title: `Delete ${requirement.code}?`,
                      description: requirement.itemIds.length ? 'Items covering it lose this link.' : 'It isn’t covered by any item.',
                      confirmLabel: 'Delete',
                      destructive: true,
                    });
                    if (ok) remove.mutate(requirement.id, { onSuccess: onDone });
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
            <Button type="submit" loading={pending}>
              {requirement ? 'Save' : 'Add requirement'}
            </Button>
          </div>
        </div>
      </form>
      <div className="hidden min-h-0 flex-col gap-3 overflow-y-auto border-l bg-fill-faint px-5 py-5 scrollbar-thin lg:flex">
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          Source page:
          {pages.length ? (
            pages.map((p) => (
              <button key={p} type="button" onClick={() => setPage(p)} className={`rounded-md border px-1.5 py-0.5 font-mono ${p === page ? 'border-brand-border bg-brand-subtle text-brand-muted' : 'hover:text-foreground'}`}>
                p{p}
              </button>
            ))
          ) : (
            <span>none given</span>
          )}
        </div>
        <PdfPage url={apiClient.specs.fileUrl(spec.id)} page={page} onPageChange={setPage} />
      </div>
    </div>
  );
}
