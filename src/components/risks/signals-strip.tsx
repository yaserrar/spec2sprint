'use client';

import * as React from 'react';
import { Add, ArrowDown2, ArrowUp2, Cpu, EyeSlash, InfoCircle, Refresh, TickCircle } from 'iconsax-react';
import { toast } from 'sonner';
import { Button } from '~/components/ui/button';
import { useAddSignals, useDismissSignal, useUpdateRisk } from '~/hooks/data';
import { getErrorMessage } from '~/lib/api-errors';
import type { Language } from '~/schemas/tests';
import type { RiskMapDto, RiskSignalDto } from '~/types';
import { LevelPill } from './risk-ui';

const onError = (e: unknown) => toast.error(getErrorMessage(e));

/**
 * What code finds that the register doesn't say yet (test-plan spec §3.7, §8.2):
 * new findings to add or ignore, changed scores to apply, conditions gone or
 * back, the dismissed list with undo, and the inputs that couldn't be checked.
 * Code never edits the register by itself: every change here is a click.
 */
export function SignalsStrip({ projectId, map, language }: { projectId: string; map: RiskMapDto; language: Language }) {
  const add = useAddSignals(projectId);
  const dismiss = useDismissSignal(projectId);
  const update = useUpdateRisk(projectId);
  const [showDismissed, setShowDismissed] = React.useState(false);
  const adding = add.isPending && add.variables ? ('signalKey' in add.variables ? add.variables.signalKey : 'all') : null;

  const fresh = map.signals.filter((s) => s.state === 'NEW');
  const suggested = map.signals.filter((s) => s.state === 'TRACKED' && s.suggestion && s.risk);
  const gone = map.signals.filter((s) => s.state === 'GONE' && s.risk);
  const returned = map.signals.filter((s) => s.state === 'RETURNED' && s.risk);
  const titleOf = new Map(map.signals.map((s) => [s.key, s.finding?.title ?? s.risk?.title ?? s.key]));
  const nothing = !fresh.length && !suggested.length && !gone.length && !returned.length && !map.dismissed.length && !map.inputs.length;
  if (nothing) return null;

  const patch = (id: string, body: Parameters<typeof update.mutate>[0]['body'], done: string) => update.mutate({ id, body }, { onSuccess: () => toast.success(done), onError });

  return (
    <section aria-labelledby="signals-title" className="flex flex-col gap-3 rounded-2xl border bg-fill-faint p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Cpu className="size-4 text-brand-muted" />
          <h2 id="signals-title" className="text-[14.5px] font-medium tracking-tight text-foreground">
            What code finds
          </h2>
          {fresh.length ? <span className="rounded-full bg-brand-subtle px-1.5 font-mono text-[11px] text-brand-muted">{fresh.length} new</span> : null}
        </div>
        {fresh.length ? (
          <Button size="sm" variant="outline" loading={adding === 'all'} onClick={() => add.mutate({ signalKeys: 'all-new', language }, { onSuccess: ({ count }) => toast.success(`${count} ${count === 1 ? 'risk' : 'risks'} added to the register as drafts`), onError })}>
            <Add className="size-4" />
            Add all
          </Button>
        ) : null}
      </div>

      {fresh.length || suggested.length || gone.length || returned.length ? (
        <ul className="flex flex-col divide-y rounded-xl border bg-background/40">
          {fresh.map((s) => (
            <SignalRow key={s.key} signal={s}>
              <Button size="xs" variant="ghost" onClick={() => dismiss.mutate({ signalKey: s.key, dismissed: true }, { onError })}>
                <EyeSlash className="size-3.5" />
                Ignore
              </Button>
              <Button size="xs" variant="outline" loading={adding === s.key} onClick={() => add.mutate({ signalKey: s.key, language }, { onSuccess: () => toast.success('Added to the register as a draft'), onError })}>
                <Add className="size-3.5" />
                Add
              </Button>
            </SignalRow>
          ))}
          {suggested.map((s) => (
            <SignalRow key={s.key} signal={s} note={`${s.risk!.code}: code suggests P${s.suggestion!.probability} · I${s.suggestion!.impact}`}>
              <Button size="xs" variant="outline" onClick={() => patch(s.risk!.id, { probability: s.suggestion!.probability, impact: s.suggestion!.impact }, `${s.risk!.code} rescored`)}>
                <TickCircle className="size-3.5" />
                Apply
              </Button>
            </SignalRow>
          ))}
          {gone.map((s) => (
            <SignalRow key={s.key} signal={s} note={`Condition gone: close ${s.risk!.code}?`}>
              <Button size="xs" variant="outline" onClick={() => patch(s.risk!.id, { status: 'CLOSED' }, `${s.risk!.code} closed`)}>
                Close it
              </Button>
            </SignalRow>
          ))}
          {returned.map((s) => (
            <SignalRow key={s.key} signal={s} note={`Condition is back: reopen ${s.risk!.code}?`}>
              <Button size="xs" variant="outline" onClick={() => patch(s.risk!.id, { status: 'OPEN' }, `${s.risk!.code} reopened`)}>
                <Refresh className="size-3.5" />
                Reopen
              </Button>
            </SignalRow>
          ))}
        </ul>
      ) : null}

      {map.inputs.length ? (
        <ul aria-label="Not checked" className="flex flex-col gap-1 text-[12.5px] text-muted-foreground">
          {map.inputs.map((i) => (
            <li key={i.key} className="flex gap-2">
              <InfoCircle className="mt-0.5 size-3.5 shrink-0 text-subtle-foreground" />
              {i.message}
            </li>
          ))}
        </ul>
      ) : null}

      {map.dismissed.length ? (
        <div className="flex flex-col gap-1.5">
          <button
            type="button"
            aria-expanded={showDismissed}
            onClick={() => setShowDismissed((v) => !v)}
            className="flex w-fit items-center gap-1 rounded-md text-[12.5px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            Dismissed ({map.dismissed.length})
            {showDismissed ? <ArrowUp2 className="size-3.5" /> : <ArrowDown2 className="size-3.5" />}
          </button>
          {showDismissed ? (
            <ul className="flex flex-col gap-1">
              {map.dismissed.map((key) => (
                <li key={key} className="flex min-w-0 items-center gap-2 text-[12.5px]">
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">{titleOf.get(key) ?? key}</span>
                  <Button size="xs" variant="ghost" onClick={() => dismiss.mutate({ signalKey: key, dismissed: false }, { onError })}>
                    Undo
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function SignalRow({ signal, note, children }: { signal: RiskSignalDto; note?: string; children: React.ReactNode }) {
  const f = signal.finding;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
      <div className="flex min-w-0 flex-1 basis-60 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2">
          {f ? <LevelPill level={f.level} /> : null}
          <span className="truncate text-[13px] text-foreground">{f?.title ?? signal.risk?.title ?? signal.key}</span>
        </span>
        <span className="text-[12px] text-subtle-foreground">{note ?? (f ? `${f.evidence || f.cause}${f.clientVisible ? '' : ' · internal'}` : signal.key)}</span>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">{children}</div>
    </li>
  );
}
