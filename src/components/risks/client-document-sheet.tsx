'use client';

import * as React from 'react';
import { DocumentDownload } from 'iconsax-react';
import { toast } from 'sonner';
import { DatePicker } from '~/components/shared/date-picker';
import { Button } from '~/components/ui/button';
import { Field, FieldLabel } from '~/components/ui/field';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '~/components/ui/sheet';
import { Skeleton } from '~/components/ui/skeleton';
import { useRiskPdf, useRiskPreview } from '~/hooks/data';
import { getErrorMessage } from '~/lib/api-errors';
import { cn } from '~/lib/utils';
import type { RiskDocMode } from '~/schemas/risks';
import type { Language } from '~/schemas/tests';
import { saveFile, todayIso } from './risk-ui';
import { useReturnFocus } from '~/hooks/use-return-focus';

const PAGE_W = 1123;
const PAGE_H = 794;
const GAP = 24;

/**
 * The client document (test-plan spec §3.8, §8.2): French or English, kickoff
 * or steering committee (COPIL, with its date), previewed exactly as it
 * prints. "Download PDF" stores the snapshot with the document, so it can be
 * downloaded again from Documents.
 */
export function ClientDocumentSheet({ projectId, open, onOpenChange, kickoffFrozen }: { projectId: string; open: boolean; onOpenChange: (open: boolean) => void; kickoffFrozen: boolean }) {
  const focus = useReturnFocus();
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" {...focus} className="window w-full gap-0 p-0 sm:m-3 sm:h-[calc(100%-1.5rem)] sm:max-w-[min(820px,calc(100vw-1.5rem))] sm:rounded-2xl">
        {open ? <Body projectId={projectId} kickoffFrozen={kickoffFrozen} /> : null}
      </SheetContent>
    </Sheet>
  );
}

function Body({ projectId, kickoffFrozen }: { projectId: string; kickoffFrozen: boolean }) {
  const [language, setLanguage] = React.useState<Language>('fr');
  const [mode, setMode] = React.useState<RiskDocMode>(kickoffFrozen ? 'copil' : 'kickoff');
  const [date, setDate] = React.useState<string>(todayIso);
  const pdf = useRiskPdf(projectId);
  const preview = useRiskPreview(projectId, { lang: language, mode, date: mode === 'copil' ? date : null });

  const download = async () => {
    try {
      const file = await pdf.mutateAsync({ lang: language, mode, date: mode === 'copil' ? date : undefined });
      saveFile(file);
      toast.success('Client document generated', { description: file.fileName });
    } catch (e) {
      toast.error(getErrorMessage(e));
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-col gap-1 border-b px-5 pt-5 pr-14 pb-4">
        <SheetTitle className="text-lg font-semibold tracking-tight">Client document</SheetTitle>
        <SheetDescription className="text-[13px] text-muted-foreground">
          Reviewed, client-visible risks only. A kickoff document freezes the baseline; a COPIL document shows what moved since the last one.
        </SheetDescription>
      </div>
      <div className="flex flex-wrap items-end gap-3 border-b px-5 py-3">
        <Segmented label="Language" value={language} onChange={setLanguage} options={[['fr', 'Français'], ['en', 'English']]} />
        <Segmented label="Mode" value={mode} onChange={setMode} options={[['kickoff', 'Kickoff'], ['copil', 'COPIL']]} />
        {mode === 'copil' ? (
          <Field className="w-full gap-1.5 sm:w-56">
            <FieldLabel htmlFor="copil-date">COPIL date</FieldLabel>
            <DatePicker id="copil-date" value={date} onChange={(v) => setDate(v ?? todayIso())} clearable={false} />
          </Field>
        ) : null}
        <Button className="ml-auto" onClick={download} loading={pdf.isPending} disabled={mode === 'kickoff' && kickoffFrozen}>
          <DocumentDownload className="size-4" />
          Download PDF
        </Button>
      </div>
      {mode === 'kickoff' && kickoffFrozen ? (
        <p className="border-b bg-warning-subtle px-5 py-2.5 text-[13px] text-warning-muted">The kickoff baseline is frozen: download it from Documents, or make a COPIL document.</p>
      ) : null}
      <Preview html={preview.data ?? ''} error={preview.isError ? getErrorMessage(preview.error) : null} />
    </div>
  );
}

function Segmented<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm leading-snug font-medium text-foreground">{label}</span>
      <div role="group" aria-label={label} className="flex w-fit rounded-lg border bg-fill p-0.5">
        {options.map(([v, l]) => (
          <button
            key={v}
            type="button"
            aria-pressed={value === v}
            onClick={() => onChange(v)}
            className={cn('h-8 rounded-md px-3 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring/50', value === v ? 'bg-fill-raised text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground')}
          >
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The document's landscape pages, scaled to the sheet; scrolls vertically only. */
function Preview({ html, error }: { html: string; error: string | null }) {
  const box = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(0);
  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const pages = (html.match(/<section class="page/g) ?? []).length || 1;
  const height = pages * (PAGE_H + GAP);
  const scale = width ? width / PAGE_W : 0;
  // A neutral backdrop between the pages, whatever the app's theme (the frame paints its own canvas).
  const doc = html.replace('</head>', `<style>html,body{background:#16171b!important}.page{margin:0 0 ${GAP}px}</style></head>`);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 px-5 py-4">
      <span className="text-xs text-subtle-foreground">
        {html ? `Preview · ${pages} ${pages === 1 ? 'page' : 'pages'}` : 'Preview'}
      </span>
      <div ref={box} className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto rounded-xl border bg-fill scrollbar-thin">
        {error ? (
          <p role="alert" className="p-4 text-[13px] text-danger-muted">
            {error}
          </p>
        ) : !html ? (
          <Skeleton className="aspect-[297/210] w-full" />
        ) : (
          <div style={{ height: height * scale }}>
            <iframe
              title="Client document preview"
              srcDoc={doc}
              sandbox=""
              style={{ width: PAGE_W, height, transform: `scale(${scale})`, transformOrigin: '0 0', border: 0, display: 'block' }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
