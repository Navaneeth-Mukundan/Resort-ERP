'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { ArrowLeftRight, ConciergeBell, FileSignature, LogIn, LogOut, MoonStar, Plus, ShieldAlert } from 'lucide-react';
import type { FrontDeskRow } from '@resort/shared';
import { Avatar } from '@/components/kit/avatar';
import { EmptyState } from '@/components/kit/empty-state';
import { ErrorState } from '@/components/kit/error-state';
import { MoneyText } from '@/components/kit/money-text';
import { PageHeader } from '@/components/kit/page-header';
import { SegmentedControl } from '@/components/kit/segmented-control';
import { UnitStatusBadge } from '@/components/units/unit-status-badge';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useFrontDesk } from '@/lib/api/hooks/bookings';
import { useToday } from '@/lib/api/hooks/night-audit';
import { useSession } from '@/lib/auth/session';
import { formatDay } from '@/lib/dates';
import { propertyPath } from '@/lib/shell/paths';
import { StayDialogs } from './stay-dialogs';
import type { StayTarget } from './stay-dialogs';

const TABS = ['arrivals', 'inHouse', 'departures'] as const;
type Tab = (typeof TABS)[number];

/** Front desk: who arrives, who is in house and who leaves today, one row per unit, with the action for each. */
export function FrontDeskPage() {
  const t = useTranslations('frontDesk');
  const locale = useLocale();
  const { can } = useSession();
  const today = useToday();
  const property = useCurrentProperty();
  const propertyId = property?.id ?? '';
  const slug = property?.slug ?? '';
  const desk = useFrontDesk(propertyId);
  const [tab, setTab] = useState<Tab>('arrivals');
  const [target, setTarget] = useState<StayTarget | null>(null);
  const data = desk.data;
  const rows = data?.[tab] ?? [];

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('description', { day: formatDay(today, locale) })}
        actions={
          <>
            {can('reports.operational.view') ? (
              <Button variant="secondary" asChild>
                <Link href={propertyPath(slug, 'front-desk/night-audit')}>
                  <MoonStar className="size-4" aria-hidden />
                  {t('nightAudit')}
                </Link>
              </Button>
            ) : null}
            {can('bookings.create') ? (
              <Button asChild>
                <Link href={`${propertyPath(slug, 'bookings/new')}?source=walk_in`}>
                  <Plus className="size-4" aria-hidden />
                  {t('walkIn')}
                </Link>
              </Button>
            ) : null}
          </>
        }
      />
      <SegmentedControl
        className="mb-4"
        aria-label={t('tabsLabel')}
        value={tab}
        onValueChange={setTab}
        options={TABS.map((x) => ({ value: x, label: data ? t('tabCount', { tab: t(`tabs.${x}`), count: data[x].length }) : t(`tabs.${x}`) }))}
      />
      {desk.isPending ? (
        <Skeleton className="h-96 w-full" />
      ) : desk.isError || !data ? (
        <ErrorState description={t('loadError')} action={<Button variant="secondary" onClick={() => desk.refetch()}>{t('retry')}</Button>} />
      ) : (
        <Card className="py-2">
          {rows.length === 0 ? (
            <EmptyState icon={ConciergeBell} title={t(`empty.${tab}`)} />
          ) : (
            <ul className="divide-y divide-default" aria-label={t(`tabs.${tab}`)}>
              {rows.map((r) => (
                <DeskRow key={r.lineId} row={r} tab={tab} slug={slug} canEdit={can('bookings.update')} onAction={(kind) => setTarget({ kind, bookingId: r.bookingId, lineId: r.lineId })} />
              ))}
            </ul>
          )}
        </Card>
      )}
      <StayDialogs target={target} propertyId={propertyId} slug={slug} onClose={() => setTarget(null)} />
    </>
  );
}

function DeskRow({ row: r, tab, slug, canEdit, onAction }: { row: FrontDeskRow; tab: Tab; slug: string; canEdit: boolean; onAction: (kind: StayTarget['kind']) => void }) {
  const t = useTranslations('frontDesk');
  const locale = useLocale();
  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-3 py-4">
      <div className="flex min-w-56 flex-1 items-center gap-4">
        <Avatar name={r.guestName} />
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2">
            <Link href={propertyPath(slug, `bookings/${r.bookingId}`)} className="rounded-xs text-body-strong text-ink hover:underline">{r.guestName}</Link>
            {r.vip ? <Badge tone="accent">{t('row.vip')}</Badge> : null}
            {r.blacklisted ? <Badge tone="danger"><ShieldAlert className="size-3.5" aria-hidden />{t('row.blacklisted')}</Badge> : null}
          </p>
          <p className="text-small text-muted">
            {r.unitCount > 1 ? t('row.group', { number: r.confirmationNo, name: r.groupName || r.confirmationNo, count: r.unitCount }) : r.confirmationNo}
          </p>
        </div>
      </div>
      <div className="w-44 space-y-1">
        <p className="truncate text-body-strong text-ink">{r.unitName}</p>
        {tab === 'arrivals' ? <UnitStatusBadge status={r.unitStatus} /> : <p className="truncate text-small text-muted">{r.keyNumber ? t('row.key', { type: r.unitTypeName, key: r.keyNumber }) : r.unitTypeName}</p>}
      </div>
      <div className="w-56 space-y-1 text-small">
        <p className="tabular-nums text-ink">{t('row.stay', { arrival: formatDay(r.arrival, locale), departure: formatDay(r.departure, locale) })}</p>
        <p className="text-muted">{t('row.party', { nights: r.nights, guests: r.adults + r.children })}</p>
        {r.overdue ? <Badge tone="warning">{tab === 'arrivals' ? t('row.late') : t('row.overdue')}</Badge> : null}
      </div>
      <div className="w-28 text-small">
        <p className="text-muted">{t('row.balance')}</p>
        <MoneyText fils={r.balance} className={r.balance > 0 ? 'text-body-strong text-warning' : 'text-ink'} />
      </div>
      <div className="ms-auto flex items-center gap-2">
        <Button variant="ghost" size="icon" asChild>
          <Link href={`${propertyPath(slug, `bookings/${r.bookingId}/registration`)}?unit=${r.lineId}`} aria-label={t('row.card', { guest: r.guestName })} title={t('row.card', { guest: r.guestName })}>
            <FileSignature className="size-4" aria-hidden />
          </Link>
        </Button>
        {canEdit && tab === 'arrivals' ? (
          <Button size="sm" onClick={() => onAction('checkIn')}><LogIn className="size-4 rtl:rotate-180" aria-hidden />{t('actions.checkIn')}</Button>
        ) : null}
        {canEdit && tab === 'inHouse' ? (
          <Button variant="secondary" size="sm" onClick={() => onAction('move')}><ArrowLeftRight className="size-4" aria-hidden />{t('actions.move')}</Button>
        ) : null}
        {canEdit && tab !== 'arrivals' ? (
          <Button variant={tab === 'departures' ? 'primary' : 'secondary'} size="sm" onClick={() => onAction('checkOut')}><LogOut className="size-4 rtl:rotate-180" aria-hidden />{t('actions.checkOut')}</Button>
        ) : null}
      </div>
    </li>
  );
}
