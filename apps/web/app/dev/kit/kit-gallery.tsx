'use client';

import { useMemo, useState } from 'react';
import type { SortingState, RowSelectionState } from '@tanstack/react-table';
import { Archive, Bed, Bell, Moon, Plus, Sun, Trash2 } from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip as ChartTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { PRODUCT_NAME } from '@resort/shared';
import {
  Avatar,
  BOOKING_SOURCES,
  BOOKING_STATUSES,
  ChartCard,
  ConfirmDialog,
  DataTable,
  DateRangePicker,
  Drawer,
  EmptyState,
  ErrorState,
  FileDropzone,
  IdScanUpload,
  InfoHint,
  KeyValueList,
  MoneyText,
  PageHeader,
  SegmentedControl,
  SourceBadge,
  StatCard,
  Stepper,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Timeline,
  Tooltip,
  presetRange,
  toast,
} from '@/components/kit';
import type { DataTableColumn, DateRange } from '@/components/kit';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardEyebrow, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { chartColors, chartTokens, chartTooltipStyle } from '@/lib/theme/tokens';
import type { Density, Theme } from '@/lib/theme/tokens';
import { useTheme } from '@/lib/theme/theme-provider';
import { revenueSeries, sampleBookings, sourceMix } from './sample-data';
import type { SampleBooking } from './sample-data';

const PAGE_SIZE = 5;

const columns: DataTableColumn<SampleBooking>[] = [
  { id: 'guest', accessorKey: 'guest', header: 'Guest', meta: { pinned: true }, cell: (c) => (
      <span className="flex items-center gap-3">
        <Avatar name={c.row.original.guest} size="sm" />
        <span className="text-body-strong">{c.row.original.guest}</span>
      </span>
    ) },
  { id: 'ref', accessorKey: 'ref', header: 'Confirmation' },
  { id: 'unit', accessorKey: 'unit', header: 'Unit' },
  { id: 'arrival', accessorKey: 'arrival', header: 'Arrival' },
  { id: 'nights', accessorKey: 'nights', header: 'Nights', meta: { numeric: true } },
  { id: 'source', accessorKey: 'source', header: 'Source', enableSorting: false, cell: (c) => <SourceBadge source={c.row.original.source} /> },
  { id: 'status', accessorKey: 'status', header: 'Status', enableSorting: false, cell: (c) => <StatusBadge status={c.row.original.status} /> },
  { id: 'total', accessorKey: 'total', header: 'Total', meta: { numeric: true }, cell: (c) => <MoneyText fils={c.row.original.total} /> },
];

const views = [
  { id: 'all', label: 'All' },
  { id: 'arrivals', label: 'Arrivals today' },
  { id: 'inhouse', label: 'In-house' },
  { id: 'unpaid', label: 'Unpaid' },
];

function Section({ id, eyebrow, title, children }: { id: string; eyebrow: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="mb-12 scroll-mt-6">
      <CardEyebrow className="mb-1 text-accent">{eyebrow}</CardEyebrow>
      <h2 className="mb-5 font-display text-h1 text-ink">{title}</h2>
      {children}
    </section>
  );
}

const swatches = [
  ['bg-bg', 'bg'], ['bg-surface', 'surface'], ['bg-surface-2', 'surface-2'], ['bg-surface-3', 'surface-3'],
  ['bg-primary', 'primary'], ['bg-primary-soft', 'primary-soft'], ['bg-accent', 'accent'], ['bg-accent-soft', 'accent-soft'],
  ['bg-success', 'success'], ['bg-success-soft', 'success-soft'], ['bg-warning', 'warning'], ['bg-warning-soft', 'warning-soft'],
  ['bg-danger', 'danger'], ['bg-danger-soft', 'danger-soft'], ['bg-info', 'info'], ['bg-info-soft', 'info-soft'],
  ['bg-sidebar', 'sidebar'], ['bg-chart-1', 'chart-1'], ['bg-chart-2', 'chart-2'], ['bg-chart-3', 'chart-3'],
  ['bg-chart-4', 'chart-4'], ['bg-chart-5', 'chart-5'], ['bg-chart-6', 'chart-6'], ['bg-hatched', 'blocked'],
] as const;

