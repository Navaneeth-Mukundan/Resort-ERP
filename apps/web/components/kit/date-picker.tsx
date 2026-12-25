'use client';

import { useState } from 'react';
import { CalendarDays, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { formatDay, isDay } from '@/lib/dates';
import { cn } from '@/lib/utils';
import { Calendar } from './calendar';

export interface DatePickerProps {
  /** `YYYY-MM-DD`, or an empty string for no date. */
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  id?: string;
  placeholder?: string;
  /** Show a clear button when a date is set. */
  clearable?: boolean;
  disabled?: boolean;
  /** `raised` for use on a surface-2 panel. */
  tone?: 'default' | 'raised';
  className?: string;
  'aria-label'?: string;
  'aria-invalid'?: true | undefined;
  'aria-describedby'?: string | undefined;
}

/** One calendar day, shown as `dd MMM yyyy`. Opens a month grid; days are Asia/Dubai calendar days stored as `YYYY-MM-DD`. */
export function DatePicker({ value, onChange, min, max, id, placeholder, clearable, disabled, tone = 'default', className, ...aria }: DatePickerProps) {
  const t = useTranslations('kit.datePicker');
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const has = isDay(value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className={cn('relative', className)}>
        <PopoverTrigger asChild>
          <button
            type="button"
            id={id}
            disabled={disabled}
            dir="ltr"
            {...aria}
            className={cn('flex h-11 w-full items-center gap-3 rounded-input px-4 text-start text-body text-ink transition-colors duration-fast ease-standard hover:bg-surface-3 disabled:opacity-50 aria-[invalid=true]:bg-danger-soft', tone === 'raised' ? 'bg-surface' : 'bg-surface-2')}
          >
            <CalendarDays className="size-4 shrink-0 text-faint" aria-hidden />
            <span className={cn('truncate tabular-nums', !has && 'text-faint')}>{has ? formatDay(value, locale) : (placeholder ?? t('placeholder'))}</span>
          </button>
        </PopoverTrigger>
        {clearable && has ? (
          <button type="button" aria-label={t('clear')} onClick={() => onChange('')} className="absolute end-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-faint hover:text-ink">
            <X className="size-3.5" aria-hidden />
          </button>
        ) : null}
      </div>
      <PopoverContent>
        <Calendar
          from={has ? value : undefined}
          min={min}
          max={max}
          onSelect={(d) => {
            onChange(d);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
