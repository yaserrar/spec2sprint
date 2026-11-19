'use client';

import * as React from 'react';
import { CloseCircle } from 'iconsax-react';
import { cn } from '~/lib/utils';

/**
 * A list of short words (roles): type and press Enter or comma to add,
 * Backspace on an empty field removes the last one.
 */
export function ChipsInput({
  id,
  value,
  onChange,
  placeholder,
  suggestions = [],
  invalid,
  normalize = (v) => v.trim().toLowerCase(),
}: {
  id?: string;
  value: string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
  suggestions?: string[];
  invalid?: boolean;
  normalize?: (value: string) => string;
}) {
  const [draft, setDraft] = React.useState('');
  const add = (raw: string) => {
    const v = normalize(raw);
    if (v && !value.includes(v)) onChange([...value, v]);
    setDraft('');
  };
  const missing = suggestions.filter((s) => !value.includes(s));
  return (
    <div className="flex flex-col gap-2">
      <div
        className={cn(
          'flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border border-input bg-transparent px-2 py-1.5 shadow-xs focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30',
          invalid && 'border-destructive ring-3 ring-destructive/20',
        )}
      >
        {value.map((v) => (
          <span key={v} className="inline-flex h-6 items-center gap-1 rounded-full border bg-fill-raised pr-1 pl-2.5 text-xs text-foreground">
            {v}
            <button type="button" aria-label={`Remove ${v}`} onClick={() => onChange(value.filter((x) => x !== v))} className="rounded-full text-subtle-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50">
              <CloseCircle className="size-3.5" />
            </button>
          </span>
        ))}
        <input
          id={id}
          value={draft}
          onChange={(e) => (e.target.value.endsWith(',') ? add(e.target.value.slice(0, -1)) : setDraft(e.target.value))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add(draft);
            } else if (e.key === 'Backspace' && !draft && value.length) onChange(value.slice(0, -1));
          }}
          onBlur={() => draft && add(draft)}
          placeholder={value.length ? '' : placeholder}
          aria-invalid={invalid || undefined}
          className="min-w-24 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
      </div>
      {missing.length ? (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-subtle-foreground">
          Add:
          {missing.map((s) => (
            <button key={s} type="button" onClick={() => add(s)} className="rounded-full border border-dashed px-2 py-0.5 outline-none hover:border-border-strong hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50">
              + {s}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