const typeScale = [
  ['font-display text-display-xl', 'display-xl · Fraunces 40/48'],
  ['font-display text-display', 'display · Fraunces 32/40'],
  ['font-display text-display-num tabular-nums', 'display-num · AED 12,450.00'],
  ['text-h1', 'h1 · Inter 22/30'],
  ['text-h2', 'h2 · Inter 18/26'],
  ['text-h3', 'h3 · Inter 15/22'],
  ['text-body text-ink', 'body · Inter 14/22'],
  ['text-body-strong', 'body-strong · Inter 14/22 medium'],
  ['text-small text-muted', 'small · Inter 13/20'],
  ['text-caption text-muted', 'caption · Inter 12/16'],
  ['text-overline uppercase text-faint', 'overline · Inter 11/16'],
] as const;

export function KitGallery() {
  const { theme, setTheme, density, setDensity } = useTheme();

  // Table state, handled like a server-driven list would
  const [search, setSearch] = useState('');
  const [sorting, setSorting] = useState<SortingState>([]);
  const [page, setPage] = useState(1);
  const [view, setView] = useState('all');
  const [selection, setSelection] = useState<RowSelectionState>({});
  const [visibility, setVisibility] = useState<Record<string, boolean>>({});
  const [range, setRange] = useState<DateRange>(presetRange('this-month'));
  const [tableMode, setTableMode] = useState<'data' | 'loading' | 'empty'>('data');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let rows = sampleBookings.filter(
      (b) => !q || b.guest.toLowerCase().includes(q) || b.ref.toLowerCase().includes(q),
    );
    if (view === 'inhouse') rows = rows.filter((b) => b.status === 'checked-in');
    if (view === 'arrivals') rows = rows.filter((b) => b.arrival === '2026-12-26');
    if (view === 'unpaid') rows = rows.filter((b) => b.status === 'tentative');
    const s = sorting[0];
    if (s) {
      const key = s.id as keyof SampleBooking;
      rows = [...rows].sort((a, b) => {
        const av = a[key];
        const bv = b[key];
        const cmp = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv));
        return s.desc ? -cmp : cmp;
      });
    }
    return rows;
  }, [search, sorting, view]);
  const pageRows = tableMode === 'empty' ? [] : filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  // Overlays
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [dangerOpen, setDangerOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [step, setStep] = useState(2);
  const [segment, setSegment] = useState('month');
  const [idScan, setIdScan] = useState({});
  const [checked, setChecked] = useState(true);
  const [on, setOn] = useState(true);

  return (
    <main className="mx-auto max-w-content p-page">
      <PageHeader
        eyebrow="Step 2 · Design system"
        title="Desert Luxe kit"
        description={`Every token and component of ${PRODUCT_NAME}, in both themes and both densities.`}
        actions={
          <>
            <SegmentedControl<Theme>
              aria-label="Theme"
              value={theme}
              onValueChange={setTheme}
              options={[
                { value: 'light', label: 'Sand' },
                { value: 'dark', label: 'Night' },
              ]}
            />
            <SegmentedControl<Density>
              aria-label="Density"
              value={density}
              onValueChange={setDensity}
              options={[
                { value: 'comfortable', label: 'Comfortable' },
                { value: 'compact', label: 'Compact' },
              ]}
            />
          </>
        }
      />

      <Section id="color" eyebrow="Tokens" title="Color">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-6">
          {swatches.map(([cls, name]) => (
            <div key={name} className="space-y-1.5">
              <div className={`h-14 rounded-md border border-default ${cls}`} />
              <p className="text-caption text-muted">{name}</p>
            </div>
          ))}
        </div>
        <div className="mt-6 grid gap-gutter md:grid-cols-3">
          {(['shadow-card', 'shadow-raised', 'shadow-overlay'] as const).map((s) => (
            <div key={s} className={`rounded-lg bg-surface p-card text-small text-muted ${s}`}>
              {s}
            </div>
          ))}
        </div>
      </Section>

      <Section id="type" eyebrow="Tokens" title="Typography">
        <Card className="space-y-3">
          {typeScale.map(([cls, label]) => (
            <p key={label} className={cls}>
              {label}
            </p>
          ))}
        </Card>
      </Section>

      <Section id="buttons" eyebrow="Primitives" title="Buttons, fields and badges">
        <div className="grid gap-gutter lg:grid-cols-2">
          <Card className="space-y-5">
            <div className="flex flex-wrap items-center gap-3">
              <Button><Plus className="size-4" aria-hidden />New booking</Button>
              <Button variant="secondary">Secondary</Button>
              <Button variant="ghost">Ghost</Button>
              <Button variant="danger">Cancel booking</Button>
              <Button variant="link">Link</Button>
              <Button loading>Saving</Button>
              <Button disabled>Disabled</Button>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button size="sm">Small</Button>
              <Button size="md">Medium</Button>
              <Button size="lg">Large</Button>
              <Tooltip content="Notifications">
                <Button variant="secondary" size="icon" aria-label="Notifications"><Bell className="size-4" aria-hidden /></Button>
              </Tooltip>
            </div>
            <div className="flex flex-wrap gap-2">
              <Badge>Neutral</Badge>
              <Badge tone="primary">Primary</Badge>
              <Badge tone="accent">Premium</Badge>
              <Badge tone="success">Paid</Badge>
              <Badge tone="warning">Due today</Badge>
              <Badge tone="danger">Overdue</Badge>
              <Badge tone="info">Info</Badge>
            </div>
          </Card>
          <Card className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="g-name">Guest name</Label>
              <Input id="g-name" placeholder="As on passport" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="g-unit">Unit type</Label>
              <Select id="g-unit" defaultValue="villa">
                <option value="room">Deluxe Room</option>
                <option value="villa">Pool Villa 2BR</option>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="g-bad">With error</Label>
              <Input id="g-bad" aria-invalid defaultValue="not-an-email" />
              <p className="text-caption text-danger">Enter a valid email address</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="g-notes" >Notes <InfoHint>Visible to staff only.</InfoHint></Label>
              <Textarea id="g-notes" placeholder="Special requests" />
            </div>
            <div className="flex items-center gap-6">
              <label className="flex items-center gap-2 text-small"><Checkbox checked={checked} onCheckedChange={(v) => setChecked(v === true)} />VIP guest</label>
              <label className="flex items-center gap-2 text-small"><Switch checked={on} onCheckedChange={setOn} />Send confirmation</label>
            </div>
          </Card>
        </div>
      </Section>

      <Section id="status" eyebrow="Kit" title="Status, sources and money">
        <Card className="space-y-5">
          <div className="flex flex-wrap gap-3">
            {BOOKING_STATUSES.map((s) => <StatusBadge key={s} status={s} />)}
          </div>
          <div className="flex flex-wrap gap-5">
            {BOOKING_SOURCES.map((s) => <SourceBadge key={s} source={s} />)}
          </div>
          <div className="flex flex-wrap items-center gap-8 text-h3">
            <MoneyText fils={1245000} />
            <MoneyText fils={-42050} />
            <MoneyText fils={5} />
            <div className="flex items-center gap-3"><Avatar name="Layla Al Mansoori" size="sm" /><Avatar name="James Whitfield" /><Avatar name="Priya Nair" size="lg" /></div>
          </div>
        </Card>
      </Section>

      <Section id="stats" eyebrow="Kit" title="Stat cards and charts">
        <div className="grid gap-gutter sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Occupancy today" value="82%" delta={4.2} sparkline={[60, 64, 61, 70, 74, 79, 82]} highlight />
          <StatCard label="Revenue (MTD)" value="AED 702,000" delta={12.4} sparkline={[3, 5, 4, 7, 9, 8, 11]} />
          <StatCard label="ADR" value="AED 1,140" delta={-2.1} sparkline={[12, 11, 12, 10, 11, 10, 9]} />
          <StatCard label="Outstanding" value="AED 38,400" delta={0} />
        </div>
        <div className="mt-gutter grid gap-gutter lg:grid-cols-3">
          <ChartCard title="Revenue vs expenses" eyebrow="Last 6 months · AED thousands" className="lg:col-span-2">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={revenueSeries} barGap={4}>
                <CartesianGrid stroke={chartTokens.grid} vertical={false} />
                <XAxis dataKey="month" stroke={chartTokens.axis} tickLine={false} axisLine={false} />
                <YAxis stroke={chartTokens.axis} tickLine={false} axisLine={false} width={36} />
                <ChartTooltip cursor={{ fill: 'var(--surface-2)' }} contentStyle={chartTooltipStyle} />
                <Bar dataKey="revenue" fill={chartColors[0]} radius={[6, 6, 0, 0]} />
                <Bar dataKey="expenses" fill={chartColors[1]} radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>
          <ChartCard title="Booking sources" eyebrow="This month">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={sourceMix} dataKey="value" nameKey="name" innerRadius={52} outerRadius={84} stroke={chartTokens.surface} strokeWidth={2}>
                  {sourceMix.map((s, i) => <Cell key={s.name} fill={chartColors[i % chartColors.length]} />)}
                </Pie>
                <ChartTooltip contentStyle={chartTooltipStyle} />
              </PieChart>
            </ResponsiveContainer>
          </ChartCard>
          <ChartCard title="Occupancy trend" eyebrow="Last 30 days" className="lg:col-span-3">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={revenueSeries}>
                <CartesianGrid stroke={chartTokens.grid} vertical={false} />
                <XAxis dataKey="month" stroke={chartTokens.axis} tickLine={false} axisLine={false} />
                <YAxis stroke={chartTokens.axis} tickLine={false} axisLine={false} width={36} />
                <Area type="monotone" dataKey="revenue" stroke={chartColors[0]} fill={chartColors[0]} fillOpacity={0.15} strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>
      </Section>

      <Section id="table" eyebrow="Kit" title="DataTable">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <span className="text-small text-muted">State:</span>
          <SegmentedControl
            aria-label="Table state"
            value={tableMode}
            onValueChange={(v) => { setTableMode(v); setPage(1); }}
            options={[{ value: 'data', label: 'Data' }, { value: 'loading', label: 'Loading' }, { value: 'empty', label: 'Empty' }]}
          />
        </div>
        <DataTable
          columns={columns}
          data={pageRows}
          getRowId={(r) => r.id}
          loading={tableMode === 'loading'}
          search={search}
          onSearchChange={(v) => { setSearch(v); setPage(1); }}
          searchPlaceholder="Search guest or confirmation no."
          sorting={sorting}
          onSortingChange={setSorting}
          pagination={{ page, pageSize: PAGE_SIZE, total: tableMode === 'empty' ? 0 : filtered.length, onPageChange: setPage }}
          views={views}
          activeView={view}
          onViewChange={(v) => { setView(v); setPage(1); }}
          filters={<DateRangePicker value={range} onChange={setRange} />}
          selection={selection}
          onSelectionChange={setSelection}
          columnVisibility={visibility}
          onColumnVisibilityChange={setVisibility}
          onExport={() => toast({ title: 'Export started', description: 'Your Excel file is being prepared.', tone: 'success' })}
          bulkActions={(ids) => (
            <Button size="sm" variant="secondary" onClick={() => toast({ title: `${ids.length} archived`, tone: 'info', action: { label: 'Undo', onClick: () => toast({ title: 'Restored' }) } })}>
              <Archive className="size-4" aria-hidden />Archive
            </Button>
          )}
          onRowClick={() => setDrawerOpen(true)}
          emptyTitle="No bookings match these filters"
          emptyAction={<Button><Plus className="size-4" aria-hidden />New booking</Button>}
        />
      </Section>

      <Section id="feedback" eyebrow="Kit" title="Overlays, feedback and states">
        <div className="grid gap-gutter lg:grid-cols-2">
          <Card className="space-y-4">
            <CardTitle>Dialogs, drawer, toasts</CardTitle>
            <div className="flex flex-wrap gap-3">
              <Button variant="secondary" onClick={() => setConfirmOpen(true)}>Confirm dialog</Button>
              <Button variant="danger" onClick={() => setDangerOpen(true)}><Trash2 className="size-4" aria-hidden />Danger dialog</Button>
              <Button variant="secondary" onClick={() => setDrawerOpen(true)}>Open drawer</Button>
              <Button variant="secondary" onClick={() => toast({ title: 'Booking saved', description: 'ABC-2026-00042 was updated.', tone: 'success', action: { label: 'Undo', onClick: () => undefined } })}>Success toast</Button>
              <Button variant="secondary" onClick={() => toast({ title: 'Payment failed', tone: 'danger' })}>Error toast</Button>
            </div>
            <SegmentedControl aria-label="Period" value={segment} onValueChange={setSegment} options={[{ value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }, { value: 'year', label: 'Year' }]} />
            <Tabs defaultValue="summary">
              <TabsList>
                <TabsTrigger value="summary">Summary</TabsTrigger>
                <TabsTrigger value="guests">Guests</TabsTrigger>
                <TabsTrigger value="folio">Folio</TabsTrigger>
              </TabsList>
              <TabsContent value="summary" className="text-small text-muted">Booking summary content.</TabsContent>
              <TabsContent value="guests" className="text-small text-muted">Guest list content.</TabsContent>
              <TabsContent value="folio" className="text-small text-muted">Folio content.</TabsContent>
            </Tabs>
          </Card>
          <Card className="space-y-4">
            <CardTitle>Loading skeletons</CardTitle>
            <div className="flex items-center gap-4"><Skeleton className="size-12 rounded-full" /><div className="flex-1 space-y-2"><Skeleton className="h-4 w-1/2" /><Skeleton className="h-4 w-1/3" /></div></div>
            <Skeleton className="h-24 w-full" />
          </Card>
          <Card><EmptyState icon={Bed} title="No units yet. Add your first room or villa." action={<Button><Plus className="size-4" aria-hidden />Add unit</Button>} /></Card>
          <Card><ErrorState description="We couldn't load bookings. Check your connection and try again." action={<Button variant="secondary">Try again</Button>} /></Card>
          <Card className="lg:col-span-2"><ErrorState variant="forbidden" description="Ask your property owner to grant the bookings.view permission." /></Card>
        </div>
      </Section>

      <Section id="forms" eyebrow="Kit" title="Wizard, uploads, timeline, key-value">
        <div className="grid gap-gutter lg:grid-cols-2">
          <Card className="space-y-5 lg:col-span-2">
            <Stepper steps={['Details', 'Photos', 'Check-in times', 'Taxes', 'Unit types', 'Units', 'Invite staff']} current={step} />
            <div className="flex gap-3">
              <Button size="sm" variant="secondary" onClick={() => setStep((s) => Math.max(0, s - 1))}>Back</Button>
              <Button size="sm" onClick={() => setStep((s) => Math.min(6, s + 1))}>Next</Button>
            </div>
          </Card>
          <Card className="space-y-4">
            <CardTitle>Guest ID</CardTitle>
            <IdScanUpload value={idScan} onChange={setIdScan} />
            <FileDropzone onFiles={(f) => toast({ title: `${f.length} file(s) received`, tone: 'success' })} multiple hint="PDF, JPG or PNG up to 10 MB" />
          </Card>
          <div className="space-y-gutter">
            <Card className="space-y-4">
              <CardTitle>Booking summary</CardTitle>
              <KeyValueList items={[
                { label: 'Confirmation', value: 'ABC-2026-00042' },
                { label: 'Guest', value: 'Layla Al Mansoori' },
                { label: 'Stay', value: '26 Dec → 30 Dec · 4 nights' },
                { label: 'Total', value: <MoneyText fils={1840000} /> },
                { label: 'Status', value: <StatusBadge status="confirmed" /> },
              ]} />
            </Card>
            <Card className="space-y-4">
              <CardTitle>Activity</CardTitle>
              <Timeline entries={[
                { id: 'a', title: 'Booking confirmed', actor: 'Mariam (Front Office)', at: '25 Dec 2026, 14:02' },
                { id: 'b', title: 'Deposit received', detail: <MoneyText fils={500000} />, actor: 'Mariam (Front Office)', at: '25 Dec 2026, 14:10' },
                { id: 'c', title: 'Guest note added', detail: 'Arriving late, after 22:00.', at: '25 Dec 2026, 16:45' },
              ]} />
            </Card>
          </div>
        </div>
      </Section>

      <p className="pb-8 text-center text-caption text-faint">
        {theme === 'dark' ? <Moon className="me-1 inline size-3.5" aria-hidden /> : <Sun className="me-1 inline size-3.5" aria-hidden />}
        {PRODUCT_NAME} design kit · {theme === 'dark' ? 'Night' : 'Sand'} · {density}
      </p>

      <ConfirmDialog open={confirmOpen} onOpenChange={setConfirmOpen} title="Send confirmation email?" description="Layla Al Mansoori will receive the booking confirmation as a PDF." confirmLabel="Send" onConfirm={() => { setConfirmOpen(false); toast({ title: 'Confirmation sent', tone: 'success' }); }} />
      <ConfirmDialog open={dangerOpen} onOpenChange={setDangerOpen} danger confirmText="ABC-2026-00042" title="Cancel this booking?" description="The cancellation policy will be applied and the guest notified. This cannot be undone." confirmLabel="Cancel booking" cancelLabel="Keep booking" onConfirm={() => { setDangerOpen(false); toast({ title: 'Booking cancelled', tone: 'warning' }); }} />
      <Drawer open={drawerOpen} onOpenChange={setDrawerOpen} title="Layla Al Mansoori" description="ABC-2026-00042 · Pool Villa 7" footer={<><Button variant="secondary" onClick={() => setDrawerOpen(false)}>Close</Button><Button>Open booking</Button></>}>
        <KeyValueList items={[
          { label: 'Arrival', value: '26 Dec 2026' },
          { label: 'Departure', value: '30 Dec 2026' },
          { label: 'Guests', value: '2 adults, 1 child' },
          { label: 'Source', value: <SourceBadge source="direct" /> },
          { label: 'Balance', value: <MoneyText fils={-130000} /> },
        ]} />
      </Drawer>
    </main>
  );
}
