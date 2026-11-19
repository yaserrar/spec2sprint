'use client';

import * as React from 'react';
import { Controller, useForm } from 'react-hook-form';
import { FormError, FormField } from '~/components/forms/form-field';
import { ChipsInput } from '~/components/shared/chips-input';
import { Button } from '~/components/ui/button';
import { Field, FieldDescription, FieldError, FieldLabel } from '~/components/ui/field';
import { Input } from '~/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select';
import { applyFieldErrors, getErrorMessage } from '~/lib/api-errors';
import { projectBody, type ProjectInput } from '~/schemas/project';
import type { ProjectDto } from '~/types';

const CURRENCIES = ['EUR', 'USD', 'GBP', 'MAD', 'CHF', 'CAD'];
const ROLE_SUGGESTIONS = ['backend', 'frontend', 'mobile', 'qa', 'devops', 'design'];

type FormValues = Omit<ProjectInput, 'dayRate'> & { dayRate: string };

/** Create or edit a project: name, client, what the product is, the roles items are assigned to. */
export function ProjectForm({
  project,
  submitLabel,
  onSubmit,
  pending,
}: {
  project?: ProjectDto;
  submitLabel: string;
  onSubmit: (values: ProjectInput) => Promise<unknown>;
  pending: boolean;
}) {
  // Validated on submit with the API's own schema (the day rate is typed as text, sent as a number).
  const form = useForm<FormValues>({
    defaultValues: {
      name: project?.name ?? '',
      clientName: project?.clientName ?? '',
      context: project?.context ?? '',
      roles: project?.roles ?? ['backend', 'frontend', 'qa'],
      dayRate: project?.dayRate ? String(project.dayRate) : '',
      currency: project?.currency ?? 'EUR',
    },
  });
  const [error, setError] = React.useState<string | null>(null);

  const submit = async (values: FormValues) => {
    setError(null);
    const rate = values.dayRate.trim() ? Number(values.dayRate.replace(',', '.')) : null;
    if (rate !== null && !(rate > 0)) {
      form.setError('dayRate', { message: 'A number above 0, or leave it empty' });
      return;
    }
    form.clearErrors();
    const parsed = projectBody.safeParse({ ...values, dayRate: rate });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) form.setError(issue.path[0] as keyof FormValues, { message: issue.message });
      return;
    }
    try {
      await onSubmit(parsed.data);
    } catch (e) {
      if (!applyFieldErrors(e, form.setError as never)) setError(getErrorMessage(e));
    }
  };

  return (
    <form onSubmit={form.handleSubmit(submit)} noValidate className="flex flex-col gap-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField control={form.control} name="name" label="Project name" placeholder="Atlas Clinic booking app" autoFocus={!project} />
        <FormField control={form.control} name="clientName" label="Client (optional)" placeholder="Atlas Clinic" />
      </div>
      <FormField
        control={form.control}
        name="context"
        type="textarea"
        label="What the product is (optional)"
        placeholder="A booking app for three medical practices: a mobile app for patients, a back office for the front desk."
        description="Two or three sentences. Claude reads it with every step, so items and estimates fit the product."
      />
      <Controller
        control={form.control}
        name="roles"
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.error ? true : undefined}>
            <FieldLabel htmlFor="project-roles">Roles</FieldLabel>
            <ChipsInput id="project-roles" value={field.value} onChange={field.onChange} placeholder="backend, frontend…" suggestions={ROLE_SUGGESTIONS} invalid={Boolean(fieldState.error)} />
            {!fieldState.error ? <FieldDescription>Every item is assigned to one of these. The team’s capacity is set per role.</FieldDescription> : null}
            <FieldError errors={[fieldState.error]} />
          </Field>
        )}
      />
      <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
        <Controller
          control={form.control}
          name="dayRate"
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.error ? true : undefined}>
              <FieldLabel htmlFor="project-rate">Day rate (optional)</FieldLabel>
              <Input id="project-rate" inputMode="decimal" placeholder="550" value={field.value} onChange={field.onChange} aria-invalid={Boolean(fieldState.error) || undefined} />
              {!fieldState.error ? <FieldDescription>Turns a spec change into a cost in the change summary.</FieldDescription> : null}
              <FieldError errors={[fieldState.error]} />
            </Field>
          )}
        />
        <Controller
          control={form.control}
          name="currency"
          render={({ field }) => (
            <Field>
              <FieldLabel htmlFor="project-currency">Currency</FieldLabel>
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger id="project-currency" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  {CURRENCIES.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
        />
      </div>
      <FormError message={error} />
      <div className="flex justify-end">
        <Button type="submit" loading={pending}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
