'use client';

import { useMemo, useState } from 'react';
import type { RowSelectionState, SortingState } from '@tanstack/react-table';
import {
  ArrowDownLeft,
  ArrowUpRight,
  BarChart3,
  Banknote,
  BedDouble,
  Bell,
  CalendarDays,
  ChevronDown,
  CreditCard,
  Landmark,
  LayoutDashboard,
  LogOut,
  Plus,
  Search,
  Settings,
  Users,
  Wallet,
} from 'lucide-react';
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
  Tooltip,
  UnitStatusStrip,
  presetRange,
  ChartCard,
} from '@/components/kit';
import type { DataTableColumn, DateRange } from '@/components/kit';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { occupancyByType, revenueBars, sampleBookings, samplePayments, sourceMix, unitsNow } from './sample-data';
import type { SampleBooking, SamplePayment } from './sample-data';

const railItems = [
  { label: 'Dashboard', icon: LayoutDashboard, active: true },
  { label: 'Calendar', icon: CalendarDays },
  { label: 'Units', icon: BedDouble },
  { label: 'Guests', icon: Users },
  { label: 'Billing', icon: Wallet },
  { label: 'Reports', icon: BarChart3 },
  { label: 'Settings', icon: Settings },
];

/** Presentational mock of the floating icon rail (the real shell is built in step 3). */
function MockRail() {
  return (
    <nav aria-label="Primary" className="hidden w-rail shrink-0 flex-col items-center justify-between rounded-card bg-surface py-4 shadow-card lg:flex">
      <ul className="flex flex-col items-center gap-2">
        {railItems.map(({ label, icon: Icon, active }) => (
          <li key={label} className="relative">
            {active ? <span aria-hidden className="absolute -start-3 top-2 h-6 w-0.75 rounded-full bg-accent" /> : null}
            <Tooltip content={label} side="end">
              <button
                type="button"
                aria-label={label}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex size-10 items-center justify-center rounded-full transition-colors duration-fast ease-standard',
                  active ? 'bg-surface-2 text-ink' : 'text-muted hover:bg-surface-2 hover:text-ink',
                )}
              >
                <Icon className="size-5" aria-hidden />
              </button>
            </Tooltip>
          </li>
        ))}
      </ul>
      <Tooltip content="Log out" side="end">
        <button type="button" aria-label="Log out" className="flex size-10 items-center justify-center rounded-full text-muted hover:bg-surface-2 hover:text-ink">
          <LogOut className="size-5" aria-hidden />
        </button>
      </Tooltip>
    </nav>
  );
}

function MockTopBar() {
  return (
    <header className="flex h-topbar items-center gap-3 rounded-card bg-surface px-4 shadow-card sm:px-5">
      <span aria-hidden className="flex size-9 items-center justify-center rounded-full bg-accent font-display text-h2 text-accent-fg">R</span>
      <span className="hidden font-display text-h2 text-ink sm:inline">Resort OS</span>
      <button type="button" className="ms-2 flex items-center gap-2 rounded-full bg-surface-2 py-1.5 pe-3 ps-1.5 text-body-strong text-ink hover:bg-surface-3">
        <Avatar name="Saadiyat Beach" size="sm" />
        <span className="hidden sm:inline">Saadiyat Beach Villas</span>
        <ChevronDown className="size-4 text-muted" aria-hidden />
      </button>
      <div className="ms-auto flex items-center gap-2 sm:gap-3">
        <Button variant="secondary" size="icon" aria-label="Search"><Search className="size-4" aria-hidden /></Button>
        <span className="relative">
          <Button variant="secondary" size="icon" aria-label="Notifications, 2 unread"><Bell className="size-4" aria-hidden /></Button>
          <span aria-hidden className="absolute end-1 top-1 size-2.5 rounded-full bg-coral" />
        </span>
        <Button className="hidden sm:inline-flex"><Plus className="size-4" aria-hidden />New booking</Button>
        <Avatar name="Mariam Hassan" />
      </div>
    </header>
  );
}

const paymentIcon = { card: CreditCard, cash: Banknote, transfer: Landmark } as const;

const arrivalColumns: DataTableColumn<SampleBooking>[] = [
  {
    id: 'guest', accessorKey: 'guest', header: 'Guest', meta: { pinned: true },
    cell: (c) => (
      <span className="flex items-center gap-3">
        <Avatar name={c.row.original.guest} size="sm" />
        <span className="text-body-strong">{c.row.original.guest}</span>
      </span>
    ),
  },
  { id: 'unit', accessorKey: 'unit', header: 'Unit' },
  { id: 'arrival', accessorKey: 'arrival', header: 'Arrival' },
  { id: 'nights', accessorKey: 'nights', header: 'Nights', meta: { numeric: true } },
  { id: 'source', accessorKey: 'source', header: 'Source', enableSorting: false, cell: (c) => <SourceBadge source={c.row.original.source} /> },
  { id: 'status', accessorKey: 'status', header: 'Status', enableSorting: false, cell: (c) => <StatusBadge status={c.row.original.status} /> },
  { id: 'total', accessorKey: 'total', header: 'Total', meta: { numeric: true }, cell: (c) => <MoneyText fils={c.row.original.total} /> },
];

