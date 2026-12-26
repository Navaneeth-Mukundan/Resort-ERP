'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { CalendarX, CircleCheck, CreditCard, FileClock, FileX, LogIn, LogOut, MoonStar, UserRoundX, Wallet } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { DashboardData, FrontDeskRow } from '@resort/shared';
import { formatAed } from '@resort/shared';
import { THEME_SOURCE } from '@/components/bookings/badges';
import { StayDialogs } from '@/components/front-desk/stay-dialogs';
import type { StayTarget } from '@/components/front-desk/stay-dialogs';
import { Avatar } from '@/components/kit/avatar';
import { HatchedBarChart } from '@/components/kit/bar-chart-hatched';
import { ChartCard } from '@/components/kit/chart-card';
import { DonutChart } from '@/components/kit/donut-chart';
import { EmptyState } from '@/components/kit/empty-state';
import { ErrorState } from '@/components/kit/error-state';
import { PageHeader } from '@/components/kit/page-header';
import { StatCard } from '@/components/kit/stat-card';
import { TrendChart } from '@/components/kit/trend-chart';
import { UnitStatusStrip } from '@/components/kit/unit-status-strip';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useFrontDesk } from '@/lib/api/hooks/bookings';
import { useDashboard } from '@/lib/api/hooks/night-audit';
import { useSession } from '@/lib/auth/session';
import { dayToDate, formatDay } from '@/lib/dates';
import { propertyPath } from '@/lib/shell/paths';
import { BOOKING_SOURCES, sourceMeta } from '@/lib/theme/sources';

const LIST_ROWS = 6;

/** The property at a glance for its business day. Every figure comes from the bookings, folios and units. */
export function DashboardPage() {
  const t = useTranslations('dashboard');
  const locale = useLocale();
  const { can } = useSession();
  const property = useCurrentProperty();
  const slug = property?.slug ?? '';
  const dashboard = useDashboard(property?.id ?? '');
  const d = dashboard.data;
  if (dashboard.isPending) return <Skeleton className="h-96 w-full" />;
  if (!d) return <ErrorState description={t('loadError')} action={<Button variant="secondary" onClick={() => void dashboard.refetch()}>{t('retry')}</Button>} />;
  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('description', { property: property?.name ?? '', day: formatDay(d.day.date, locale) })}
        actions={
          can('reports.operational.view') ? <Button variant="secondary" asChild><Link href={propertyPath(slug, 'front-desk/night-audit')}><MoonStar className="size-4" aria-hidden />{t('nightAudit')}</Link></Button> : null
        }
      />
      <div className="space-y-gutter">
        <DayCards d={d} />
        <MoneyCards d={d} slug={slug} />
        <div className="grid gap-gutter lg:grid-cols-12">
          {d.money ? <RevenueChart months={d.money.byMonth} /> : <TrendCard d={d} />}
          <Alerts d={d} slug={slug} />
        </div>
        <UnitsNow units={d.units} />
        {can('bookings.view') ? <DayLists propertyId={property?.id ?? ''} slug={slug} canEdit={can('bookings.update')} /> : null}
        <div className="grid gap-gutter lg:grid-cols-12">
          {d.money ? <TrendCard d={d} /> : null}
          <Sources sources={d.sources} />
        </div>
      </div>
    </>
  );
}

function DayCards({ d }: { d: DashboardData }) {
  const t = useTranslations('dashboard');
  const format = useFormatter();
  const { occupied, available, rate } = d.occupancy;
  return (
    <div className="grid gap-gutter sm:grid-cols-2 xl:grid-cols-4">
      <StatCard label={t('occupancy')} value={format.number(rate, { style: 'percent' })} progress={{ value: Math.min(100, rate * 100), label: t('unitsShare', { occupied, available }) }} />
      <StatCard label={t('arrivals')} value={format.number(d.arrivals.total)} subStats={[{ label: t('stillToArrive'), value: d.arrivals.pending }, { label: t('arrived'), value: d.arrivals.total - d.arrivals.pending }]} />
      <StatCard label={t('departures')} value={format.number(d.departures.total)} subStats={[{ label: t('stillToLeave'), value: d.departures.pending }, { label: t('left'), value: d.departures.total - d.departures.pending }]} />
      <StatCard label={t('inHouse')} value={format.number(d.inHouse.guests)} subStats={[{ label: t('unitsInHouse'), value: d.inHouse.units }, { label: t('freeTonight'), value: Math.max(0, available - occupied) }]} />
    </div>
  );
}

