import { useFormatter, useLocale, useTranslations } from 'next-intl';
import type { ReportCell, ReportColumn, ReportFormat, ReportWords } from '@resort/shared';
import { useCountries } from '@/components/guests/country';
import { dayToDate, formatDay } from '@/lib/dates';

type List = Exclude<ReportWords, 'labels'>;

/** Turns what the API sends (codes, days, fils) into words and numbers in the user's language. */
export function useReportText() {
  const t = useTranslations('reports.text');
  const format = useFormatter();
  const locale = useLocale();
  const countries = useCountries();
  const word = (list: List, key: string): string => { const path = `${list}.${key}` as Parameters<typeof t>[0]; return t.has(path) ? t(path) : key; };
  const month = (m: string, short = false) => format.dateTime(dayToDate(`${m}-01`), { month: short ? 'short' : 'long', year: 'numeric', timeZone: 'UTC' });

  const cell = (value: ReportCell, as: ReportFormat): string => {
    if (value === null || value === '') return '';
    if (typeof value === 'string') {
      if (value.startsWith('#')) return word('values', value.slice(1));
      if (as === 'day') return formatDay(value, locale);
      if (as === 'month') return month(value);
      return as === 'country' ? countries.name(value) : value;
    }
    if (as === 'money') return format.number(value / 100, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return as === 'percent' ? format.number(value, { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 }) : format.number(value);
  };
  /** Short enough for an axis: no year on days, thousands as K. */
  const label = (value: string, as: ReportFormat): string => (as === 'day' && !value.startsWith('#') ? format.dateTime(dayToDate(value), { day: 'numeric', month: 'short', timeZone: 'UTC' }) : as === 'month' && !value.startsWith('#') ? month(value, true) : cell(value, as));
  const short = (value: number, as: ReportFormat): string => (as === 'money' ? format.number(value / 100, { notation: 'compact', maximumFractionDigits: 1 }) : as === 'percent' ? format.number(value, { style: 'percent' }) : format.number(value));
  return { word, cell, label, short, header: (c: ReportColumn) => c.label ?? word('columns', c.key) };
}
export const isNumeric = (as: ReportFormat): boolean => as === 'money' || as === 'number' || as === 'percent';
