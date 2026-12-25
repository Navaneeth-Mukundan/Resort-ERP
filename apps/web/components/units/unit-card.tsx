'use client';

import { useTranslations } from 'next-intl';
import { BedDouble, ImageOff } from 'lucide-react';
import type { UnitRecord } from '@resort/shared';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import { UnitStatusBadge } from './unit-status-badge';

/** One unit as a card: cover photo, name, type, bedrooms and status. The whole card opens the drawer. */
export function UnitCard({ unit, selected, onSelect, onOpen }: { unit: UnitRecord; selected: boolean; onSelect?: (value: boolean) => void; onOpen: () => void }) {
  const t = useTranslations('units');
  return (
    <div className={cn('group relative overflow-hidden rounded-card bg-surface shadow-card transition-shadow duration-fast hover:shadow-overlay', selected && 'ring-2 ring-accent')}>
      <button type="button" onClick={onOpen} className="block w-full text-start">
        <div className="relative aspect-video bg-surface-2">
          {unit.coverUrl ? (
            // Signed file URLs change per request, so next/image optimization is of no use here.
            <img src={unit.coverUrl} alt="" className="size-full object-cover" loading="lazy" />
          ) : (
            <span className="flex size-full flex-col items-center justify-center gap-2 text-faint">
              <ImageOff className="size-6" aria-hidden />
              <span className="text-caption">{t('cards.noPhoto')}</span>
            </span>
          )}
        </div>
        <div className="space-y-3 p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-h2 text-ink">{unit.name}</p>
              <p className="truncate text-small text-muted">{unit.unitTypeName}</p>
            </div>
            <UnitStatusBadge status={unit.effectiveStatus} />
          </div>
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-small text-muted">
            <span className="inline-flex items-center gap-1.5">
              <BedDouble className="size-4" aria-hidden />
              {t('bedrooms', { count: unit.bedrooms })}
            </span>
            <span>{t('sleeps', { adults: unit.maxAdults, children: unit.maxChildren })}</span>
            {!unit.active ? <span className="text-warning">{t('inactive')}</span> : null}
          </p>
          {unit.features.length > 0 ? (
            <p className="truncate text-caption text-faint">
              {unit.features.slice(0, 3).map((f) => t(`features.${f}`)).join(', ')}
              {unit.features.length > 3 ? ` ${t('cards.more', { count: unit.features.length - 3 })}` : ''}
            </p>
          ) : null}
        </div>
      </button>
      {onSelect ? (
        <span className="absolute start-3 top-3 rounded-md bg-surface p-1 shadow-card">
          <Checkbox checked={selected} onCheckedChange={(v) => onSelect(v === true)} aria-label={t('cards.select', { name: unit.name })} />
        </span>
      ) : null}
    </div>
  );
}