function MoneyCards({ d, slug }: { d: DashboardData; slug: string }) {
  const t = useTranslations('dashboard');
  const format = useFormatter();
  // Whole dirhams: the cards are for reading at a glance, the reports have the fils.
  const aed = (fils: number) => format.number(fils / 100, { style: 'currency', currency: 'AED', maximumFractionDigits: 0 });
  const m = d.money;
  const e = d.expenses;
  if (!m && !e && d.outstanding === null) return null;
  return (
    <div className="grid gap-gutter sm:grid-cols-2 xl:grid-cols-4">
      {m ? (
        <>
          <StatCard
            label={t('revenueMonth')}
            value={aed(m.revenueMonth)}
            {...(m.revenueLastMonth > 0 ? { delta: ((m.revenueMonth - m.revenueLastMonth) / m.revenueLastMonth) * 100, deltaLabel: t('vsLastMonth') } : {})}
            subStats={[{ label: t('revenueToday'), value: aed(m.revenueToday) }]}
          />
          <StatCard label={t('adr')} value={aed(m.adr)} subStats={[{ label: t('revpar'), value: aed(m.revpar) }]} />
        </>
      ) : null}
      {d.outstanding !== null ? (
        <Card className="flex flex-col gap-4 only:col-span-full">
          <p className="text-small text-muted">{t('outstanding')}</p>
          <p className="font-display text-kpi tabular-nums text-ink">{aed(d.outstanding)}</p>
          <p className="text-small text-muted">{t('outstandingText')}</p>
          <Button variant="secondary" size="sm" className="mt-auto self-start" asChild><Link href={propertyPath(slug, 'billing')}>{t('openReport')}</Link></Button>
        </Card>
      ) : null}
      {e ? (
        <StatCard
          label={t('expenses')}
          value={aed(e.month)}
          goodWhen="down"
          action={<Button variant="secondary" size="sm" asChild><Link href={propertyPath(slug, 'expenses')}>{t('openExpenses')}</Link></Button>}
          {...(e.lastMonth > 0 ? { delta: ((e.month - e.lastMonth) / e.lastMonth) * 100, deltaLabel: t('vsLastMonth') } : {})}
          {...(e.budget > 0 ? { progress: { value: (e.month / e.budget) * 100, label: t('ofBudget', { share: e.month / e.budget, budget: aed(e.budget) }) } } : {})}
        />
      ) : null}
    </div>
  );
}

function RevenueChart({ months }: { months: NonNullable<DashboardData['money']>['byMonth'] }) {
  const t = useTranslations('dashboard');
  const format = useFormatter();
  const data = months.map((x) => ({ label: format.dateTime(dayToDate(`${x.month}-01`), { month: 'short', timeZone: 'UTC' }), value: x.revenue / 100, second: x.expenses / 100 }));
  return (
    <ChartCard className="lg:col-span-8" title={t('revenueChart')} actions={<span className="text-caption text-faint">{t('beforeTax')}</span>} chartClassName="h-72">
      <HatchedBarChart data={data} names={{ value: t('revenue'), second: t('expensesShort') }} formatValue={(v) => t('revenuePill', { value: format.number(v, { notation: 'compact', maximumFractionDigits: 1 }) })} />
    </ChartCard>
  );
}

