import { differenceInSeconds, format, formatDistanceStrict } from 'date-fns';

/**
 * Display formatting: use these everywhere instead of ad-hoc toLocaleString so
 * numbers and dates read the same across the app.
 */
const LOCALE = 'en-GB';

type DateInput = Date | string | number;
const toDate = (d: DateInput) => (d instanceof Date ? d : new Date(d));

export function formatNumber(value: number, options: Intl.NumberFormatOptions = {}): string {
  return new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1, ...options }).format(value);
}

export function formatMoney(value: number, currency: string): string {
  try {
    return new Intl.NumberFormat(LOCALE, { style: 'currency', currency, maximumFractionDigits: 0 }).format(value);
  } catch {
    return `${formatNumber(value)} ${currency}`;
  }
}

/** "just now", "5 min ago", "in 2 days". */
export function formatRelative(date: DateInput, now: Date = new Date()): string {
  const d = toDate(date);
  if (Math.abs(differenceInSeconds(now, d)) < 45) return 'just now';
  return formatDistanceStrict(d, now, { addSuffix: true }).replace('minutes', 'min').replace('minute', 'min');
}

/** "27 Sep 2026, 14:05". */
export function formatDateTime(date: DateInput): string {
  return format(toDate(date), 'd MMM yyyy, HH:mm');
}

/** A calendar day `yyyy-mm-dd` (no time zone) → "4 Jan 2027" (or another date-fns pattern). */
export function formatDay(iso: string, pattern = 'd MMM yyyy'): string {
  const [y, m, d] = iso.split('-').map(Number);
  return format(new Date(y!, (m ?? 1) - 1, d ?? 1), pattern);
}

/** "1 card", "3 cards". */
export function plural(n: number, word: string, many = `${word}s`): string {
  return `${formatNumber(n)} ${n === 1 ? word : many}`;
}

export const percent = (ratio: number) => `${Math.round(ratio * 100)}%`;

/** "1 jour ouvré", "3 working days": the number as is, for text in any language (`plural` formats it the English way). */
export const countOf = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Codes in reading order, numbers compared as numbers: F-2 before F-10,
 * RG-10.1 after F-10, TC-999 before TC-1000, R-99 before R-100.
 */
export const compareCodes = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });

/** A name as a file-name part: "Café & Co." → "cafe-co"; `fallback` ("project") when nothing is left. */
export const fileSlug = (name: string, fallback = 'project') =>
  name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || fallback;
