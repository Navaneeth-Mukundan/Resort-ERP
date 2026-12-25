'use client';

import { useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import {
  endOfMonth,
  endOfWeek,
  format,
  startOfMonth,
  startOfWeek,
  subMonths,
} from 'date-fns';
import { toZonedTime } from 'date-fns-tz';
import { DEFAULT_TIMEZONE } from '@resort/shared';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { formatDay } from '@/lib/dates';
import { cn } from '@/lib/utils';
import { Calendar } from './calendar';

/** ISO calendar dates (yyyy-MM-dd) in the business timezone, Asia/Dubai. */
export interface DateRange {
  from: string;
  to: string;
}

const iso = (d: Date) => format(d, 'yyyy-MM-dd');

export type RangePreset = 'today' | 'this-week' | 'this-month' | 'last-month';

export function presetRange(preset: RangePreset, now: Date = new Date()): DateRange {
  const d = toZonedTime(now, DEFAULT_TIMEZONE);
  switch (preset) {
    case 'today':
      return { from: iso(d), to: iso(d) };
    case 'this-week':
      return { from: iso(startOfWeek(d, { weekStartsOn: 1 })), to: iso(endOfWeek(d, { weekStartsOn: 1 })) };
    case 'this-month':
      return { from: iso(startOfMonth(d)), to: iso(endOfMonth(d)) };
    case 'last-month': {
      const last = subMonths(d, 1);
      return { from: iso(startOfMonth(last)), to: iso(endOfMonth(last)) };
    }
  }
}

const presets: RangePreset[] = ['today', 'this-week', 'this-month', 'last-month'];

export interface DateRangePickerProps {
  value: DateRange;
  onChange: (range: DateRange) => void;
  className?: string;
}

export function DateRangePicker({ value, onChange, className }: DateRangePickerProps) {
  const t = useTranslations('kit.dateRange');
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  // After the first click of a custom range we wait for the second one.
  const [picking, setPicking] = useState(false);
  const active = presets.find((p) => {
    const r = presetRange(p);
    return r.from === value.from && r.to === value.to;
  });
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setPicking(false);
      }}
    >
      <PopoverTrigger asChild>
        <Button variant={open ? 'accent' : 'secondary'} className={cn('tabular-nums', className)}>
          <CalendarDays className="size-4" aria-hidden />
          {active ? t(`presets.${active}`) : t('range', { from: formatDay(value.from, locale), to: formatDay(value.to, locale) })}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-fit space-y-4">
        <div className="grid grid-cols-2 gap-2">
          {presets.map((p) => (
            <Button
              key={p}
              size="sm"
              variant={active === p ? 'accent' : 'secondary'}
              onClick={() => {
                onChange(presetRange(p));
                setOpen(false);
              }}
            >
              {t(`presets.${p}`)}
            </Button>
          ))}
        </div>
        <div className="space-y-2 border-t border-default pt-4">
          <p className="text-caption text-faint">{picking ? t('pickEnd') : t('custom')}</p>
          <Calendar
            from={value.from}
            to={value.to}
            onSelect={(d) => {
              if (!picking) {
                onChange({ from: d, to: d });
                setPicking(true);
              } else {
                onChange(d < value.from ? { from: d, to: value.from } : { from: value.from, to: d });
                setPicking(false);
                setOpen(false);
              }
            }}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}
