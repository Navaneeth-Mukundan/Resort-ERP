import { addDays, eachDay } from '@resort/shared';

export { addDays, eachDay };

/** Today as `YYYY-MM-DD` in the given time zone (the property's, Abu Dhabi unless told otherwise). */
export function todayString(timeZone = 'Asia/Dubai', now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** A calendar day as a Date at UTC midnight, for formatting with `timeZone: 'UTC'` (no shifting at midnight). */
export const dayToDate = (day: string): Date => new Date(`${day}T00:00:00Z`);

/** `25 Dec 2026` (dd MMM yyyy) for a calendar day. English uses fixed English month names; other locales use Intl. */
export function formatDay(day: string, locale = 'en'): string {
  const d = dayToDate(day);
  if (Number.isNaN(d.getTime())) return '';
  if (locale.startsWith('en')) {
    const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
    return `${String(d.getUTCDate()).padStart(2, '0')} ${month} ${d.getUTCFullYear()}`;
  }
  return new Intl.DateTimeFormat(locale, { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d);
}

export const isDay = (value: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(dayToDate(value).getTime());
