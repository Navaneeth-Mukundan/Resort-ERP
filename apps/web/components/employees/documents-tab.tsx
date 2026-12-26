'use client';

import { useLocale, useTranslations } from 'next-intl';
import { FileCheck2 } from 'lucide-react';
import type { ExpiringDocument } from '@resort/shared';
import { EmptyState } from '@/components/kit/empty-state';
import { Card, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useExpiringDocuments } from '@/lib/api/hooks/employees';
import { formatDay } from '@/lib/dates';
import { EmployeeLink, ExpiryBadge, LoadError } from './parts';

const GROUPS: { key: 'expired' | 'week' | 'month' | 'later'; has: (days: number) => boolean }[] = [
  { key: 'expired', has: (d) => d < 0 },
  { key: 'week', has: (d) => d >= 0 && d <= 7 },
  { key: 'month', has: (d) => d > 7 && d <= 30 },
  { key: 'later', has: (d) => d > 30 },
];

/** Documents that expired or expire within 60 days, in the same steps as the alerts. */
export function DocumentsTab({ propertyId }: { propertyId: string }) {
  const t = useTranslations('employees.expiry');
  const td = useTranslations('employees.documentTypes');
  const locale = useLocale();
  const list = useExpiringDocuments(propertyId);
  if (list.isPending) return <Skeleton className="h-96 w-full rounded-card" />;
  if (list.isError) return <LoadError onRetry={() => void list.refetch()} />;
  const row = (d: ExpiringDocument) => (
    <li key={d.id} className="grid items-center gap-x-6 gap-y-2 py-4 sm:grid-cols-12">
      <div className="sm:col-span-5"><EmployeeLink employee={d.employee} tab="documents" /></div>
      <div className="sm:col-span-3">
        <p className="text-small text-ink">{td(d.type)}</p>
        <p dir="ltr" className="text-start text-caption tabular-nums text-muted">{d.number}</p>
      </div>
      <p className="text-small tabular-nums text-ink sm:col-span-2">{formatDay(d.expiryDate, locale)}</p>
      <div className="sm:col-span-2 sm:text-end"><ExpiryBadge days={d.daysLeft} /></div>
    </li>
  );
  return (
    <div className="space-y-gutter">
      <p className="text-small text-muted">{t('text')}</p>
      {list.data.length === 0 ? <Card><EmptyState icon={FileCheck2} title={t('none')} /></Card> : null}
      {GROUPS.map(({ key, has }) => {
        const rows = list.data.filter((d) => has(d.daysLeft));
        return rows.length === 0 ? null : (
          <Card key={key}>
            <CardTitle>{t(`groups.${key}`)}</CardTitle>
            <ul className="mt-2 divide-y divide-default">{rows.map(row)}</ul>
          </Card>
        );
      })}
    </div>
  );
}
