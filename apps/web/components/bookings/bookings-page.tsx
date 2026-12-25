'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { Plus } from 'lucide-react';
import { BOOKING_SOURCES, BOOKING_STATUSES, BOOKING_VIEWS } from '@resort/shared';
import type { BookingListItem, BookingView } from '@resort/shared';
import type { SortingState } from '@tanstack/react-table';
import { DataTable } from '@/components/kit/data-table';
import type { DataTableColumn } from '@/components/kit/data-table';
import { DatePicker } from '@/components/kit/date-picker';
import { ErrorState } from '@/components/kit/error-state';
import { MoneyText } from '@/components/kit/money-text';
import { PageHeader } from '@/components/kit/page-header';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { useBookingViews, useBookingsList } from '@/lib/api/hooks/bookings';
import { useUnitTypes } from '@/lib/api/hooks/properties';
import { useSession } from '@/lib/auth/session';
import { formatDay } from '@/lib/dates';
import { propertyPath } from '@/lib/shell/paths';
import { BookingSourceLabel, BookingStatusBadge } from './badges';

const PAGE_SIZE = 20;
type ViewId = 'all' | BookingView;
const VIEW_KEY: Record<BookingView, string> = {
  arrivals_today: 'arrivalsToday',
  in_house: 'inHouse',
  departures_today: 'departuresToday',
  unpaid: 'unpaid',
  cancelled: 'cancelled',
};

