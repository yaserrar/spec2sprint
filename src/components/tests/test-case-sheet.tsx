'use client';

import * as React from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { Add, ArrowRotateLeft, CloseCircle, TickCircle, Trash, Warning2 } from 'iconsax-react';
import { toast } from 'sonner';
import { FormError, FormField } from '~/components/forms/form-field';
import { confirm } from '~/components/shared/confirm-dialog';
import { MultiCombobox } from '~/components/shared/multi-combobox';
import { Button } from '~/components/ui/button';
import { Field, FieldDescription, FieldError, FieldLabel } from '~/components/ui/field';
import { Input } from '~/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '~/components/ui/sheet';
import { useCreateTestCase, useRemoveTestCase, useUpdateTestCase } from '~/hooks/data';
import { useReturnFocus } from '~/hooks/use-return-focus';
import { TEST_KIND_LABEL, TEST_KINDS, TEST_LEVEL_LABEL, TEST_LEVELS, TEST_MODE_LABEL, TEST_MODES, type Priority, type TestKind, type TestLevel, type TestMode } from '~/lib/ai-schemas';
import { getErrorMessage } from '~/lib/api-errors';
import { formatDateTime } from '~/lib/format';
import { defaultPriority } from '~/lib/tests/test-cases';
import type { RiskLevel } from '~/schemas/risks';
import { createTestCaseBody, TEST_PRIORITIES, TEST_PRIORITY_LABEL, TEST_RESULT_LABEL, testCaseBody, type TestPriority } from '~/schemas/tests';
import type { TestCaseDto } from '~/types';
import { ReorderableList } from './reorderable-list';
import { CaseStatusPill, ResultPill } from './test-pills';

/**
 * What the sheet needs of the case's item: its priority and tied risk level (a new case's default
 * priority), its criteria (the picker) and the codes a non-functional case may cite.
 */
export type CaseItem = { id: string; title: string; priority: Priority | null; riskLevel: RiskLevel | null; acceptanceCriteria: string[]; requirementCodes: string[] };

/** A new case, written by hand for an item, on one of its criteria or the whole item (null). */
export type NewCase = { item: CaseItem; criterionIndex: number | null };

const WHOLE_ITEM = 'item';
const MAX_STEPS = 8;

type Step = { key: string; text: string };

type Values = {
  title: string;
  kind: TestKind;
  level: TestLevel;
  mode: TestMode;
  priority: TestPriority;
  criterion: string;
  requirementCodes: string[];
  preconditions: string;
  steps: Step[];
  expected: string;
  testData: string;
};

/** Field names the schema reports issues on, as the form names them. */
const FIELD_OF: Record<string, keyof Values> = {
  title: 'title',
  kind: 'kind',
  level: 'level',
  mode: 'mode',
  priority: 'priority',
  criterionIndex: 'criterion',
  requirementCodes: 'requirementCodes',
  preconditions: 'preconditions',
  expected: 'expected',
  testData: 'testData',
};

/**
 * A test case's sheet (test-plan spec §8.1): every field, steps as a
 * reorderable list, the criterion it checks, the requirement codes of a
 * non-functional case, and "Mark reviewed" / "Back to draft". Opening an
 * existing case marks it read (`seen`).
 */
