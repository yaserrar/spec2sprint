'use client';

import * as React from 'react';
import { Add, ArrowRotateLeft, CloseCircle } from 'iconsax-react';
import { toast } from 'sonner';
import { FormError } from '~/components/forms/form-field';
import { confirm } from '~/components/shared/confirm-dialog';
import { CopyButton } from '~/components/shared/copy-button';
import { Button } from '~/components/ui/button';
import { Input } from '~/components/ui/input';
import { useBacklog, useProject, useSaveDod } from '~/hooks/data';
import { getErrorMessage } from '~/lib/api-errors';
import { cn } from '~/lib/utils';
import { EXIT_KEYS, MAX_BLOCKED } from '~/lib/tests/exit-criteria';
import { TEST_LABELS } from '~/lib/tests/test-csv';
import { testStrategy } from '~/lib/tests/test-strategy';
import { dodBody, type Language } from '~/schemas/tests';
import type { DodDto, ExitKey, TestPlanDto } from '~/types';
import { ReorderableList } from './reorderable-list';

const MAX_ENTRIES = 15;
const MIN_ENTRIES = 2;

/** What each exit criterion checks, with its threshold (test-plan spec §3.2). */
const EXIT_RULE: Record<ExitKey, string> = {
  HIGH_RUN: 'Every HIGH case has a result other than “Not run”.',
  NO_HIGH_FAILED: 'No HIGH case is failed.',
  BLOCKED_MAX: `At most ${MAX_BLOCKED} cases are blocked.`,
  MUST_WRITTEN: 'Every MUST item of the sprint has a reviewed case for each acceptance criterion.',
};

/**
 * The Strategy view (test-plan spec §3.2, §3.4, §8.1): the editable
 * Definition of Done, the recette exit criteria with their thresholds, and
 * the generated test strategy to copy in French or English.
 */
export function StrategyView({ projectId, plan }: { projectId: string; plan: TestPlanDto }) {
  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-5">
        <DodEditor key={JSON.stringify(plan.dod)} projectId={projectId} dod={plan.dod} />
        <section aria-label="Exit criteria" className="flex flex-col gap-3 rounded-xl border bg-fill-faint p-4">
          <div className="flex flex-col gap-1">
            <h2 className="text-[14px] font-medium text-foreground">Recette exit criteria</h2>
            <p className="text-[13px] text-muted-foreground">Checked by code for each sprint, over the reviewed cases of its items. Shown in the Results view and on the sprint report.</p>
          </div>
          <ol className="flex flex-col gap-2">
            {EXIT_KEYS.map((key, i) => (
              <li key={key} className="flex gap-2.5 text-[13px]">
                <span className="mt-px w-4 shrink-0 text-right font-mono text-[11px] text-subtle-foreground">{i + 1}</span>
                <span className="flex min-w-0 flex-col">
                  <span className="text-foreground">{TEST_LABELS.en.exit[key]}</span>
                  <span className="text-xs text-subtle-foreground">{EXIT_RULE[key]}</span>
                </span>
              </li>
            ))}
          </ol>
        </section>
      </div>
      <Strategy projectId={projectId} plan={plan} />
    </div>
  );
}

type Entry = { key: string; id?: string; text: string };

const toEntries = (dod: DodDto): Entry[] => dod.criteria.map((c) => ({ key: c.id, id: c.id, text: c.text }));

/** A key no entry of the list uses yet (new entries get their id from code when saved). */
const freshKey = (entries: Entry[]) => `new-${Math.max(-1, ...entries.filter((e) => e.key.startsWith('new-')).map((e) => Number(e.key.slice(4)))) + 1}`;

