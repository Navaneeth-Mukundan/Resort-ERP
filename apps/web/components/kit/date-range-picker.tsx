'use client';

import { useState } from 'react';
import { CalendarDays } from 'lucide-react';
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
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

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

const presets: { id: RangePreset; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'this-week', label: 'This week' },
  { id: 'this-month', label: 'This month' },
  { id: 'last-month', label: 'Last month' },
];

export interface DateRangePickerProps {
  value: DateRange;
  onChange: (range: DateRange) => void;
  className?: string;
}

export function DateRangePicker({ value, onChange, className }: DateRangePickerProps) {
  const [open, setOpen] = useState(false);
  const active = presets.find((p) => {
    const r = presetRange(p.id);
    return r.from === value.from && r.to === value.to;
  });
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant={open ? 'accent' : 'secondary'} className={cn('tabular-nums', className)}>
          <CalendarDays className="size-4" aria-hidden />
          {active ? active.label : `${value.from} → ${value.to}`}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 space-y-4">
        <div className="grid grid-cols-2 gap-2">
          {presets.map((p) => (
            <Button
              key={p.id}
              size="sm"
              variant={active?.id === p.id ? 'accent' : 'secondary'}
              onClick={() => {
                onChange(presetRange(p.id));
                setOpen(false);
              }}
            >
              {p.label}
            </Button>
          ))}
        </div>
        <div className="space-y-2 border-t border-default pt-4">
          <p className="text-caption text-faint">Custom range</p>
          <div className="grid grid-cols-2 gap-2">
            <Input
              type="date"
              aria-label="From"
              value={value.from}
              max={value.to}
              onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })}
            />
            <Input
              type="date"
              aria-label="To"
              value={value.to}
              min={value.from}
              onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value })}
            />
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
