'use client';

import * as React from 'react';
import { DocumentUpload } from 'iconsax-react';
import { Button } from '~/components/ui/button';
import { cn } from '~/lib/utils';

const MAX_MB = 30;

/** Drop a PDF, or pick one. Checks the type and size before anything is sent. */
export function PdfDropzone({ onFile, pending, title, hint }: { onFile: (file: File) => void; pending: boolean; title: string; hint: string }) {
  const input = React.useRef<HTMLInputElement>(null);
  const [over, setOver] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const pick = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) return setError('Only PDF files.');
    if (file.size > MAX_MB * 1024 * 1024) return setError(`The PDF is over ${MAX_MB} MB.`);
    setError(null);
    onFile(file);
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (!pending) pick(e.dataTransfer.files);
      }}
      className={cn(
        'flex flex-col items-center gap-3 rounded-2xl border border-dashed bg-fill-faint px-6 py-12 text-center transition-colors',
        over ? 'border-brand bg-brand-subtle/40' : 'border-border-strong',
      )}
    >
      <span className="flex size-12 items-center justify-center rounded-xl border bg-fill-raised">
        <DocumentUpload className="size-6 text-brand" />
      </span>
      <div className="flex flex-col gap-1">
        <p className="text-[15px] font-medium text-foreground">{title}</p>
        <p className="max-w-md text-[13px] text-muted-foreground">{hint}</p>
      </div>
      <input ref={input} type="file" accept="application/pdf,.pdf" className="sr-only" tabIndex={-1} onChange={(e) => (pick(e.target.files), (e.target.value = ''))} />
      <Button onClick={() => input.current?.click()} loading={pending}>
        Choose a PDF
      </Button>
      {error ? (
        <p role="alert" className="text-[13px] text-danger-muted">
          {error}
        </p>
      ) : (
        <p className="text-xs text-subtle-foreground">Text-based PDF, up to {MAX_MB} MB and 150 pages. Or drop it here.</p>
      )}
    </div>
  );
}
