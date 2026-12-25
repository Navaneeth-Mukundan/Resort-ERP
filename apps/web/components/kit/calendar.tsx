'use client';

import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { addDays } from '@resort/shared';
import { dayToDate, todayString } from '@/lib/dates';
import { cn } from '@/lib/utils';

export interface CalendarProps {
  /** Day shown when it opens (`YYYY-MM-DD`). */
  initial?: string;
  /** Selected day, or the start of a selected range. */
  from?: string;
  /** End of a selected range. */
  to?: string;
  min?: string;
  max?: string;
  onSelect: (day: string) => void;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** A month grid of plain calendar days (no time zones involved except for "today", which is Asia/Dubai). Weeks start on Monday. */
export function Calendar({ initial, from, to, min, max, onSelect }: CalendarProps) {
  const t = useTranslations('kit.calendar');
  const locale = useLocale();
  const today = todayString();
  const start = initial || from || today;
  const [view, setView] = useState({ year: Number(start.slice(0, 4)), month: Number(start.slice(5, 7)) - 1 });

  const first = `${view.year}-${pad(view.month + 1)}-01`;
  const lead = (dayToDate(first).getUTCDay() + 6) % 7; // Monday = 0
  const gridStart = addDays(first, -lead);
  const days = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  const shift = (by: number) =>
    setView((v) => {
      const m = v.month + by;
      return { year: v.year + Math.floor(m / 12), month: ((m % 12) + 12) % 12 };
    });
  const fmt = (opts: Intl.DateTimeFormatOptions, day: string) => new Intl.DateTimeFormat(locale, { ...opts, timeZone: 'UTC' }).format(dayToDate(day));
  const weekdays = days.slice(0, 7);
  const lo = from && to && to < from ? to : from;
  const hi = from && to && to < from ? from : to;

  return (
    <div className="w-72 space-y-3">
      <div className="flex items-center justify-between">
        <button type="button" aria-label={t('previous')} onClick={() => shift(-1)} className="rounded-full p-2 text-muted hover:bg-surface-2 hover:text-ink">
          <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
        </button>
        <p aria-live="polite" className="text-body-strong text-ink">{fmt({ month: 'long', year: 'numeric' }, first)}</p>
        <button type="button" aria-label={t('next')} onClick={() => shift(1)} className="rounded-full p-2 text-muted hover:bg-surface-2 hover:text-ink">
          <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
        </button>
      </div>
      <div role="grid" aria-label={fmt({ month: 'long', year: 'numeric' }, first)} className="grid grid-cols-7 gap-y-1 text-center">
        {weekdays.map((d) => (
          <span key={d} role="columnheader" aria-label={fmt({ weekday: 'long' }, d)} className="pb-1 text-caption text-faint">
            {fmt({ weekday: 'narrow' }, d)}
          </span>
        ))}
        {days.map((d) => {
          const inMonth = Number(d.slice(5, 7)) - 1 === view.month;
          const disabled = Boolean((min && d < min) || (max && d > max));
          const selected = d === lo || d === hi;
          const between = lo !== undefined && hi !== undefined && d > lo && d < hi;
          return (
            <button
              key={d}
              type="button"
              role="gridcell"
              disabled={disabled}
              aria-selected={selected || between}
              aria-current={d === today ? 'date' : undefined}
              aria-label={fmt({ dateStyle: 'full' }, d)}
              onClick={() => onSelect(d)}
              className={cn(
                'mx-auto flex size-9 items-center justify-center rounded-full text-small tabular-nums transition-colors duration-fast ease-standard disabled:opacity-30',
                inMonth ? 'text-ink' : 'text-faint',
                between && 'rounded-none bg-accent-soft',
                selected ? 'bg-ink text-bg' : !between && 'hover:bg-surface-2',
                d === today && !selected && 'ring-1 ring-inset ring-accent',
              )}
            >
              {Number(d.slice(8, 10))}
            </button>
          );
        })}
      </div>
    </div>
  );
}