function TrendCard({ d }: { d: DashboardData }) {
  const t = useTranslations('dashboard');
  const format = useFormatter();
  const locale = useLocale();
  const percent = (v: number) => format.number(v, { style: 'percent' });
  const [first, last] = [d.occupancyTrend[0]!, d.occupancyTrend.at(-1)!];
  return (
    <ChartCard className="lg:col-span-8" title={t('trend')} chartClassName="h-64">
      <TrendChart
        data={d.occupancyTrend.map((p) => ({ label: format.dateTime(dayToDate(p.date), { day: 'numeric', month: 'short', timeZone: 'UTC' }), value: p.rate, detail: t('trendPoint', { occupied: p.occupied, available: p.available }) }))}
        formatValue={percent}
        max={1}
        label={t('trendLabel', { first: percent(first.rate), from: formatDay(first.date, locale), last: percent(last.rate), to: formatDay(last.date, locale) })}
      />
    </ChartCard>
  );
}

function Sources({ sources }: { sources: DashboardData['sources'] }) {
  const t = useTranslations('dashboard');
  const ts = useTranslations('kit.source');
  const format = useFormatter();
  // The theme has fewer colors than there are sources: the small ones share "Other".
  const data = BOOKING_SOURCES.map((theme) => ({ name: ts(theme), color: sourceMeta[theme].color, value: sources.filter((s) => THEME_SOURCE[s.source] === theme).reduce((n, s) => n + s.count, 0) })).filter((x) => x.value > 0);
  const total = data.reduce((n, x) => n + x.value, 0);
  return (
    <ChartCard className="lg:col-span-4" title={t('sources')} chartClassName="h-72">
      {total === 0 ? (
        <p className="text-small text-muted">{t('noSources')}</p>
      ) : (
        <DonutChart
          data={data}
          center={
            <>
              <span className="font-display text-kpi-sm tabular-nums text-ink">{format.number(total)}</span>
              <span className="text-caption text-muted">{t('sourcesCenter', { count: total })}</span>
            </>
          }
        />
      )}
    </ChartCard>
  );
}

function UnitsNow({ units }: { units: DashboardData['units'] }) {
  const t = useTranslations('dashboard');
  const ts = useTranslations('kit.unitStatus');
  const items = [['occupied', units.occupied], ['vacant-clean', units.vacant_clean], ['vacant-dirty', units.vacant_dirty], ['out-of-order', units.out_of_order]] as const;
  return (
    <Card className="space-y-4">
      <CardTitle>{t('units')}</CardTitle>
      <UnitStatusStrip items={items.map(([status, count]) => ({ status, count, label: ts(status) }))} />
    </Card>
  );
}