const PAGE_SIZE = 4;

export function SampleDashboard() {
  const [range, setRange] = useState<DateRange>(presetRange('this-month'));
  const [revPeriod, setRevPeriod] = useState('Last 6 months');
  const [srcPeriod, setSrcPeriod] = useState('This month');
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
        const cmp = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv));
        return s.desc ? -cmp : cmp;
      });
    }
    return list;
  }, [search, sorting]);

  return (
    <div className="flex flex-col gap-4 rounded-shell bg-bg lg:p-0">
      <MockTopBar />
      <div className="flex gap-4">
        <MockRail />
        <div className="min-w-0 flex-1">
          <PageHeader
            title="Dashboard"
            description="Saadiyat Beach Villas · today at a glance"
            actions={
              <>
                <Button variant="secondary"><Plus className="size-4" aria-hidden />Add</Button>
                <DateRangePicker value={range} onChange={setRange} />
              </>
            }
          />

          <div className="grid grid-cols-1 gap-gutter lg:grid-cols-12">
            <StatCard
              className="lg:col-span-4"
              label="Revenue this month"
              value="AED 702,000"
              delta={12.4}
              progress={{ value: 78, label: '78% of monthly target' }}
              subStats={[{ label: 'ADR', value: 'AED 1,140' }, { label: 'RevPAR', value: 'AED 935' }]}
            />
            <StatCard
              className="lg:col-span-4"
              label="Occupancy today"
              value="82%"
              delta={4.2}
              progress={{ value: 82, label: '23 of 28 units occupied' }}
              subStats={[{ label: 'Arrivals', value: '14' }, { label: 'Departures', value: '9' }]}
            />
            <StatCard
              className="lg:col-span-4"
              label="Outstanding balances"
              value="AED 38,400"
              delta={-6.3}
              deltaLabel="vs last month"
              goodWhen="down"
              subStats={[{ label: 'Unpaid at departure', value: '5' }, { label: 'Overdue', value: '2' }]}
            />

            <ChartCard
              className="lg:col-span-8"
              title="Revenue"
              periods={['Last 6 months', 'Last 12 months']}
              period={revPeriod}
              onPeriodChange={setRevPeriod}
              chartClassName="h-72"
            >
              <HatchedBarChart data={revenueBars} formatValue={(v) => `AED ${v}K`} />
            </ChartCard>
            <ChartCard
              className="lg:col-span-4"
              title="Booking sources"
              periods={['This month', 'Last month']}
              period={srcPeriod}
              onPeriodChange={setSrcPeriod}
              chartClassName="h-72"
            >
              <DonutChart
                data={sourceMix}
                center={
                  <>
                    <span className="font-display text-kpi-sm tabular-nums text-ink">214</span>
                    <span className="text-caption text-muted">bookings</span>
                  </>
                }
              />
            </ChartCard>

            <Card className="lg:col-span-6">
              <div className="mb-2 flex items-center justify-between">
                <CardTitle>Recent payments</CardTitle>
                <Button variant="ghost" size="sm">View all</Button>
              </div>
              <ul className="divide-y divide-default">
                {samplePayments.map((p: SamplePayment) => {
                  const Icon = p.amount > 0 ? paymentIcon[p.kind] : p.kind === 'transfer' ? ArrowUpRight : ArrowDownLeft;
                  return (
                    <ListRow key={p.id} leading={<Icon className="size-4" aria-hidden />} title={p.title} subtitle={p.subtitle} amountFils={p.amount} />
                  );
                })}
              </ul>
            </Card>
            <Card className="flex flex-col lg:col-span-6">
              <div className="mb-4 flex items-center justify-between">
                <CardTitle>Occupancy by unit type</CardTitle>
                <Button variant="ghost" size="sm">Details</Button>
              </div>
              <ul className="grid gap-4 sm:grid-cols-2">
                {occupancyByType.map((o) => (
                  <li key={o.id} className="flex items-center gap-4 rounded-panel bg-surface-2 p-4">
                    <ProgressRing value={o.value} tone={o.tone} label={o.name} />
                    <div className="min-w-0">
                      <p className="truncate text-body-strong text-ink">{o.name}</p>
                      <p className="text-small text-muted">{o.detail}</p>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="mt-auto pt-6">
                <h3 className="mb-3 text-h2 text-ink">Units now</h3>
                <UnitStatusStrip items={[...unitsNow]} />
              </div>
            </Card>

            <div className="lg:col-span-12">
              <h2 className="mb-3 text-h1 text-ink">Arrivals</h2>
              <DataTable
                columns={arrivalColumns}
                data={rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)}
                getRowId={(r) => r.id}
                search={search}
                onSearchChange={(v) => { setSearch(v); setPage(1); }}
                searchPlaceholder="Search guest"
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
      </div>
    </div>
  );
}
