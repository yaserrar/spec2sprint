'use client';

import * as React from 'react';
import { Calendar as CalendarIcon, CloseCircle } from 'iconsax-react';
import { Button } from '~/components/ui/button';
import { Calendar } from '~/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '~/components/ui/popover';
import { formatDay } from '~/lib/format';

const parse = (v: string) => {
  const [y, m, d] = v.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d);
};
const serialize = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Several calendar days (holidays, days off): a calendar in a popover, chips for the picked days. */
export function MultiDatePicker({ id, value, onChange, defaultMonth }: { id?: string; value: string[]; onChange: (value: string[]) => void; defaultMonth?: string }) {
  const sorted = [...value].sort();
  return (
    <div className="flex flex-col gap-2">
      <Popover>
        <PopoverTrigger asChild>
          <Button id={id} type="button" variant="outline" className="w-fit justify-start gap-2 font-normal text-muted-foreground">
            <CalendarIcon aria-hidden className="size-4" />
            {value.length ? `${value.length} day${value.length === 1 ? '' : 's'} off` : 'Pick days off'}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="start">
          <Calendar
            mode="multiple"
            selected={value.map(parse)}
            defaultMonth={sorted[0] ? parse(sorted[0]) : defaultMonth ? parse(defaultMonth) : undefined}
            weekStartsOn={1}
            onSelect={(days) => onChange((days ?? []).map(serialize).sort())}
          />
        </PopoverContent>
      </Popover>
      {sorted.length ? (
        <ul className="flex flex-wrap gap-1.5">
          {sorted.map((d) => (
            <li key={d} className="inline-flex items-center gap-1 rounded-full border bg-fill-raised py-0.5 pr-1 pl-2.5 text-xs text-foreground">
              {formatDay(d, 'EEE d MMM yyyy')}
              <button type="button" aria-label={`Remove ${formatDay(d)}`} onClick={() => onChange(value.filter((x) => x !== d))} className="rounded-full text-subtle-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50">
                <CloseCircle className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