export function BookingsPage() {
  const t = useTranslations('bookings');
  const format = useFormatter();
  const locale = useLocale();
  const router = useRouter();
  const { can } = useSession();
  const property = useCurrentProperty();
  const propertyId = property?.id ?? '';
  const slug = property?.slug ?? '';
  const unitTypes = useUnitTypes(propertyId || undefined);
  const counts = useBookingViews(propertyId);

  const [view, setView] = useState<ViewId>('all');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [sorting, setSorting] = useState<SortingState>([{ id: 'arrival', desc: true }]);
  const [status, setStatus] = useState('');
  const [source, setSource] = useState('');
  const [unitTypeId, setUnitTypeId] = useState('');
  const [arrivalFrom, setArrivalFrom] = useState('');
  const [arrivalTo, setArrivalTo] = useState('');

  const list = useBookingsList(propertyId, {
    page,
    pageSize: PAGE_SIZE,
    sort: `${sorting[0]?.id ?? 'arrival'}:${sorting[0]?.desc ? 'desc' : 'asc'}`,
    q,
    view: view === 'all' ? '' : view,
    filter: { status, source },
    unitTypeId,
    arrivalFrom,
    arrivalTo,
  });
  const rows = list.data?.data ?? [];
  const total = list.data?.meta.total ?? 0;
  const noFilters = !q && !status && !source && !unitTypeId && !arrivalFrom && !arrivalTo && view === 'all';

  const reset = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPage(1);
  };

  const views = useMemo(
    () => [
      { id: 'all', label: t('views.all') },
      ...BOOKING_VIEWS.map((v) => ({ id: v, label: t('views.withCount', { name: t(`views.${VIEW_KEY[v]}`), count: counts.data?.counts[v] ?? 0 }) })),
    ],
    [t, counts.data],
  );

  const columns = useMemo<DataTableColumn<BookingListItem>[]>(
    () => [
      {
        id: 'confirmationNo',
        header: t('columns.number'),
        meta: { pinned: true },
        cell: (c) => (
          <Link href={propertyPath(slug, `bookings/${c.row.original.id}`)} className="text-body-strong text-ink underline-offset-4 hover:underline" onClick={(e) => e.stopPropagation()}>
            {c.row.original.confirmationNo}
          </Link>
        ),
      },
      {
        id: 'guest',
        header: t('columns.guest'),
        enableSorting: false,
        cell: (c) => (
          <span className="block min-w-0">
            <span className="block truncate text-ink">{c.row.original.guestName}</span>
            <span dir="ltr" className="block truncate text-caption tabular-nums text-muted">{c.row.original.guestPhone}</span>
          </span>
        ),
      },
      {
        id: 'arrival',
        header: t('columns.stay'),
        cell: (c) => (
          <span className="block">
            <span className="block tabular-nums text-ink">{t('stayRange', { arrival: formatDay(c.row.original.arrival, locale), departure: formatDay(c.row.original.departure, locale) })}</span>
            <span className="block text-caption text-muted">{t('nights', { count: c.row.original.nights })}</span>
          </span>
        ),
      },
      {
        id: 'units',
        header: t('columns.units'),
        enableSorting: false,
        cell: (c) => (
          <span className="block min-w-0">
            <span className="block truncate text-ink">{c.row.original.unitNames.join(', ')}</span>
            {c.row.original.groupName ? <span className="block truncate text-caption text-muted">{c.row.original.groupName}</span> : null}
          </span>
        ),
      },
      { id: 'status', header: t('columns.status'), enableSorting: false, cell: (c) => <BookingStatusBadge status={c.row.original.status} /> },
      { id: 'source', header: t('columns.source'), enableSorting: false, cell: (c) => <BookingSourceLabel source={c.row.original.source} /> },
      { id: 'total', header: t('columns.total'), meta: { numeric: true }, cell: (c) => <MoneyText fils={c.row.original.total} className="text-ink" /> },
      {
        id: 'balance',
        header: t('columns.balance'),
        meta: { numeric: true },
        cell: (c) => {
          const b = c.row.original;
          if (b.status === 'cancelled' || b.status === 'no_show') return <span className="text-muted">—</span>;
          return b.balance > 0 ? <MoneyText fils={b.balance} className="text-warning" /> : <span className="text-success">{t('paid')}</span>;
        },
      },
    ],
    [t, locale, slug],
  );

  const filters = (
    <>
      <Select aria-label={t('filters.status')} className="w-auto" value={status} onChange={(e) => reset(setStatus)(e.target.value)}>
        <option value="">{t('filters.anyStatus')}</option>
        {BOOKING_STATUSES.map((s) => (
          <option key={s} value={s}>{t(`statuses.${s}`)}</option>
        ))}
      </Select>
      <Select aria-label={t('filters.source')} className="w-auto" value={source} onChange={(e) => reset(setSource)(e.target.value)}>
        <option value="">{t('filters.anySource')}</option>
        {BOOKING_SOURCES.map((s) => (
          <option key={s} value={s}>{t(`sources.${s}`)}</option>
        ))}
      </Select>
      <Select aria-label={t('filters.unitType')} className="w-auto" value={unitTypeId} onChange={(e) => reset(setUnitTypeId)(e.target.value)}>
        <option value="">{t('filters.anyUnitType')}</option>
        {(unitTypes.data ?? []).map((x) => (
          <option key={x.id} value={x.id}>{x.name}</option>
        ))}
      </Select>
      <DatePicker className="w-52" clearable value={arrivalFrom} onChange={reset(setArrivalFrom)} placeholder={t('filters.arrivalFrom')} aria-label={t('filters.arrivalFrom')} />
      <DatePicker className="w-52" clearable value={arrivalTo} onChange={reset(setArrivalTo)} placeholder={t('filters.arrivalTo')} aria-label={t('filters.arrivalTo')} />
    </>
  );

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('description', { count: format.number(total) })}
        actions={
          can('bookings.create') ? (
            <Button asChild>
              <Link href={propertyPath(slug, 'bookings/new')}>
                <Plus className="size-4" aria-hidden />
                {t('new')}
              </Link>
            </Button>
          ) : undefined
        }
      />
      {list.isError ? (
        <ErrorState description={t('loadError')} action={<Button variant="secondary" onClick={() => void list.refetch()}>{t('retry')}</Button>} />
      ) : (
        <DataTable<BookingListItem>
          columns={columns}
          data={rows}
          getRowId={(r) => r.id}
          loading={list.isPending}
          search={q}
          onSearchChange={reset(setQ)}
          searchPlaceholder={t('search')}
          sorting={sorting}
          onSortingChange={(s) => {
            setSorting(s);
            setPage(1);
          }}
          pagination={{ page, pageSize: PAGE_SIZE, total, onPageChange: setPage }}
          filters={filters}
          views={views}
          activeView={view}
          onViewChange={(id) => reset(setView)(id as ViewId)}
          onRowClick={(r) => router.push(propertyPath(slug, `bookings/${r.id}`))}
          emptyTitle={noFilters ? t('emptyNone') : t('emptyTitle')}
        />
      )}
    </>
  );
}