function DodEditor({ projectId, dod }: { projectId: string; dod: DodDto }) {
  const save = useSaveDod(projectId);
  const [entries, setEntries] = React.useState<Entry[]>(() => toEntries(dod));
  const [error, setError] = React.useState<string | null>(null);
  /** The entry the last refused save points at. */
  const [invalid, setInvalid] = React.useState<number | null>(null);
  const errorId = React.useId();
  const dirty = JSON.stringify(entries.map(({ id, text }) => ({ id, text }))) !== JSON.stringify(dod.criteria.map(({ id, text }) => ({ id, text })));

  const submit = (criteria: { id?: string; text: string }[] | null) => {
    setError(null);
    setInvalid(null);
    const parsed = dodBody.safeParse({ criteria });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const at = issue?.path[0] === 'criteria' && typeof issue.path[1] === 'number' ? issue.path[1] : null;
      setInvalid(at);
      const message = issue?.message ?? 'Check the entries';
      return setError(at === null ? message : `Entry ${at + 1}: ${message.charAt(0).toLowerCase()}${message.slice(1)}.`);
    }
    save.mutate(parsed.data, {
      onSuccess: () => toast.success(criteria === null ? 'Definition of Done reset to the defaults' : 'Definition of Done saved'),
      onError: (e) => setError(getErrorMessage(e)),
    });
  };

  return (
    <section aria-label="Definition of Done" className="flex flex-col gap-3 rounded-xl border bg-fill-faint p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-[14px] font-medium text-foreground">Definition of Done</h2>
          <p className="text-[13px] text-muted-foreground">
            A team-wide commitment, not a checklist per ticket. {dod.isDefault ? 'These are the defaults: edit them to make them yours.' : 'Your own list.'}
          </p>
        </div>
        {!dod.isDefault ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={save.isPending}
            onClick={async () => {
              if (await confirm({ title: 'Reset the Definition of Done?', description: 'Your entries are replaced by the nine defaults.', confirmLabel: 'Reset to defaults' })) submit(null);
            }}
          >
            <ArrowRotateLeft className="size-4" />
            Reset to defaults
          </Button>
        ) : null}
      </div>
      <ReorderableList
        items={entries}
        onReorder={setEntries}
        label={(_, i) => `entry ${i + 1}`}
        renderItem={(entry, i, handle) => (
          <div className="flex items-center gap-1.5">
            {handle}
            <span className="w-4 shrink-0 text-right font-mono text-[11px] text-subtle-foreground">{i + 1}</span>
            <Input
              aria-label={`Entry ${i + 1}`}
              aria-invalid={invalid === i || undefined}
              aria-describedby={invalid === i ? errorId : undefined}
              value={entry.text}
              maxLength={120}
              onChange={(e) => {
                if (invalid === i) setInvalid(null);
                setEntries((list) => list.map((x) => (x.key === entry.key ? { ...x, text: e.target.value } : x)));
              }}
              placeholder="Deployed to staging"
            />
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={`Remove entry ${i + 1}`}
              disabled={entries.length <= MIN_ENTRIES}
              onClick={() => (setEntries((list) => list.filter((x) => x.key !== entry.key)), setInvalid(null))}
            >
              <CloseCircle className="size-4" />
            </Button>
          </div>
        )}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button size="sm" variant="ghost" disabled={entries.length >= MAX_ENTRIES} onClick={() => setEntries((list) => [...list, { key: freshKey(list), text: '' }])}>
          <Add className="size-4" />
          Entry
        </Button>
        <div className={cn('flex gap-2', !dirty && 'invisible')}>
          <Button size="sm" variant="ghost" onClick={() => (setEntries(toEntries(dod)), setError(null), setInvalid(null))} disabled={!dirty}>
            Cancel
          </Button>
          <Button size="sm" loading={save.isPending} disabled={!dirty} onClick={() => submit(entries.map(({ id, text }) => (id ? { id, text } : { text })))}>
            Save
          </Button>
        </div>
      </div>
      <div id={errorId}>
        <FormError message={error} />
      </div>
    </section>
  );
}

function Strategy({ projectId, plan }: { projectId: string; plan: TestPlanDto }) {
  const project = useProject(projectId).data;
  const backlog = useBacklog(projectId).data;
  const [lang, setLang] = React.useState<Language>('en');
  if (!project || !backlog) return <section aria-label="Test strategy" className="min-h-64 rounded-xl border bg-fill-faint" />;

  const input = {
    projectName: project.name,
    items: backlog.epics.flatMap((e) => e.items.map((i) => ({ id: i.id, status: i.status }))),
    cases: plan.epics.flatMap((e) => e.items.flatMap((i) => i.cases.map((c) => ({ itemId: c.itemId, level: c.level, mode: c.mode, status: c.status })))),
    dod: plan.dod.criteria.map((c) => c.text),
  };
  const text = { fr: testStrategy(input, 'fr'), en: testStrategy(input, 'en') };

  return (
    <section aria-label="Test strategy" className="flex min-w-0 flex-col gap-3 rounded-xl border bg-fill-faint p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-[14px] font-medium text-foreground">Test strategy</h2>
          <p className="text-[13px] text-muted-foreground">Written by code from the plan, in Markdown: paste it in the project’s wiki or the kickoff deck.</p>
        </div>
        <div role="tablist" aria-label="Language" className="flex rounded-lg border bg-fill p-0.5">
          {(['en', 'fr'] as const).map((l) => (
            <button
              key={l}
              type="button"
              role="tab"
              aria-selected={lang === l}
              onClick={() => setLang(l)}
              className={cn('rounded-md px-2.5 py-1 text-[12.5px] outline-none focus-visible:ring-2 focus-visible:ring-ring/50', lang === l ? 'bg-fill-raised text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground')}
            >
              {l === 'en' ? 'English' : 'Français'}
            </button>
          ))}
        </div>
      </div>
      <pre lang={lang} tabIndex={0} aria-label={lang === 'en' ? 'Test strategy in English' : 'Test strategy in French'} className="max-h-[32rem] overflow-y-auto rounded-lg border bg-fill p-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 font-mono text-[12px] leading-relaxed wrap-anywhere whitespace-pre-wrap text-foreground scrollbar-thin">
        {text[lang]}
      </pre>
      <div className="flex flex-wrap gap-2">
        <CopyButton value={text.fr} label="Copy (français)" showLabel variant="outline" toastMessage="Strategy copied in French" />
        <CopyButton value={text.en} label="Copy (English)" showLabel variant="outline" toastMessage="Strategy copied in English" />
      </div>
    </section>
  );
}
