/**
 * Calendar days as ISO strings (yyyy-mm-dd), computed in UTC so a plan never
 * shifts with the machine's time zone or daylight saving.
 */
export type IsoDate = string;

const DAY_MS = 86_400_000;

export function parseIso(date: IsoDate): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y!, (m ?? 1) - 1, d ?? 1);
}

export function toIso(ms: number): IsoDate {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(date: IsoDate, days: number): IsoDate {
  return toIso(parseIso(date) + days * DAY_MS);
}

/** 0 = Sunday … 6 = Saturday. */
export function weekday(date: IsoDate): number {
  return new Date(parseIso(date)).getUTCDay();
}

export const isWeekend = (date: IsoDate) => {
  const d = weekday(date);
  return d === 0 || d === 6;
};

export function isWorkingDay(date: IsoDate, nonWorking: ReadonlySet<IsoDate>) {
  return !isWeekend(date) && !nonWorking.has(date);
}

/** Working days from `start` to `end`, both included. */
export function workingDaysBetween(start: IsoDate, end: IsoDate, nonWorking: ReadonlySet<IsoDate>) {
  let count = 0;
  for (let t = parseIso(start); t <= parseIso(end); t += DAY_MS) {
    if (isWorkingDay(toIso(t), nonWorking)) count++;
  }
  return count;
}

/** The last working day on or before `date` (the date itself when it's a working day). */
export function lastWorkingDayOnOrBefore(date: IsoDate, nonWorking: ReadonlySet<IsoDate>, floor: IsoDate) {
  let t = parseIso(date);
  const min = parseIso(floor);
  while (t > min && !isWorkingDay(toIso(t), nonWorking)) t -= DAY_MS;
  return toIso(t);
}

export const isIsoDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && toIso(parseIso(value)) === value;
