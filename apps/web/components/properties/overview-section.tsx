'use client';

import { useFormatter, useTranslations } from 'next-intl';
import { BarChart3 } from 'lucide-react';
import { formatAed } from '@resort/shared';
import type { OverviewResult } from '@resort/shared';
import { EmptyState } from '@/components/kit/empty-state';
import { Card, CardEyebrow, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';

/**
 * "All properties" on top of the picker for owners and managers: combined figures for the month, then a
 * per-property comparison. With no bookings or expenses yet it says so instead of showing zeros.
 */
export function OverviewSection({ data, loading }: { data: OverviewResult | undefined; loading: boolean }) {
  const t = useTranslations('properties.overview');
  const format = useFormatter();
  const percent = (rate: number) => format.number(rate, { style: 'percent', maximumFractionDigits: 0 });

  if (loading || !data) return <Skeleton className="h-56 rounded-card" />;

  const totals = [
    { key: 'revenue', value: formatAed(data.totals.revenue) },
    { key: 'expenses', value: formatAed(data.totals.expenses) },
    { key: 'profit', value: formatAed(data.totals.profit) },
    { key: 'occupancy', value: percent(data.totals.occupancyRate) },
    { key: 'adr', value: formatAed(data.totals.adr) },
    { key: 'revpar', value: formatAed(data.totals.revpar) },
  ] as const;

  return (
    <Card aria-labelledby="overview-title">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <CardTitle id="overview-title">{t('title')}</CardTitle>
        <CardEyebrow>{t('subtitle', { count: data.properties.length })}</CardEyebrow>
      </div>
      {data.hasData ? (
        <>
          <dl className="mt-6 grid grid-cols-2 gap-gutter sm:grid-cols-3 xl:grid-cols-6">
            {totals.map((s) => (
              <div key={s.key}>
                <dt className="text-small text-muted">{t(s.key)}</dt>
                <dd className="mt-1 text-h1 text-ink">{s.value}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-6 overflow-x-auto">
            <table className="w-full text-start text-small">
              <caption className="sr-only">{t('comparison')}</caption>
              <thead>
                <tr className="text-muted">
                  <th scope="col" className="py-2 pe-4 text-start font-normal">{t('property')}</th>
                  {(['revenue', 'expenses', 'profit', 'occupancy', 'adr', 'revpar'] as const).map((k) => (
                    <th key={k} scope="col" className="px-4 py-2 text-end font-normal">{t(k)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.properties.map((p) => (
                  <tr key={p.propertyId} className="border-t border-hairline">
                    <th scope="row" className="py-3 pe-4 text-start text-body-strong text-ink">{p.name}</th>
                    <td className="px-4 py-3 text-end">{formatAed(p.revenue)}</td>
                    <td className="px-4 py-3 text-end">{formatAed(p.expenses)}</td>
                    <td className="px-4 py-3 text-end">{formatAed(p.profit)}</td>
                    <td className="px-4 py-3 text-end">{percent(p.occupancyRate)}</td>
                    <td className="px-4 py-3 text-end">{formatAed(p.adr)}</td>
                    <td className="px-4 py-3 text-end">{formatAed(p.revpar)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div className="mt-4 rounded-panel bg-surface-2">
          <EmptyState icon={BarChart3} title={t('emptyTitle')} />
          <p className="-mt-8 px-6 pb-10 text-center text-small text-muted">{t('emptyText')}</p>
        </div>
      )}
    </Card>
  );
}
