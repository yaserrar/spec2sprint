'use client';

import * as React from 'react';
import { Add, CloseCircle, TickCircle } from 'iconsax-react';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '~/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '~/components/ui/popover';
import { cn } from '~/lib/utils';

export type ComboOption = { value: string; label: string; hint?: string; group?: string; disabled?: boolean };

/** Several values from a long list: chips, plus a searchable popover to add more. */
export function MultiCombobox({
  id,
  options,
  value,
  onChange,
  placeholder,
  addLabel,
  empty = 'Nothing found.',
}: {
  id?: string;
  options: ComboOption[];
  value: string[];
  onChange: (value: string[]) => void;
  placeholder: string;
  addLabel: string;
  empty?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const byValue = new Map(options.map((o) => [o.value, o]));
  const groups = [...new Set(options.map((o) => o.group ?? ''))];
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);

  return (
    <div className="flex flex-col gap-2">
      {value.length ? (
        <ul className="flex flex-wrap gap-1.5">
          {value.map((v) => (
            <li key={v} className="inline-flex max-w-full items-center gap-1 rounded-full border bg-fill-raised py-0.5 pr-1 pl-2.5 text-xs text-foreground">
              <span className="truncate">{byValue.get(v)?.label ?? 'Unknown'}</span>
              <button type="button" aria-label={`Remove ${byValue.get(v)?.label ?? v}`} onClick={() => toggle(v)} className="shrink-0 rounded-full text-subtle-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50">
                <CloseCircle className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            id={id}
            type="button"
            className="inline-flex h-8 w-fit items-center gap-1.5 rounded-md border border-dashed px-2.5 text-[13px] text-muted-foreground outline-none hover:border-border-strong hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Add className="size-4" />
            {addLabel}
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-[min(28rem,calc(100vw-2rem))] p-0" align="start">
          <Command>
            <CommandInput placeholder={placeholder} />
            <CommandList className="max-h-72">
              <CommandEmpty>{empty}</CommandEmpty>
              {groups.map((g) => (
                <CommandGroup key={g || 'all'} heading={g || undefined}>
                  {options
                    .filter((o) => (o.group ?? '') === g)
                    .map((o) => (
                      <CommandItem key={o.value} value={`${o.label} ${o.hint ?? ''} ${o.value}`} disabled={o.disabled} onSelect={() => toggle(o.value)} className="gap-2">
                        <TickCircle className={cn('size-4 shrink-0', value.includes(o.value) ? 'text-brand' : 'opacity-0')} />
                        <span className="min-w-0 flex-1 truncate">{o.label}</span>
                        {o.hint ? <span className="shrink-0 font-mono text-[11px] text-subtle-foreground">{o.hint}</span> : null}
                      </CommandItem>
                    ))}
                </CommandGroup>
              ))}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
