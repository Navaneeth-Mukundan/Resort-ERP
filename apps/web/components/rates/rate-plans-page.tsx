'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { CalendarDays, Plus, Tags } from 'lucide-react';
import { formatAed } from '@resort/shared';
import type { RatePlanRecord } from '@resort/shared';
import { EmptyState } from '@/components/kit/empty-state';
import { ErrorState } from '@/components/kit/error-state';
import { PageHeader } from '@/components/kit/page-header';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { useUnitTypes } from '@/lib/api/hooks/properties';
import { useRatePlans } from '@/lib/api/hooks/units';
import { useSession } from '@/lib/auth/session';
import { propertyPath } from '@/lib/shell/paths';
import { RateNav } from './rate-nav';
import { RatePlanEditor } from './rate-plan-editor';

export function RatePlansPage() {
  const t = useTranslations('rates.plans');
  const tc = useTranslations('rates.plans.card');
  const { can } = useSession();
  const property = useCurrentProperty();
  const propertyId = property?.id ?? '';
  const slug = property?.slug ?? '';
  const canManage = can('rates.manage');
  const plans = useRatePlans(propertyId);
  const types = useUnitTypes(propertyId);
  const [editing, setEditing] = useState<RatePlanRecord | 'new' | null>(null);
  const rows = plans.data ?? [];
  const noTypes = types.isSuccess && (types.data ?? []).length === 0;

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          canManage && !noTypes ? (
            <Button onClick={() => setEditing('new')}>
              <Plus className="size-4" aria-hidden />
              {t('add')}
            </Button>
          ) : undefined
        }
      />
      <RateNav slug={slug} />
      {plans.isError ? (
        <ErrorState description={t('loadError')} action={<Button variant="secondary" onClick={() => void plans.refetch()}>{t('retry')}</Button>} />
      ) : plans.isPending ? (
        <div className="grid gap-gutter sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-64 rounded-card" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={Tags}
          title={noTypes ? t('emptyNoTypes') : t('empty')}
          action={noTypes ? <Button asChild variant="outline"><Link href={propertyPath(slug, 'units/types')}>{t('goToTypes')}</Link></Button> : undefined}
        />
      ) : (
        <ul className="grid gap-gutter sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => setEditing(p)} className="flex h-full w-full flex-col gap-4 rounded-card bg-surface p-6 text-start shadow-card transition-shadow duration-fast hover:shadow-overlay">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-h2 text-ink">{p.name}</p>
                    <p className="truncate text-small text-muted">{p.unitTypeName}</p>
                  </div>
                  {!p.active ? <span className="rounded-full bg-warning-soft px-3 py-1 text-caption text-warning">{tc('inactive')}</span> : null}
                </div>
                <dl className="grid grid-cols-2 gap-4">
                  <div>
                    <dt className="text-caption text-muted">{tc('base')}</dt>
                    <dd className="text-h1 text-ink">{formatAed(p.baseRate)}</dd>
                  </div>
                  <div>
                    <dt className="text-caption text-muted">{tc('weekend')}</dt>
                    <dd className="text-h1 text-ink">{p.weekendRate === null ? <span className="text-small text-muted">{tc('sameAsBase')}</span> : formatAed(p.weekendRate)}</dd>
                  </div>
                </dl>
                <ul className="mt-auto flex flex-wrap gap-2 text-caption text-muted">
                  <li className="rounded-full bg-surface-2 px-3 py-1">{p.maxStay === null ? tc('stay', { min: p.minStay }) : tc('stayMax', { min: p.minStay, max: p.maxStay })}</li>
                  <li className="rounded-full bg-surface-2 px-3 py-1">{t(`mealPlans.${p.mealPlan}`)}</li>
                  <li className="rounded-full bg-surface-2 px-3 py-1">{t(`policies.${p.cancellation.policy}`)}</li>
                  <li className="rounded-full bg-surface-2 px-3 py-1">{tc('seasons', { count: p.seasonalOverrides.length })}</li>
                </ul>
              </button>
            </li>
          ))}
        </ul>
      )}
      {rows.length > 0 ? (
        <p className="mt-6">
          <Button asChild variant="ghost">
            <Link href={propertyPath(slug, 'rates/calendar')}>
              <CalendarDays className="size-4" aria-hidden />
              {t('openCalendar')}
            </Link>
          </Button>
        </p>
      ) : null}
      <RatePlanEditor propertyId={propertyId} editing={editing} canManage={canManage} onClose={() => setEditing(null)} />
    </>
  );
}
