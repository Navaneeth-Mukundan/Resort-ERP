'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { CircleCheck, MoonStar } from 'lucide-react';
import { addDays, formatAed, kpisOf, revenueOf } from '@resort/shared';
import type { NightAuditPreview, NightAuditRecord } from '@resort/shared';
import { useStamp } from '@/components/bookings/use-stamp';
import { ConfirmDialog } from '@/components/kit/confirm-dialog';
import { DataTable } from '@/components/kit/data-table';
import type { DataTableColumn } from '@/components/kit/data-table';
import { EmptyState } from '@/components/kit/empty-state';
import { ErrorState } from '@/components/kit/error-state';
import { MoneyText } from '@/components/kit/money-text';
import { PageHeader } from '@/components/kit/page-header';
import { StatCard } from '@/components/kit/stat-card';
import { toast } from '@/components/kit/toast';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Skeleton } from '@/components/ui/skeleton';
import { useStayMutation } from '@/lib/api/hooks/bookings';
import { nightAuditApi, useNightAudit, useNightAudits } from '@/lib/api/hooks/night-audit';
import { isApiError } from '@/lib/api/errors';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';
import { formatDay } from '@/lib/dates';
import { propertyPath } from '@/lib/shell/paths';
import { cn } from '@/lib/utils';

const link = 'rounded-xs text-body-strong text-ink hover:underline';
const SHOWN = 8;

/** Night audit: what is still open on the business day, the room charges to post, closing the day, and the days closed before. */
export function NightAuditPage() {
  const t = useTranslations('nightAudit');
  const property = useCurrentProperty();
  const propertyId = property?.id ?? '';
  const slug = property?.slug ?? '';
  const audit = useNightAudit(propertyId);
  return (
    <>
      {audit.isPending ? (
        <Skeleton className="h-96 w-full" />
      ) : audit.isError ? (
        <ErrorState description={t('loadError')} action={<Button variant="secondary" onClick={() => void audit.refetch()}>{t('retry')}</Button>} />
      ) : (
        // A new business day starts with a fresh selection.
        <OpenDay key={audit.data.day.date} audit={audit.data} propertyId={propertyId} slug={slug} />
      )}
      <ClosedDays propertyId={propertyId} />
    </>
  );
}

