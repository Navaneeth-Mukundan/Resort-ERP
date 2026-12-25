'use client';

import { useMemo, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import type { RowSelectionState, SortingState } from '@tanstack/react-table';
import { ArrowDownLeft, ArrowUpRight, Banknote, CreditCard, Landmark, Plus } from 'lucide-react';
import {
  Avatar,
  DataTable,
  DateRangePicker,
  DonutChart,
  HatchedBarChart,
  ListRow,
  MoneyText,
  PageHeader,
  ProgressRing,
  SourceBadge,
  StatCard,
  StatusBadge,
  UnitStatusStrip,
  presetRange,
  ChartCard,
} from '@/components/kit';
import type { DataTableColumn, DateRange } from '@/components/kit';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import {
  occupancyByType,
  revenueBars,
  sampleBookings,
  samplePayments,
  sourceMix,
  unitsNow,
} from './sample-data';
import type { SampleBooking, SamplePayment } from './sample-data';

const paymentIcon = { card: CreditCard, cash: Banknote, transfer: Landmark } as const;

function useArrivalColumns(): DataTableColumn<SampleBooking>[] {
  const t = useTranslations('sample.arrivals');
  const format = useFormatter();
  return [
  {
    id: 'guest',
    accessorKey: 'guest',
    header: t('guest'),
    meta: { pinned: true },
    cell: (c) => (
      <span className="flex items-center gap-3">
        <Avatar name={c.row.original.guest} size="sm" />
        <span className="text-body-strong">{c.row.original.guest}</span>
      </span>
    ),
  },
  { id: 'unit', accessorKey: 'unit', header: t('unit') },
  {
    id: 'arrival',
    accessorKey: 'arrival',
    header: t('arrival'),
    cell: (c) => format.dateTime(new Date(c.row.original.arrival), { day: 'numeric', month: 'short', timeZone: 'UTC' }),
  },
  { id: 'nights', accessorKey: 'nights', header: t('nights'), meta: { numeric: true } },
  {
    id: 'source',
    accessorKey: 'source',
    header: t('source'),
    enableSorting: false,
    cell: (c) => <SourceBadge source={c.row.original.source} />,
  },
  {
    id: 'status',
    accessorKey: 'status',
    header: t('status'),
    enableSorting: false,
    cell: (c) => <StatusBadge status={c.row.original.status} />,
  },
  {
    id: 'total',
    accessorKey: 'total',
    header: t('total'),
    meta: { numeric: true },
    cell: (c) => <MoneyText fils={c.row.original.total} />,
  },
  ];
}

const PAGE_SIZE = 4;

export function SampleDashboard() {
  const [range, setRange] = useState<DateRange>(presetRange('this-month'));
  const t = useTranslations('sample');
  const tSource = useTranslations('kit.source');
  const tStatus = useTranslations('kit.unitStatus');
  const tType = useTranslations('sample.byType');
  const format = useFormatter();
  const columns = useArrivalColumns();
  const aed = (v: number) => format.number(v, { style: 'currency', currency: 'AED', maximumFractionDigits: 0 });
  const [revPeriod, setRevPeriod] = useState('six');
  const [srcPeriod, setSrcPeriod] = useState('this');
  const revenueData = revenueBars.map((b) => ({
    label: format.dateTime(new Date(Date.UTC(2026, b.month, 1)), { month: 'short', timeZone: 'UTC' }),
    value: b.value,
  }));
  const sourceData = sourceMix.map((m) => ({ name: tSource(m.source), value: m.value, color: m.color }));
  const [search, setSearch] = useState('');
  const [sorting, setSorting] = useState<SortingState>([]);
  const [page, setPage] = useState(1);
  const [selection, setSelection] = useState<RowSelectionState>({});

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = sampleBookings.filter((b) => !q || b.guest.toLowerCase().includes(q));
    const s = sorting[0];
    if (s) {
      const key = s.id as keyof SampleBooking;
      list = [...list].sort((a, b) => {
        const av = a[key];
        const bv = b[key];
        const cmp =
          typeof av === 'number' && typeof bv === 'number'
            ? av - bv
            : String(av).localeCompare(String(bv));
        return s.desc ? -cmp : cmp;
      });
    }
    return list;
  }, [search, sorting]);

  return (
    <div>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          <>
            <Button variant="secondary">
              <Plus className="size-4" aria-hidden />
              {t('add')}
            </Button>
            <DateRangePicker value={range} onChange={setRange} />
          </>
        }
      />

      <div className="grid grid-cols-1 gap-gutter lg:grid-cols-12">
        <StatCard
          className="lg:col-span-4"
          label={t('revenue.label')}
          value={aed(702000)}
          delta={12.4}
          progress={{ value: 78, label: t('revenue.target', { pct: 78 }) }}
          subStats={[
            { label: t('revenue.adr'), value: aed(1140) },
            { label: t('revenue.revpar'), value: aed(935) },
          ]}
        />
        <StatCard
          className="lg:col-span-4"
          label={t('occupancy.label')}
          value={format.number(0.82, { style: 'percent' })}
          delta={4.2}
          progress={{ value: 82, label: t('occupancy.units', { used: 23, total: 28 }) }}
          subStats={[
            { label: t('occupancy.arrivals'), value: format.number(14) },
            { label: t('occupancy.departures'), value: format.number(9) },
          ]}
        />
        <StatCard
          className="lg:col-span-4"
          label={t('outstanding.label')}
          value={aed(38400)}
          delta={-6.3}
          deltaLabel={t('outstanding.vsLastMonth')}
          goodWhen="down"
          subStats={[
            { label: t('outstanding.unpaid'), value: format.number(5) },
            { label: t('outstanding.overdue'), value: format.number(2) },
          ]}
        />

        <ChartCard
          className="lg:col-span-8"
          title={t('revenue.title')}
          periods={[
            { value: 'six', label: t('revenue.periodSix') },
            { value: 'twelve', label: t('revenue.periodTwelve') },
          ]}
          period={revPeriod}
          onPeriodChange={setRevPeriod}
          chartClassName="h-72"
        >
          <HatchedBarChart data={revenueData} formatValue={(v) => t('revenue.pill', { value: format.number(v) })} />
        </ChartCard>
        <ChartCard
          className="lg:col-span-4"
          title={t('sources.title')}
          periods={[
            { value: 'this', label: t('sources.thisMonth') },
            { value: 'last', label: t('sources.lastMonth') },
          ]}
          period={srcPeriod}
          onPeriodChange={setSrcPeriod}
          chartClassName="h-72"
        >
          <DonutChart
            data={sourceData}
            center={
              <>
                <span className="font-display text-kpi-sm tabular-nums text-ink">{format.number(214)}</span>
                <span className="text-caption text-muted">{t('sources.bookings')}</span>
              </>
            }
          />
        </ChartCard>

        <Card className="lg:col-span-6">
          <div className="mb-2 flex items-center justify-between">
            <CardTitle>{t('payments.title')}</CardTitle>
            <Button variant="ghost" size="sm">
              {t('payments.viewAll')}
            </Button>
          </div>
          <ul className="divide-y divide-default">
            {samplePayments.map((p: SamplePayment) => {
              const Icon =
                p.amount > 0
                  ? paymentIcon[p.kind]
                  : p.kind === 'transfer'
                    ? ArrowUpRight
                    : ArrowDownLeft;
              return (
                <ListRow
                  key={p.id}
                  leading={<Icon className="size-4" aria-hidden />}
                  title={p.title.refund ? t('payments.titles.refund', { name: p.title.name }) : p.title.name}
                  subtitle={t(`payments.subtitles.${p.subtitle.key}`, { unit: p.subtitle.unit ?? '', time: p.subtitle.time ?? '' })}
                  amountFils={p.amount}
                />
              );
            })}
          </ul>
        </Card>
        <Card className="flex flex-col lg:col-span-6">
          <div className="mb-4 flex items-center justify-between">
            <CardTitle>{t('byType.title')}</CardTitle>
            <Button variant="ghost" size="sm">
              {t('byType.details')}
            </Button>
          </div>
          <ul className="grid gap-4 sm:grid-cols-2">
            {occupancyByType.map((o) => (
              <li key={o.id} className="flex items-center gap-4 rounded-panel bg-surface-2 p-4">
                <ProgressRing value={o.value} tone={o.tone} label={tType(`types.${o.id}`)} />
                <div className="min-w-0">
                  <p className="truncate text-body-strong text-ink">{tType(`types.${o.id}`)}</p>
                  <p className="text-small text-muted">{tType('units', { used: o.used, total: o.total })}</p>
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-auto pt-6">
            <h3 className="mb-3 text-h2 text-ink">{t('unitsNow')}</h3>
            <UnitStatusStrip items={unitsNow.map((u) => ({ status: u.status, count: u.count, label: tStatus(u.status) }))} />
          </div>
        </Card>

        <div className="lg:col-span-12">
          <h2 className="mb-3 text-h1 text-ink">{t('arrivals.title')}</h2>
          <DataTable
            columns={columns}
            data={rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)}
            getRowId={(r) => r.id}
            search={search}
            onSearchChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            searchPlaceholder={t('arrivals.search')}
            sorting={sorting}
            onSortingChange={setSorting}
            pagination={{ page, pageSize: PAGE_SIZE, total: rows.length, onPageChange: setPage }}
            selection={selection}
            onSelectionChange={setSelection}
            onExport={() => undefined}
          />
        </div>
      </div>
    </div>
  );
}