export function TestCaseSheet({
  projectId,
  item,
  testCase,
  newCase,
  onOpenChange,
}: {
  projectId: string;
  /** The open case's item. */
  item: CaseItem | null;
  testCase: TestCaseDto | null;
  newCase: NewCase | null;
  onOpenChange: (open: boolean) => void;
}) {
  const open = Boolean((testCase && item) || newCase);
  const context = testCase ? item : (newCase?.item ?? null);
  // Opened from state, not a trigger: focus goes back to the case's row (or the item's heading when the row is gone).
  const lastCase = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (testCase) lastCase.current = testCase.id;
  }, [testCase]);
  const focus = useReturnFocus({
    fallback: () =>
      (lastCase.current ? document.querySelector<HTMLElement>(`[data-case-id="${CSS.escape(lastCase.current)}"]`) : null) ?? document.querySelector<HTMLElement>('[data-item-heading]'),
  });
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" {...focus} className="window w-full gap-0 p-0 sm:m-3 sm:h-[calc(100%-1.5rem)] sm:max-w-[640px] sm:rounded-2xl">
        {open && context ? (
          <Body
            key={testCase?.id ?? `new-${context.id}-${newCase?.criterionIndex ?? WHOLE_ITEM}`}
            projectId={projectId}
            item={context}
            testCase={testCase}
            criterionIndex={newCase?.criterionIndex ?? null}
            onDone={() => onOpenChange(false)}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

const toSteps = (steps: string[]): Step[] => (steps.length ? steps : ['']).map((text, i) => ({ key: `step-${i}`, text }));

/** A key no step of the list uses yet. */
const freshKey = (steps: Step[]) => `step-${Math.max(-1, ...steps.map((s) => Number(s.key.slice(5)))) + 1}`;

function initialValues(item: CaseItem, testCase: TestCaseDto | null, criterionIndex: number | null): Values {
  if (testCase) {
    return {
      title: testCase.title,
      kind: testCase.kind,
      level: testCase.level,
      mode: testCase.mode,
      priority: testCase.priority,
      criterion: testCase.criterionIndex !== null && testCase.criterionIndex < item.acceptanceCriteria.length ? String(testCase.criterionIndex) : WHOLE_ITEM,
      requirementCodes: testCase.requirementCodes,
      preconditions: testCase.preconditions,
      steps: toSteps(testCase.steps),
      expected: testCase.expected,
      testData: testCase.testData,
    };
  }
  const kind: TestKind = criterionIndex !== null ? 'MAIN' : 'PERMISSION';
  return {
    title: '',
    kind,
    level: 'API',
    mode: 'AUTOMATED',
    priority: item.priority ? defaultPriority(item.priority, kind, item.riskLevel) : 'MEDIUM',
    criterion: criterionIndex !== null ? String(criterionIndex) : WHOLE_ITEM,
    requirementCodes: [],
    preconditions: '',
    steps: toSteps([]),
    expected: '',
    testData: '',
  };
}

function Body({ projectId, item, testCase, criterionIndex, onDone }: { projectId: string; item: CaseItem; testCase: TestCaseDto | null; criterionIndex: number | null; onDone: () => void }) {
  const create = useCreateTestCase(projectId);
  const update = useUpdateTestCase(projectId);
  const markSeen = useUpdateTestCase(projectId);
  const setStatus = useUpdateTestCase(projectId);
  const remove = useRemoveTestCase(projectId);
  const [error, setError] = React.useState<string | null>(null);
  const [stepsError, setStepsError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState<'save' | 'review' | null>(null);
  const form = useForm<Values>({ defaultValues: initialValues(item, testCase, criterionIndex) });
  const [kind, level, steps] = useWatch({ control: form.control, name: ['kind', 'level', 'steps'] });

  // Opening the sheet is reading the case: it counts in "18 of 24 read".
  const seenSent = React.useRef(false);
  React.useEffect(() => {
    if (!testCase || testCase.seenAt || seenSent.current) return;
    seenSent.current = true;
    markSeen.mutate({ id: testCase.id, body: { seen: true } });
  }, [testCase, markSeen]);

  const submit = (intent: 'save' | 'review') =>
    form.handleSubmit(async (v) => {
      setError(null);
      setStepsError(null);
      form.clearErrors();
      const body = {
        title: v.title,
        kind: v.kind,
        level: v.level,
        mode: v.level === 'UNIT' ? 'AUTOMATED' : v.mode,
        priority: v.priority,
        criterionIndex: v.criterion === WHOLE_ITEM ? null : Number(v.criterion),
        requirementCodes: v.kind === 'NON_FUNCTIONAL' ? v.requirementCodes : [],
        preconditions: v.preconditions,
        steps: v.steps.map((s) => s.text.trim()).filter(Boolean),
        expected: v.expected,
        testData: v.testData,
      };
      const parsed = (testCase ? testCaseBody : createTestCaseBody).safeParse(testCase ? body : { ...body, itemId: item.id });
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          const key = String(issue.path[0]);
          if (key === 'steps') setStepsError(issue.message);
          else if (FIELD_OF[key]) form.setError(FIELD_OF[key], { message: issue.message });
          else setError(issue.message);
        }
        return;
      }
      setPending(intent);
      try {
        if (testCase) {
          await update.mutateAsync({
            id: testCase.id,
            body: { ...body, ...(intent === 'review' ? { status: 'REVIEWED' } : {}), ...(testCase.needsReview ? { needsReview: false } : {}) },
          });
          toast.success(intent === 'review' ? `${testCase.code} reviewed` : `${testCase.code} saved`);
        } else {
          const created = await create.mutateAsync({ ...body, itemId: item.id });
          toast.success(`${created.code} added`);
        }
        onDone();
      } catch (e) {
        setError(getErrorMessage(e));
      } finally {
        setPending(null);
      }
    })();

  const backToDraft = async () => {
    if (!testCase) return;
    if (testCase.result !== 'NOT_RUN') {
      const ok = await confirm({
        title: `Move ${testCase.code} back to draft?`,
        description: `Only reviewed cases take a result: its result (${TEST_RESULT_LABEL[testCase.result]}) is cleared.`,
        confirmLabel: 'Back to draft',
      });
      if (!ok) return;
    }
    setStatus.mutate({ id: testCase.id, body: { status: 'DRAFT' } }, { onSuccess: () => toast.success(`${testCase.code} is a draft again`), onError: (e) => setError(getErrorMessage(e)) });
  };

  const codeOptions = [...new Set([...item.requirementCodes, ...(testCase?.requirementCodes ?? [])])].map((code) => ({ value: code, label: code }));
  const setSteps = (next: Step[]) => form.setValue('steps', next, { shouldDirty: true });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit('save');
      }}
      noValidate
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="flex flex-col gap-1 border-b px-5 pt-5 pr-14 pb-4">
        {/* Inline, not flex: a long title flows on from the code instead of wrapping in a column of its own. */}
        <SheetTitle className="min-w-0 text-lg font-semibold tracking-tight wrap-anywhere">
          {testCase ? <span className="mr-2 font-mono text-sm font-normal text-brand-muted">{testCase.code}</span> : null}
          {testCase ? testCase.title : 'New test case'}
        </SheetTitle>
        <SheetDescription className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
          {testCase ? <CaseStatusPill status={testCase.status} /> : null}
          <span className="min-w-0 wrap-anywhere">
            For “{item.title}”{testCase ? ` · ${testCase.source === 'AI' ? 'drafted by Claude' : 'written by hand'}` : ''}
          </span>
        </SheetDescription>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-5 scrollbar-thin">
        {testCase?.needsReview ? (
          <p className="flex gap-2 rounded-xl border border-warning/30 bg-warning-subtle px-3 py-2.5 text-[13px] text-warning-muted">
            <Warning2 className="mt-0.5 size-4 shrink-0" />
            {testCase.reviewNote ?? 'Check this case.'} Saving marks it as checked.
          </p>
        ) : null}
        {testCase ? <LastResult testCase={testCase} /> : null}

        <FormField control={form.control} name="title" label="Title" placeholder="Rejects a slot in the past" />
        <div className="grid gap-4 sm:grid-cols-2">
          <Controller
            control={form.control}
            name="kind"
            render={({ field }) => <SelectField id="case-kind" label="Kind" value={field.value} onChange={field.onChange} options={TEST_KINDS.map((k) => [k, TEST_KIND_LABEL[k]])} />}
          />
          <Controller
            control={form.control}
            name="priority"
            render={({ field }) => <SelectField id="case-priority" label="Priority" value={field.value} onChange={field.onChange} options={TEST_PRIORITIES.map((p) => [p, TEST_PRIORITY_LABEL[p]])} />}
          />
          <Controller
            control={form.control}
            name="level"
            render={({ field }) => <SelectField id="case-level" label="Level" value={field.value} onChange={field.onChange} options={TEST_LEVELS.map((l) => [l, TEST_LEVEL_LABEL[l]])} />}
          />
          <Controller
            control={form.control}
            name="mode"
            render={({ field, fieldState }) => (
              <SelectField
                id="case-mode"
                label="Mode"
                value={level === 'UNIT' ? 'AUTOMATED' : field.value}
                onChange={field.onChange}
                options={TEST_MODES.map((m) => [m, TEST_MODE_LABEL[m]])}
                disabled={level === 'UNIT'}
                hint={level === 'UNIT' ? 'Unit tests are automated.' : undefined}
                error={fieldState.error?.message}
              />
            )}
          />
        </div>
        <Controller
          control={form.control}
          name="criterion"
          render={({ field, fieldState }) => (
            <SelectField
              id="case-criterion"
              label="Acceptance criterion"
              value={field.value}
              onChange={field.onChange}
              options={[[WHOLE_ITEM, 'Whole item (permissions, non-functional)'], ...item.acceptanceCriteria.map((c, i) => [String(i), `${i + 1}. ${c}`])]}
              hint={item.acceptanceCriteria.length ? undefined : 'The item has no acceptance criteria: the case checks the whole item.'}
              error={fieldState.error?.message}
            />
          )}
        />
        {kind === 'NON_FUNCTIONAL' ? (
          <Controller
            control={form.control}
            name="requirementCodes"
            render={({ field, fieldState }) => (
              <Field data-invalid={Boolean(fieldState.error) || undefined}>
                <FieldLabel htmlFor="case-codes">Requirements it checks</FieldLabel>
                <MultiCombobox id="case-codes" options={codeOptions} value={field.value} onChange={field.onChange} placeholder="Search codes…" addLabel="Cite a requirement" empty="The item covers no requirement." />
                <FieldDescription>The performance, security or accessibility requirements this case verifies.</FieldDescription>
                <FieldError errors={[fieldState.error]} />
              </Field>
            )}
          />
        ) : null}
        <FormField control={form.control} name="preconditions" type="textarea" label="Preconditions" placeholder="A patient is signed in and has no appointment." className="[&_textarea]:min-h-14" />
        <Field data-invalid={Boolean(stepsError) || undefined}>
          <FieldLabel>Steps</FieldLabel>
          <ReorderableList
            items={steps}
            onReorder={setSteps}
            label={(_, i) => `step ${i + 1}`}
            renderItem={(step, i, handle) => (
              <div className="flex items-center gap-1.5">
                {handle}
                <span className="w-4 shrink-0 text-right font-mono text-[11px] text-subtle-foreground">{i + 1}</span>
                <Input
                  aria-label={`Step ${i + 1}`}
                  value={step.text}
                  onChange={(e) => setSteps(steps.map((s) => (s.key === step.key ? { ...s, text: e.target.value } : s)))}
                  placeholder="One action: open the booking page"
                />
                <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove step ${i + 1}`} disabled={steps.length < 2} onClick={() => setSteps(steps.filter((s) => s.key !== step.key))}>
                  <CloseCircle className="size-4" />
                </Button>
              </div>
            )}
          />
          <Button type="button" size="sm" variant="ghost" className="w-fit" disabled={steps.length >= MAX_STEPS} onClick={() => setSteps([...steps, { key: freshKey(steps), text: '' }])}>
            <Add className="size-4" />
            Step
          </Button>
          {stepsError ? <FieldError>{stepsError}</FieldError> : <FieldDescription>One action per line, eight at most. Drag the handle to reorder.</FieldDescription>}
        </Field>
        <FormField
          control={form.control}
          name="expected"
          type="textarea"
          label="Expected result"
          placeholder="The slot is refused with “Choose a future date”."
          description="Something you can observe: a message, a status code, a stored value, a screen."
          className="[&_textarea]:min-h-16"
        />
        <FormField control={form.control} name="testData" type="textarea" label="Test data" placeholder="Amount: 500.00 (limit), 500.01 (over)" className="[&_textarea]:min-h-14" />
        <FormError message={error} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-fill-faint px-4 py-3">
        <div className="flex flex-wrap gap-1">
          {testCase ? (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                loading={remove.isPending}
                onClick={async () => {
                  if (await confirm({ title: `Delete ${testCase.code}?`, description: 'Its code is not given to another case.', confirmLabel: 'Delete', destructive: true })) {
                    remove.mutate(testCase.id, { onSuccess: () => (toast.success(`${testCase.code} deleted`), onDone()) });
                  }
                }}
              >
                <Trash className="size-4" />
                Delete
              </Button>
              {testCase.status === 'REVIEWED' ? (
                <Button type="button" variant="ghost" size="sm" loading={setStatus.isPending} onClick={backToDraft}>
                  <ArrowRotateLeft className="size-4" />
                  Back to draft
                </Button>
              ) : null}
            </>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          {testCase?.status === 'DRAFT' ? (
            <>
              <Button type="submit" variant="outline" loading={pending === 'save'} disabled={pending !== null}>
                Save
              </Button>
              <Button type="button" loading={pending === 'review'} disabled={pending !== null} onClick={() => void submit('review')}>
                <TickCircle className="size-4" />
                Mark reviewed
              </Button>
            </>
          ) : (
            <Button type="submit" loading={pending === 'save'}>
              {testCase ? 'Save' : 'Add case'}
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}

/** The case's last run, or why a draft has none. */
function LastResult({ testCase }: { testCase: TestCaseDto }) {
  if (testCase.status === 'DRAFT') {
    return <p className="rounded-xl border bg-fill px-3 py-2.5 text-[13px] text-muted-foreground">A draft takes no result: QA runs what was agreed. Mark it reviewed, then record its result in the Results view.</p>;
  }
  if (testCase.result === 'NOT_RUN') {
    return testCase.resultNote ? <p className="rounded-xl border bg-fill px-3 py-2.5 text-[13px] text-muted-foreground">Not run: {testCase.resultNote.toLowerCase()}.</p> : null;
  }
  return (
    <div className="flex flex-col gap-1 rounded-xl border bg-fill px-3 py-2.5 text-[13px] text-muted-foreground">
      <span className="flex flex-wrap items-center gap-2">
        <ResultPill result={testCase.result} />
        {testCase.resultSprint !== null ? <span>in Sprint {testCase.resultSprint + 1}</span> : null}
        {testCase.resultAt ? <span className="text-subtle-foreground">{formatDateTime(testCase.resultAt)}</span> : null}
        {testCase.defectKey ? <span className="font-mono text-foreground">{testCase.defectKey}</span> : null}
      </span>
      {testCase.resultNote ? <span className="wrap-anywhere">{testCase.resultNote}</span> : null}
      <span className="text-xs text-subtle-foreground">Changing the steps or the expected result clears it.</span>
    </div>
  );
}

function SelectField({
  id,
  label,
  value,
  onChange,
  options,
  disabled,
  hint,
  error,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: string[][];
  disabled?: boolean;
  hint?: string;
  error?: string;
}) {
  return (
    <Field data-invalid={Boolean(error) || undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id={id} className="w-full min-w-0 [&>span]:truncate">
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper" className="max-h-72 max-w-[calc(100vw-2rem)]">
          {options.map(([v, l]) => (
            <SelectItem key={v} value={v!} className="whitespace-normal">
              {l}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {error ? <FieldError>{error}</FieldError> : hint ? <FieldDescription>{hint}</FieldDescription> : null}
    </Field>
  );
}