function OpenDay({ audit: a, propertyId, slug }: { audit: NightAuditPreview; propertyId: string; slug: string }) {
  const t = useTranslations('nightAudit');
  const locale = useLocale();
  const format = useFormatter();
  const stamp = useStamp();
  const message = useApiErrorMessage();
  const { can } = useSession();
  const [confirming, setConfirming] = useState(false);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const run = useStayMutation((noShows: string[]) => nightAuditApi.close(propertyId, { date: a.day.date, noShows }));
  const { date, calendarDay } = a.day;
  const day = formatDay(date, locale);
  // Before midnight guests may still arrive, so nobody is ticked until the day is over.
  const isNoShow = (b: NightAuditPreview['arrivals'][number]) => b.noShowFee !== null && (picked[b.bookingId] ?? (date < calendarDay || b.arrival < date));
  const noShows = a.arrivals.filter(isNoShow).map((b) => b.bookingId);
  const { totals } = a;
  const m = totals.money;
  const aed = (fils: number) => format.number(fils / 100, { style: 'currency', currency: 'AED', maximumFractionDigits: 0 });
  // Two side by side leave no room for full amounts.
  const short = (fils: number) => format.number(fils / 100, { style: 'currency', currency: 'AED', notation: 'compact', maximumFractionDigits: 1 });

  const close = () =>
    run.mutate(noShows, {
      onSuccess: () => toast({ title: t('confirm.done', { day }), tone: 'success' }),
      onError: (e) => toast({ title: isApiError(e) && (e.code === 'conflict' || e.code === 'validation_failed') ? t('confirm.changed') : message(e), tone: 'danger' }),
      onSettled: () => setConfirming(false),
    });

  return (
    <>
      <PageHeader
        eyebrow={t('openDay')}
        title={day}
        description={t('description')}
        actions={
          can('nightAudit.run') ? (
            <Button disabled={!a.canClose} onClick={() => setConfirming(true)}>
              <MoonStar className="size-4" aria-hidden />
              {t('close', { day })}
            </Button>
          ) : null
        }
      />
      <div role="status" className={cn('mb-6 space-y-1 text-small', a.day.overdue ? 'rounded-card bg-warning-soft p-4 text-ink' : 'text-muted')}>
        {a.day.overdue ? <p className="text-body-strong">{t('overdue')}</p> : null}
        {!a.canClose ? <p>{t('ahead', { day })}</p> : null}
        <p>{a.lastClosed ? t('lastClosed', { day: formatDay(a.lastClosed.date, locale), at: stamp(a.lastClosed.closedAt), by: a.lastClosed.closedBy }) : t('neverClosed')}</p>
        {!can('nightAudit.run') ? <p>{t('noPermission')}</p> : null}
      </div>

      <div className="grid gap-gutter sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label={t('stats.occupancy')}
          value={format.number(kpisOf({ ...totals, roomRevenue: 0 }).occupancyRate, { style: 'percent' })}
          subStats={[{ label: t('stats.arrivals'), value: totals.arrivals }, { label: t('stats.departures'), value: totals.departures }]}
        />
        <StatCard label={t('stats.inHouse')} value={format.number(totals.inHouseGuests)} subStats={[{ label: t('stats.inHouseUnits'), value: totals.inHouseUnits }, { label: t('stats.toPost'), value: totals.postedNights }]} />
        {m ? (
          <>
            <StatCard label={t('stats.revenue')} value={aed(revenueOf(m))} subStats={[{ label: t('stats.room'), value: short(m.roomRevenue) }, { label: m.credits > 0 ? t('stats.otherLessCredits') : t('stats.other'), value: short(m.otherRevenue - m.credits) }]} />
            <StatCard label={t('stats.payments')} value={aed(m.received)} subStats={[{ label: t('stats.refunded'), value: short(m.refunded) }, { label: t('stats.outstanding'), value: short(m.outstanding) }]} />
          </>
        ) : null}
      </div>

      <div className="mt-6 grid items-start gap-gutter lg:grid-cols-2">
        <Card className="space-y-3">
          <CardTitle>{t('arrivals.title')}</CardTitle>
          {a.arrivals.length === 0 ? (
            <EmptyState icon={CircleCheck} title={t('arrivals.none')} />
          ) : (
            <>
              <p className="text-small text-muted">{t('arrivals.text')}</p>
              <ul className="divide-y divide-default">
                {a.arrivals.map((b) => (
                  <li key={b.bookingId} className="flex items-center gap-4 py-3">
                    <Checkbox checked={isNoShow(b)} disabled={b.noShowFee === null || !can('nightAudit.run')} onCheckedChange={(v) => setPicked((p) => ({ ...p, [b.bookingId]: v === true }))} aria-label={t('arrivals.pick', { guest: b.guestName })} />
                    <div className="min-w-0 flex-1">
                      <Link href={propertyPath(slug, `bookings/${b.bookingId}`)} className={link}>{b.guestName}</Link>
                      <p className="text-small text-muted">{t('arrivals.row', { number: b.confirmationNo, units: b.unitNames.join(', '), arrival: formatDay(b.arrival, locale), departure: formatDay(b.departure, locale) })}</p>
                    </div>
                    <p className="max-w-48 text-end text-small text-muted">{b.noShowFee === null ? t('arrivals.fixed') : b.noShowFee > 0 ? t('arrivals.fee', { amount: formatAed(b.noShowFee) }) : t('arrivals.noFee')}</p>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>

        <Card className="space-y-3">
          <CardTitle>{t('unbalanced.title')}</CardTitle>
          {a.unbalanced.length === 0 ? (
            <EmptyState icon={CircleCheck} title={t('unbalanced.none')} />
          ) : (
            <>
              <p className="text-small text-muted">{t('unbalanced.text')}</p>
              <ul className="divide-y divide-default">
                {a.unbalanced.slice(0, SHOWN).map((f) => (
                  <li key={f.id} className="flex items-center justify-between gap-4 py-3">
                    <div className="min-w-0">
                      {can('payments.view') ? <Link href={propertyPath(slug, `billing/folios/${f.id}`)} className={link}>{f.name}</Link> : <span className="text-body-strong text-ink">{f.name}</span>}
                      <p className="text-small text-muted">{t('unbalanced.row', { number: f.number, date: formatDay(f.to, locale) })}</p>
                    </div>
                    <MoneyText fils={f.balance} className={f.balance > 0 ? 'text-body-strong text-warning' : 'text-body-strong'} />
                  </li>
                ))}
              </ul>
              {a.unbalanced.length > SHOWN && can('payments.view') ? (
                <Button variant="ghost" size="sm" asChild><Link href={propertyPath(slug, 'billing')}>{t('unbalanced.more', { count: a.unbalanced.length - SHOWN })}</Link></Button>
              ) : null}
            </>
          )}
        </Card>

        {a.overstays.length > 0 ? (
          <Card className="space-y-3 lg:col-span-2">
            <CardTitle>{t('overstays.title')}</CardTitle>
            <p className="text-small text-muted">{t('overstays.text')}</p>
            <ul className="divide-y divide-default">
              {a.overstays.map((r) => (
                <li key={r.lineId} className="py-3">
                  <Link href={propertyPath(slug, `bookings/${r.bookingId}`)} className={link}>{r.guestName}</Link>
                  <p className="text-small text-muted">{t('overstays.row', { number: r.confirmationNo, unit: r.unitName, departure: formatDay(r.departure, locale) })}</p>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}

        <Card className="space-y-3 lg:col-span-2">
          <CardTitle>{t('charges.title')}</CardTitle>
          {a.charges.length === 0 ? (
            <EmptyState icon={MoonStar} title={t('charges.none')} />
          ) : (
            <>
              <p className="text-small text-muted">{t('charges.text')}</p>
              <div className="overflow-x-auto">
                <table className="w-full text-small">
                  <thead>
                    <tr className="text-caption text-muted">
                      <th className="py-2 pe-4 text-start font-normal">{t('charges.guest')}</th>
                      <th className="py-2 pe-4 text-start font-normal">{t('charges.unit')}</th>
                      <th className="py-2 pe-4 text-start font-normal">{t('charges.night')}</th>
                      <th className="py-2 text-end font-normal">{t('charges.amount')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {a.charges.map((c) => (
                      <tr key={`${c.lineId}:${c.date}`} className="border-t border-default">
                        <td className="py-3 pe-4"><Link href={propertyPath(slug, `bookings/${c.bookingId}`)} className={link}>{c.guestName}</Link><span className="block text-caption text-muted">{c.confirmationNo}</span></td>
                        <td className="py-3 pe-4 text-ink">{c.unitName}</td>
                        <td className="whitespace-nowrap py-3 pe-4 tabular-nums text-ink">{formatDay(c.date, locale)}{c.date < date ? <Badge className="ms-2" tone="warning">{t('charges.earlier')}</Badge> : null}</td>
                        <td className="whitespace-nowrap py-3 text-end"><MoneyText fils={c.amount} className="text-ink" /></td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-strong text-body-strong text-ink">
                      <td className="py-3" colSpan={3}>{t('charges.total')}</td>
                      <td className="py-3 text-end"><MoneyText fils={a.charges.reduce((s, c) => s + c.amount, 0)} /></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </>
          )}
        </Card>
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('confirm.title', { day })}
        description={t('confirm.text', { charges: a.charges.length, noShows: noShows.length, next: formatDay(addDays(date, 1), locale) })}
        confirmLabel={t('confirm.yes')}
        loading={run.isPending}
        onConfirm={close}
      />
    </>
  );
}

function ClosedDays({ propertyId }: { propertyId: string }) {
  const t = useTranslations('nightAudit.history');
  const locale = useLocale();
  const format = useFormatter();
  const stamp = useStamp();
  const [page, setPage] = useState(1);
  const list = useNightAudits(propertyId, page);
  const rows = list.data?.data ?? [];
  if (rows.length === 0) return null;
  const n = (id: 'posted' | 'noShows' | 'unbalanced', key: 'postedNights' | 'noShows' | 'unbalanced'): DataTableColumn<NightAuditRecord> => ({ id, header: t(id), enableSorting: false, meta: { numeric: true }, cell: (c) => format.number(c.row.original.totals[key]) });
  const columns: DataTableColumn<NightAuditRecord>[] = [
    { id: 'day', header: t('day'), enableSorting: false, meta: { pinned: true }, cell: (c) => <span className="whitespace-nowrap text-body-strong tabular-nums text-ink">{formatDay(c.row.original.date, locale)}</span> },
    { id: 'closed', header: t('closed'), enableSorting: false, cell: ({ row: { original: r } }) => <span className="text-muted">{t('closedBy', { at: stamp(r.closedAt), by: r.closedBy })}</span> },
    { id: 'occupancy', header: t('occupancy'), enableSorting: false, meta: { numeric: true }, cell: ({ row: { original: r } }) => format.number(kpisOf({ ...r.totals, roomRevenue: 0 }).occupancyRate, { style: 'percent' }) },
    n('posted', 'postedNights'),
    n('noShows', 'noShows'),
    n('unbalanced', 'unbalanced'),
    ...(rows[0]!.totals.money
      ? ([
          { id: 'revenue', header: t('revenue'), enableSorting: false, meta: { numeric: true }, cell: ({ row: { original: r } }) => <MoneyText fils={r.totals.money ? revenueOf(r.totals.money) : 0} className="text-ink" /> },
          { id: 'received', header: t('received'), enableSorting: false, meta: { numeric: true }, cell: ({ row: { original: r } }) => <MoneyText fils={(r.totals.money?.received ?? 0) - (r.totals.money?.refunded ?? 0)} className="text-ink" /> },
        ] satisfies DataTableColumn<NightAuditRecord>[])
      : []),
  ];
  return (
    <section className="mt-8 space-y-3">
      <h2 className="text-h1 text-ink">{t('title')}</h2>
      <DataTable<NightAuditRecord> columns={columns} data={rows} getRowId={(r) => r.id} sorting={[]} onSortingChange={() => undefined} pagination={{ page, pageSize: 10, total: list.data?.meta.total ?? 0, onPageChange: setPage }} />
    </section>
  );
}
