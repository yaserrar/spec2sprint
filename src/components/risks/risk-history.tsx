'use client';

import { DocumentDownload, DocumentText } from 'iconsax-react';
import { toast } from 'sonner';
import { Button } from '~/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '~/components/ui/tooltip';
import { useRiskSnapshotPdf } from '~/hooks/data';
import { getErrorMessage } from '~/lib/api-errors';
import { formatDay } from '~/lib/format';
import { cn } from '~/lib/utils';
import { RISK_LEVEL_LABEL, RISK_LEVELS, type RiskLevel } from '~/schemas/risks';
import type { RiskMapDto, RiskSnapshotDto } from '~/types';
import { LEVEL_TONE, saveFile } from './risk-ui';

/** Critical on top of the stack, like the COPIL picture. */
const STACK: RiskLevel[] = [...RISK_LEVELS].reverse();
const BAR_HEIGHT = 140;

/**
 * Evolution (test-plan spec §3.8, §8.2), shown from two snapshots: open risks
 * per level per snapshot as stacked bars, with the moves since the snapshot
 * before (new, closed, up, down) and the risks that occurred.
 */
export function RiskEvolution({ snapshots }: { snapshots: RiskMapDto['snapshots'] }) {
  if (snapshots.length < 2) return null;
  const totals = snapshots.map((s) => RISK_LEVELS.reduce((n, l) => n + s.levelCounts[l], 0));
  const max = Math.max(1, ...totals);

  return (
    <section aria-labelledby="evolution-title" className="flex min-w-0 flex-col gap-3 rounded-2xl border bg-fill-faint p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="evolution-title" className="text-[14.5px] font-medium tracking-tight text-foreground">
          Evolution
        </h2>
        <ul aria-label="Levels" className="flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-muted-foreground">
          {STACK.map((level) => (
            <li key={level} className="flex items-center gap-1.5">
              <span aria-hidden className={cn('size-2.5 rounded-sm', LEVEL_TONE[level].swatch)} />
              {RISK_LEVEL_LABEL[level]}
            </li>
          ))}
        </ul>
      </div>
      <div className="min-w-0 overflow-x-auto scrollbar-thin">
        <ol className="flex min-w-max items-end gap-4 pb-1">
          {snapshots.map((s, i) => {
            const total = totals[i]!;
            const summary = `${s.label}, ${formatDay(s.date)}: ${total} open (${STACK.map((l) => `${s.levelCounts[l]} ${RISK_LEVEL_LABEL[l].toLowerCase()}`).join(', ')}), ${s.occurred} occurred${s.moves ? `; ${s.moves.new} new, ${s.moves.closed} closed, ${s.moves.up} up, ${s.moves.down} down` : ''}`;
            return (
              <li key={s.id} className="flex w-24 shrink-0 flex-col items-center gap-1.5">
                <span className="font-mono text-xs text-foreground">{total}</span>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <div tabIndex={0} role="img" aria-label={summary} className="flex w-9 flex-col justify-end gap-0.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/50" style={{ height: BAR_HEIGHT }}>
                      {STACK.map((level) => {
                        const n = s.levelCounts[level];
                        if (!n) return null;
                        return <span key={level} className={cn('block w-full rounded-[3px]', LEVEL_TONE[level].swatch)} style={{ height: Math.max(3, (n / max) * (BAR_HEIGHT - 8)) }} />;
                      })}
                    </div>
                  </TooltipTrigger>
                  <TooltipContent side="top" className="flex flex-col gap-0.5">
                    <span className="font-medium">{s.label}</span>
                    {STACK.map((l) => (
                      <span key={l}>
                        {RISK_LEVEL_LABEL[l]}: {s.levelCounts[l]}
                      </span>
                    ))}
                    <span>Occurred: {s.occurred}</span>
                  </TooltipContent>
                </Tooltip>
                <span className="w-full truncate text-center text-[11.5px] text-foreground" title={s.label}>
                  {s.label}
                </span>
                <span className="text-[11px] text-subtle-foreground">{formatDay(s.date, 'd MMM')}</span>
                <span className="text-center text-[11px] leading-4 text-subtle-foreground">
                  {s.moves ? `+${s.moves.new} new · ${s.moves.closed} closed · ${s.moves.up}↑ ${s.moves.down}↓` : 'baseline'}
                  {s.occurred ? ` · ${s.occurred} occurred` : ''}
                </span>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

const DOC_LANGUAGE = { fr: 'French', en: 'English' } as const;

/** The kickoff and COPIL documents generated so far, each printed again from its snapshot. */
export function RiskDocuments({ documents }: { documents: RiskSnapshotDto[] }) {
  const pdf = useRiskSnapshotPdf();
  if (!documents.length) return null;
  return (
    <section aria-labelledby="documents-title" className="flex min-w-0 flex-col gap-3 rounded-2xl border bg-fill-faint p-4">
      <h2 id="documents-title" className="text-[14.5px] font-medium tracking-tight text-foreground">
        Documents
      </h2>
      <ul className="flex flex-col divide-y">
        {documents.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5 first:pt-0 last:pb-0">
            <DocumentText className="size-4 shrink-0 text-brand-muted" />
            <div className="flex min-w-0 flex-1 basis-48 flex-col">
              <span className="truncate text-[13.5px] text-foreground">{d.label}</span>
              <span className="text-xs text-subtle-foreground">
                {formatDay(d.date)}
                {d.document ? ` · ${DOC_LANGUAGE[d.document.language]}` : ''}
              </span>
            </div>
            <Button
              size="sm"
              variant="outline"
              loading={pdf.isPending && pdf.variables === d.id}
              onClick={() => pdf.mutate(d.id, { onSuccess: saveFile, onError: (e) => toast.error(getErrorMessage(e)) })}
            >
              <DocumentDownload className="size-4" />
              Download
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
