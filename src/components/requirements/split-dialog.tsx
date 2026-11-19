'use client';

import * as React from 'react';
import { Add, CloseCircle } from 'iconsax-react';
import { toast } from 'sonner';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '~/components/ui/dialog';
import { Input } from '~/components/ui/input';
import { Textarea } from '~/components/ui/textarea';
import { useSplitRequirement } from '~/hooks/data';
import { getErrorMessage } from '~/lib/api-errors';
import type { RequirementDto } from '~/types';

/** One requirement that states several things becomes several (the first keeps the code). */
export function SplitDialog({ projectId, specId, requirement, onOpenChange }: { projectId: string; specId: string; requirement: RequirementDto | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={Boolean(requirement)} onOpenChange={onOpenChange}>
      <DialogContent className="window rounded-2xl! sm:max-w-2xl">
        {requirement ? <Body projectId={projectId} specId={specId} requirement={requirement} onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function Body({ projectId, specId, requirement, onDone }: { projectId: string; specId: string; requirement: RequirementDto; onDone: () => void }) {
  const sentences = requirement.text.split(/(?<=[.!?])\s+/).filter(Boolean);
  const half = Math.ceil(sentences.length / 2);
  const [parts, setParts] = React.useState([
    { title: requirement.title, text: sentences.slice(0, half).join(' ') || requirement.text },
    { title: `${requirement.title} (2)`, text: sentences.slice(half).join(' ') || requirement.text },
  ]);
  const split = useSplitRequirement(projectId, specId);
  const [error, setError] = React.useState<string | null>(null);
  const set = (i: number, key: 'title' | 'text', value: string) => setParts((p) => p.map((x, n) => (n === i ? { ...x, [key]: value } : x)));

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (parts.some((p) => !p.title.trim() || !p.text.trim())) return setError('Every part needs a title and a text.');
        split.mutate(
          { id: requirement.id, body: { parts: parts.map((p) => ({ title: p.title.trim(), text: p.text.trim() })) } },
          { onSuccess: () => (toast.success(`${requirement.code} split in ${parts.length}`), onDone()), onError: (err) => setError(getErrorMessage(err)) },
        );
      }}
    >
      <DialogHeader>
        <DialogTitle>Split {requirement.code}</DialogTitle>
        <DialogDescription>The first part keeps {requirement.code} and the items covering it; the others become {requirement.code}.1, {requirement.code}.2…</DialogDescription>
      </DialogHeader>
      <ol className="flex flex-col gap-3">
        {parts.map((p, i) => (
          <li key={i} className="flex flex-col gap-2 rounded-xl border bg-fill-faint p-3">
            <div className="flex items-center gap-2">
              <span className="w-14 shrink-0 font-mono text-xs text-subtle-foreground">{i === 0 ? requirement.code : `${requirement.code}.${i}`}</span>
              <Input aria-label={`Title of part ${i + 1}`} value={p.title} onChange={(e) => set(i, 'title', e.target.value)} />
              {parts.length > 2 ? (
                <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove part ${i + 1}`} onClick={() => setParts((x) => x.filter((_, n) => n !== i))}>
                  <CloseCircle className="size-4" />
                </Button>
              ) : null}
            </div>
            <Textarea aria-label={`Text of part ${i + 1}`} value={p.text} onChange={(e) => set(i, 'text', e.target.value)} className="min-h-16 text-[13px]" />
          </li>
        ))}
      </ol>
      {error ? <p role="alert" className="text-[13px] text-danger-muted">{error}</p> : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="button" variant="ghost" size="sm" disabled={parts.length >= 10} onClick={() => setParts((p) => [...p, { title: '', text: '' }])}>
          <Add className="size-4" />
          Another part
        </Button>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" loading={split.isPending}>
            Split in {parts.length}
          </Button>
        </div>
      </div>
    </form>
  );
}