function Alerts({ d, slug }: { d: DashboardData; slug: string }) {
  const t = useTranslations('dashboard.alerts');
  const locale = useLocale();
  const a = d.alerts;
  const items: { key: string; icon: LucideIcon; text: string; path: string; tone: string }[] = [
    ...(d.day.overdue ? [{ key: 'day', icon: MoonStar, text: t('dayOpen', { day: formatDay(d.day.date, locale) }), path: 'front-desk/night-audit', tone: 'bg-danger-soft text-danger' }] : []),
    ...(a.documents.expired > 0 ? [{ key: 'documentsExpired', icon: FileX, text: t('documentsExpired', { count: a.documents.expired }), path: 'employees?tab=documents', tone: 'bg-danger-soft text-danger' }] : []),
    ...(a.pendingApprovals > 0 ? [{ key: 'approvals', icon: Wallet, text: t('pendingApprovals', { count: a.pendingApprovals }), path: 'expenses?tab=approval', tone: 'bg-warning-soft text-warning' }] : []),
    ...(a.overbooked.length > 0 ? [{ key: 'overbooked', icon: CalendarX, text: t('overbooked', { count: a.overbooked.length, first: formatDay(a.overbooked[0]!, locale) }), path: 'calendar', tone: 'bg-danger-soft text-danger' }] : []),
    ...(a.unpaidDepartures > 0 ? [{ key: 'unpaid', icon: CreditCard, text: t('unpaidDepartures', { count: a.unpaidDepartures }), path: 'front-desk', tone: 'bg-warning-soft text-warning' }] : []),
    ...(a.overstays > 0 ? [{ key: 'overstays', icon: LogOut, text: t('overstays', { count: a.overstays }), path: 'front-desk', tone: 'bg-warning-soft text-warning' }] : []),
    ...(a.lateArrivals > 0 ? [{ key: 'late', icon: UserRoundX, text: t('lateArrivals', { count: a.lateArrivals }), path: 'front-desk', tone: 'bg-warning-soft text-warning' }] : []),
    ...(a.documents.soon > 0 ? [{ key: 'documentsSoon', icon: FileClock, text: t('documentsSoon', { count: a.documents.soon }), path: 'employees?tab=documents', tone: 'bg-warning-soft text-warning' }] : []),
  ];
  return (
    <Card className="lg:col-span-4">
      <CardTitle>{t('title')}</CardTitle>
      {items.length === 0 ? (
        <EmptyState icon={CircleCheck} title={t('none')} />
      ) : (
        <ul className="mt-3 divide-y divide-default">
          {items.map(({ key, icon: Icon, text, path, tone }) => (
            <li key={key}>
              <Link href={propertyPath(slug, path)} className="flex items-center gap-4 rounded-panel py-3 text-small text-ink hover:underline">
                <span className={`flex size-10 shrink-0 items-center justify-center rounded-full ${tone}`}><Icon className="size-4" aria-hidden /></span>
                {text}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Who still has to arrive and leave today, with the check-in and check-out one click away. */
function DayLists({ propertyId, slug, canEdit }: { propertyId: string; slug: string; canEdit: boolean }) {
  const t = useTranslations('dashboard.lists');
  const desk = useFrontDesk(propertyId);
  const [target, setTarget] = useState<StayTarget | null>(null);
  if (desk.isPending) return <Skeleton className="h-64 w-full" />;
  if (!desk.data) return null;
  const list = (kind: 'arrivals' | 'departures', rows: FrontDeskRow[]) => {
    const [action, Icon] = kind === 'arrivals' ? (['checkIn', LogIn] as const) : (['checkOut', LogOut] as const);
    return (
      <Card className="flex flex-col">
        <div className="flex items-center justify-between gap-4">
          <CardTitle>{t(kind)}</CardTitle>
          <Button variant="ghost" size="sm" asChild><Link href={propertyPath(slug, 'front-desk')}>{rows.length > LIST_ROWS ? t('more', { count: rows.length - LIST_ROWS }) : t('viewAll')}</Link></Button>
        </div>
        {rows.length === 0 ? (
          <EmptyState icon={CircleCheck} title={kind === 'arrivals' ? t('noArrivals') : t('noDepartures')} />
        ) : (
          <ul className="divide-y divide-default">
            {rows.slice(0, LIST_ROWS).map((r) => (
              <li key={r.lineId} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                <Avatar name={r.guestName} />
                <div className="min-w-0 flex-1">
                  <Link href={propertyPath(slug, `bookings/${r.bookingId}`)} className="rounded-xs text-body-strong text-ink hover:underline">{r.guestName}</Link>
                  <p className="truncate text-small text-muted">{t('row', { unit: r.unitName, nights: r.nights })}</p>
                </div>
                {r.overdue ? <Badge tone="warning">{kind === 'arrivals' ? t('late') : t('overdue')}</Badge> : null}
                {r.balance > 0 ? <span className="text-small tabular-nums text-warning">{t('due', { amount: formatAed(r.balance) })}</span> : null}
                {canEdit ? (
                  <Button size="sm" variant="secondary" aria-label={t(`${action}Of`, { guest: r.guestName })} onClick={() => setTarget({ kind: action, bookingId: r.bookingId, lineId: r.lineId })}>
                    <Icon className="size-4 rtl:rotate-180" aria-hidden />
                    {t(action)}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
    );
  };
  return (
    <div className="grid gap-gutter lg:grid-cols-2">
      {list('arrivals', desk.data.arrivals)}
      {list('departures', desk.data.departures)}
      <StayDialogs target={target} propertyId={propertyId} slug={slug} onClose={() => setTarget(null)} />
    </div>
  );
}
