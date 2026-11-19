'use client';

import * as React from 'react';
import { Calendar as CalendarIcon, CloseCircle } from 'iconsax-react';
import { formatDay } from '~/lib/format';
import { Button } from '~/components/ui/button';
import { Calendar } from '~/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '~/components/ui/popover';
import { cn } from '~/lib/utils';

/** `YYYY-MM-DD` ↔ a local Date at midnight (the calendar works in local days). */
function parse(value: string): Date {
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d);
}
function serialize(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/**
 * Date-only picker (Popover + Calendar). The value is `YYYY-MM-DD` or null; never a native date input.
 * Pass `id` and `aria-invalid` from the form field so the label and error are wired.
 */
export function DatePicker({
  value,
  onChange,
  placeholder = 'Pick a date',
  clearable = true,
  disabled,
  id,
  className,
  'aria-invalid': ariaInvalid,
  'aria-describedby': ariaDescribedBy,
}: {
  value: string | null | undefined;
  onChange: (value: string | null) => void;
  placeholder?: string;
  clearable?: boolean;
  disabled?: boolean;
  id?: string;
  className?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const selected = value ? parse(value) : undefined;

  return (
    <div className={cn('relative flex w-full items-center', className)}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            disabled={disabled}
            aria-invalid={ariaInvalid}
            aria-describedby={ariaDescribedBy}
            className={cn(
              'h-9.5 w-full justify-start gap-2 px-3 font-normal',
              !value && 'text-muted-foreground',
              clearable && value && 'pr-9',
            )}
          >
            <CalendarIcon aria-hidden className="size-4 text-muted-foreground" />
            {value ? <span className="tabular-nums">{formatDay(value, 'EEE d MMM yyyy')}</span> : placeholder}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="start">
          <Calendar
            mode="single"
            selected={selected}
            defaultMonth={selected}
            weekStartsOn={1}
            autoFocus
            onSelect={(date) => {
              onChange(date ? serialize(date) : null);
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
      {clearable && value && !disabled ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="Clear date"
          className="absolute right-1.5"
          onClick={() => onChange(null)}
        >
          <CloseCircle aria-hidden />
        </Button>
      ) : null}
    </div>
  );
}
