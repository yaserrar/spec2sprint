'use client';

import * as React from 'react';
import { ArrowLeft2, ArrowRight2 } from 'iconsax-react';
import { Button } from '~/components/ui/button';
import { Skeleton } from '~/components/ui/skeleton';
import { cn } from '~/lib/utils';

/**
 * One page of the spec, rendered with pdf.js in the browser (spec §3.1:
 * "Open page shows the source page next to the requirement"). The document
 * is loaded once per URL and kept for the session.
 */
type PdfDocument = { numPages: number; getPage: (n: number) => Promise<PdfPageProxy> };
type PdfPageProxy = {
  getViewport: (o: { scale: number }) => { width: number; height: number };
  render: (o: { canvas: HTMLCanvasElement; canvasContext: CanvasRenderingContext2D; viewport: unknown }) => { promise: Promise<void>; cancel: () => void };
};

const documents = new Map<string, Promise<PdfDocument>>();

async function loadDocument(url: string): Promise<PdfDocument> {
  let doc = documents.get(url);
  if (!doc) {
    doc = (async () => {
      const pdfjs = await import('pdfjs-dist');
      pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
      return (await pdfjs.getDocument({ url, verbosity: 0 }).promise) as unknown as PdfDocument;
    })();
    documents.set(url, doc);
    doc.catch(() => documents.delete(url));
  }
  return doc;
}

export function PdfPage({ url, page, onPageChange, className }: { url: string; page: number; onPageChange?: (page: number) => void; className?: string }) {
  const canvas = React.useRef<HTMLCanvasElement>(null);
  const box = React.useRef<HTMLDivElement>(null);
  const [pages, setPages] = React.useState<number | null>(null);
  const [width, setWidth] = React.useState(0);
  // Which render finished last, and how: anything else is still loading.
  const key = `${url}#${page}#${width}`;
  const [result, setResult] = React.useState<{ key: string; ok: boolean } | null>(null);
  const state = result?.key === key ? (result.ok ? 'ready' : 'error') : 'loading';

  React.useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.round(entry!.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  React.useEffect(() => {
    if (!width) return;
    let cancelled = false;
    let task: { cancel: () => void } | null = null;
    const current = `${url}#${page}#${width}`;
    (async () => {
      try {
        const doc = await loadDocument(url);
        if (cancelled) return;
        setPages(doc.numPages);
        const p = await doc.getPage(Math.min(Math.max(1, page), doc.numPages));
        const base = p.getViewport({ scale: 1 });
        const scale = width / base.width;
        const ratio = window.devicePixelRatio || 1;
        const viewport = p.getViewport({ scale: scale * ratio });
        const c = canvas.current;
        if (!c || cancelled) return;
        c.width = viewport.width;
        c.height = viewport.height;
        c.style.width = `${width}px`;
        c.style.height = `${Math.round(viewport.height / ratio)}px`;
        const render = p.render({ canvas: c, canvasContext: c.getContext('2d')!, viewport });
        task = render;
        await render.promise;
        if (!cancelled) setResult({ key: current, ok: true });
      } catch (error) {
        if (!cancelled && !(error instanceof Error && error.name === 'RenderingCancelledException')) setResult({ key: current, ok: false });
      }
    })();
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [url, page, width]);

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      {onPageChange ? (
        <div className="flex items-center justify-between gap-2">
          <Button size="icon-sm" variant="ghost" aria-label="Previous page" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
            <ArrowLeft2 className="size-4" />
          </Button>
          <span className="font-mono text-xs text-muted-foreground">
            Page {page}
            {pages ? ` of ${pages}` : ''}
          </span>
          <Button size="icon-sm" variant="ghost" aria-label="Next page" disabled={pages !== null && page >= pages} onClick={() => onPageChange(page + 1)}>
            <ArrowRight2 className="size-4" />
          </Button>
        </div>
      ) : null}
      <div ref={box} className="relative w-full overflow-hidden rounded-lg border bg-white">
        {state === 'loading' ? <Skeleton className="absolute inset-0 rounded-none" /> : null}
        {state === 'error' ? <p className="p-6 text-center text-[13px] text-neutral-600">This page could not be shown.</p> : null}
        <canvas ref={canvas} aria-label={`Spec page ${page}`} role="img" className={cn('block', state === 'error' && 'hidden')} style={{ minHeight: state === 'loading' ? 360 : undefined }} />
      </div>
    </div>
  );
}
