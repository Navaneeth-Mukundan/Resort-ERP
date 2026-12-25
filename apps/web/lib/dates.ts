import { addDays, eachDay } from '@resort/shared';

export { addDays, eachDay };

/** Today as `YYYY-MM-DD` in the given time zone (the property's, Abu Dhabi unless told otherwise). */
export function todayString(timeZone = 'Asia/Dubai', now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** A calendar day as a Date at UTC midnight, for formatting with `timeZone: 'UTC'` (no shifting at midnight). */
export const dayToDate = (day: string): Date => new Date(`${day}T00:00:00Z`);
