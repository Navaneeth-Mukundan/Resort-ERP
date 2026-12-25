'use client';

import type { ReactNode } from 'react';
import { Search, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

export interface FilterBarProps {
  search: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder?: string;
  /** Filter controls (selects, DateRangePicker…). */
  children?: ReactNode;
  /** Right-aligned extras (view switcher, export). */
  end?: ReactNode;
  className?: string;
}

export function FilterBar({
  search,
  onSearchChange,
  searchPlaceholder,
  children,
  end,
  className,
}: FilterBarProps) {
  const t = useTranslations('kit.filterBar');
  const placeholder = searchPlaceholder ?? t('searchPlaceholder');
  return (
    <div className={cn('flex flex-wrap items-center gap-3', className)}>
      <div className="relative min-w-56 flex-1 sm:max-w-xs">
        <Search className="pointer-events-none absolute start-4 top-1/2 size-4 -translate-y-1/2 text-faint" aria-hidden />
        <Input
          type="search"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
          className="rounded-full ps-10 pe-10"
        />
        {search ? (
          <button
            type="button"
            aria-label={t('clearSearch')}
            onClick={() => onSearchChange('')}
            className="absolute end-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-faint hover:text-ink"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        ) : null}
      </div>
      {children}
      {end ? <div className="ms-auto flex items-center gap-3">{end}</div> : null}
    </div>
  );
}
