'use client';

import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { ImageOff, MapPin } from 'lucide-react';
import { SETUP_STEPS } from '@resort/shared';
import type { PropertyRecord, PropertyStats } from '@resort/shared';
import { formatAed } from '@resort/shared';
import { Button } from '@/components/ui/button';
import { propertyPath, setupPath } from '@/lib/shell/paths';

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-caption text-muted">{label}</dt>
      <dd className="mt-0.5 truncate text-h2 text-ink">{value}</dd>
    </div>
  );
}

export interface PropertyCardProps {
  property: PropertyRecord;
  stats: PropertyStats | undefined;
  statsFailed: boolean;
  canManage: boolean;
  onDeleteDraft: (property: PropertyRecord) => void;
}

/** Cover photo, name, location and today's numbers. Drafts show where setup stopped instead. */
export function PropertyCard({ property, stats, statsFailed, canManage, onDeleteDraft }: PropertyCardProps) {
  const t = useTranslations('properties.card');
  const tw = useTranslations('properties.wizard');
  const format = useFormatter();
  const isDraft = property.status === 'draft';
  const step = Math.max(0, SETUP_STEPS.indexOf(property.setupStep));

  const cover = property.coverUrl ? (
    <img src={property.coverUrl} alt="" className="size-full object-cover" />
  ) : (
    <span className="flex size-full flex-col items-center justify-center gap-2 text-faint">
      <ImageOff className="size-6" aria-hidden />
      <span className="text-caption">{t('noPhoto')}</span>
    </span>
  );

  const header = (
    <>
      <div className="relative aspect-video overflow-hidden rounded-panel bg-surface-2">
        {cover}
        {isDraft ? (
          <span className="absolute start-3 top-3 rounded-full bg-surface px-3 py-1 text-caption text-ink shadow-card">{t('draft')}</span>
        ) : null}
      </div>
      <div className="mt-4 min-w-0">
        <h2 className="truncate text-h2 text-ink">{property.name}</h2>
        <p className="mt-1 flex items-center gap-1.5 text-small text-muted">
          <MapPin className="size-4 shrink-0" aria-hidden />
          <span className="truncate">{property.location || property.address.city || '—'}</span>
          <span aria-hidden>·</span>
          <span className="shrink-0">{t('units', { count: property.unitCount })}</span>
        </p>
      </div>
    </>
  );

  if (isDraft) {
    return (
      <article className="flex flex-col rounded-card bg-surface p-4 shadow-card">
        {header}
        <p className="mt-4 text-small text-muted">
          {t('setupAt', { step: step + 1, total: SETUP_STEPS.length, name: tw(`steps.${property.setupStep}`) })}
        </p>
        {canManage ? (
          <div className="mt-4 flex flex-wrap gap-2">
            <Button asChild size="sm">
              <Link href={setupPath(property.id)}>{t('continueSetup')}</Link>
            </Button>
            <Button variant="ghost" size="sm" onClick={() => onDeleteDraft(property)}>
              {t('deleteDraft')}
            </Button>
          </div>
        ) : null}
      </article>
    );
  }

  const percent = (rate: number) => format.number(rate, { style: 'percent', maximumFractionDigits: 0 });
  const count = (n: number) => format.number(n);
  const money = (fils: number | null) => (fils === null ? '—' : formatAed(fils));

  return (
    <article className="relative flex flex-col rounded-card bg-surface p-4 shadow-card transition-colors duration-fast hover:bg-surface-2">
      {header}
      <Link
        href={propertyPath(property.slug, 'dashboard')}
        aria-label={t('openProperty', { name: property.name })}
        className="absolute inset-0 rounded-card"
      />
      {stats?.hasBookings ? (
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-hairline pt-4">
          <Stat label={t('occupancy')} value={percent(stats.occupancyRate)} />
          <Stat label={t('arrivals')} value={count(stats.arrivalsToday)} />
          <Stat label={t('departures')} value={count(stats.departuresToday)} />
          <Stat label={t('revenue')} value={money(stats.revenueMonth)} />
          <Stat label={t('outstanding')} value={money(stats.outstanding)} />
        </dl>
      ) : (
        <p className="mt-4 border-t border-hairline pt-4 text-small text-muted">{statsFailed ? t('statsError') : t('noBookings')}</p>
      )}
    </article>
  );
}
