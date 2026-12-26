'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import type { SortingState } from '@tanstack/react-table';
import { CircleCheck, Plus, Printer } from 'lucide-react';
import { PAYMENT_METHODS, daysBetween, formatAed } from '@resort/shared';
import type { CashReportRow, FolioListItem, InvoiceSummary, PaymentListItem } from '@resort/shared';
import { BookingStatusBadge } from '@/components/bookings/badges';
import { useStamp } from '@/components/bookings/use-stamp';
import { DataTable } from '@/components/kit/data-table';
import type { DataTableColumn } from '@/components/kit/data-table';
import { DatePicker } from '@/components/kit/date-picker';
import { EmptyState } from '@/components/kit/empty-state';
import { ErrorState } from '@/components/kit/error-state';
import { MoneyText } from '@/components/kit/money-text';
import { PageHeader } from '@/components/kit/page-header';
import { SegmentedControl } from '@/components/kit/segmented-control';
import { StatCard } from '@/components/kit/stat-card';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Select } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useCashReport, useFolios, useInvoices, useOutstanding, usePayments } from '@/lib/api/hooks/billing';
import { useSession } from '@/lib/auth/session';
import { formatDay, todayString } from '@/lib/dates';
import { propertyPath } from '@/lib/shell/paths';
import { FolioLinesDialog } from './folio-dialogs';

const PAGE_SIZE = 20;
const TABS = ['folios', 'invoices', 'payments', 'outstanding', 'cash'] as const;
type Tab = (typeof TABS)[number];
interface TabProps {
  propertyId: string;
  slug: string;
}

const rowLink = 'text-body-strong text-ink underline-offset-4 hover:underline';

function useListState() {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  /** Any change of search or filter starts again at page 1. */
  const reset = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPage(1);
  };
  return { q, setQ: reset(setQ), page, setPage, reset };
}
const noSort: SortingState = [];
const ignore = () => undefined;

function FolioBalance({ row }: { row: FolioListItem }) {
  const t = useTranslations('billing');
  if (row.balance < 0) return <span className="text-info">{t('inCredit', { amount: formatAed(-row.balance) })}</span>;
  return row.balance > 0 ? <MoneyText fils={row.balance} className="text-warning" /> : <span className="text-success">{t('settled')}</span>;
}

/** Number, name and dates of a folio: the same first columns in the folio and outstanding lists. */
function useFolioColumns(slug: string): DataTableColumn<FolioListItem>[] {
  const t = useTranslations('billing');
  const locale = useLocale();
  return useMemo(
    () => [
      { id: 'number', header: t('columns.folio'), enableSorting: false, meta: { pinned: true }, cell: (c) => <Link href={propertyPath(slug, `billing/folios/${c.row.original.id}`)} className={rowLink} onClick={(e) => e.stopPropagation()}>{c.row.original.number}</Link> },
      { id: 'name', header: t('columns.name'), enableSorting: false, cell: (c) => <span className="text-ink">{c.row.original.name}</span> },
      {
        id: 'kind',
        header: t('columns.kind'),
        enableSorting: false,
        cell: (c) => (c.row.original.bookingStatus ? <BookingStatusBadge status={c.row.original.bookingStatus} /> : <Badge>{t(`folio.kinds.${c.row.original.kind}`)}</Badge>),
      },
      {
        id: 'dates',
        header: t('columns.dates'),
        enableSorting: false,
        cell: (c) => {
          const { from, to } = c.row.original;
          return <span className="tabular-nums text-ink">{from === to ? formatDay(from, locale) : t('range', { from: formatDay(from, locale), to: formatDay(to, locale) })}</span>;
        },
      },
      { id: 'total', header: t('columns.total'), enableSorting: false, meta: { numeric: true }, cell: (c) => <MoneyText fils={c.row.original.total} className="text-ink" /> },
      { id: 'paid', header: t('columns.paid'), enableSorting: false, meta: { numeric: true }, cell: (c) => <MoneyText fils={c.row.original.paid} className="text-muted" /> },
      { id: 'balance', header: t('columns.balance'), enableSorting: false, meta: { numeric: true }, cell: (c) => <FolioBalance row={c.row.original} /> },
    ],
    [t, locale, slug],
  );
}

const FOLIO_VIEWS = ['current', 'refund_due', 'upcoming', 'closed', 'all'] as const;

function FoliosTab({ propertyId, slug }: TabProps) {
  const t = useTranslations('billing');
  const router = useRouter();
  const { q, setQ, page, setPage, reset } = useListState();
  const [view, setView] = useState<string>('current');
  const list = useFolios(propertyId, { page, pageSize: PAGE_SIZE, q, view });
  const columns = useFolioColumns(slug);
  if (list.isError) return <LoadError onRetry={() => void list.refetch()} />;
  return (
    <DataTable<FolioListItem>
      columns={columns}
      data={list.data?.data ?? []}
      getRowId={(r) => r.id}
      loading={list.isPending}
      search={q}
      onSearchChange={setQ}
      searchPlaceholder={t('search.folios')}
      sorting={noSort}
      onSortingChange={ignore}
      pagination={{ page, pageSize: PAGE_SIZE, total: list.data?.meta.total ?? 0, onPageChange: setPage }}
      filters={
        <Select aria-label={t('filters.view')} className="w-auto" value={view} onChange={(e) => reset(setView)(e.target.value)}>
          {FOLIO_VIEWS.map((v) => <option key={v} value={v}>{t(`views.${v}`)}</option>)}
        </Select>
      }
      onRowClick={(r) => router.push(propertyPath(slug, `billing/folios/${r.id}`))}
      emptyTitle={t('empty.folios')}
    />
  );
}

function InvoicesTab({ propertyId, slug }: TabProps) {
  const t = useTranslations('billing');
  const locale = useLocale();
  const router = useRouter();
  const { q, setQ, page, setPage, reset } = useListState();
  const [type, setType] = useState('');
  const [sorting, setSorting] = useState<SortingState>([{ id: 'issuedAt', desc: true }]);
  const list = useInvoices(propertyId, { page, pageSize: PAGE_SIZE, q, sort: `${sorting[0]?.id ?? 'issuedAt'}:${sorting[0]?.desc === false ? 'asc' : 'desc'}`, filter: { type } });
  const columns = useMemo<DataTableColumn<InvoiceSummary>[]>(
    () => [
      { id: 'number', header: t('columns.number'), meta: { pinned: true }, cell: (c) => <Link href={propertyPath(slug, `billing/invoices/${c.row.original.id}`)} className={rowLink} onClick={(e) => e.stopPropagation()}>{c.row.original.number}</Link> },
      { id: 'type', header: t('columns.type'), enableSorting: false, cell: (c) => <Badge tone={c.row.original.type === 'credit_note' ? 'lavender' : 'neutral'}>{t(`invoice.types.${c.row.original.type}`)}</Badge> },
      { id: 'customer', header: t('columns.customer'), enableSorting: false, cell: (c) => <span className="text-ink">{c.row.original.customerName}</span> },
      { id: 'issuedAt', header: t('columns.issued'), cell: (c) => <span className="tabular-nums text-ink">{formatDay(c.row.original.issueDate, locale)}</span> },
      { id: 'folio', header: t('columns.folio'), enableSorting: false, cell: (c) => <span className="tabular-nums text-muted">{c.row.original.folioNumber}</span> },
      {
        id: 'state',
        header: t('columns.state'),
        enableSorting: false,
        cell: ({ row: { original: i } }) => <span className="text-muted">{i.type === 'credit_note' ? t('corrects', { number: i.invoiceNumber }) : i.cancelled ? t('fullyCredited') : i.credited > 0 ? t('partlyCredited', { amount: formatAed(i.credited) }) : t('issued')}</span>,
      },
      { id: 'total', header: t('columns.total'), meta: { numeric: true }, cell: ({ row: { original: i } }) => <MoneyText fils={i.type === 'credit_note' ? -i.total : i.total} className={i.type === 'credit_note' ? undefined : 'text-ink'} /> },
    ],
    [t, locale, slug],
  );
  if (list.isError) return <LoadError onRetry={() => void list.refetch()} />;
  return (
    <DataTable<InvoiceSummary>
      columns={columns}
      data={list.data?.data ?? []}
      getRowId={(r) => r.id}
      loading={list.isPending}
      search={q}
      onSearchChange={setQ}
      searchPlaceholder={t('search.invoices')}
      sorting={sorting}
      onSortingChange={reset(setSorting)}
      pagination={{ page, pageSize: PAGE_SIZE, total: list.data?.meta.total ?? 0, onPageChange: setPage }}
      filters={
        <Select aria-label={t('filters.type')} className="w-auto" value={type} onChange={(e) => reset(setType)(e.target.value)}>
          <option value="">{t('filters.anyType')}</option>
          <option value="invoice">{t('invoice.types.invoice')}</option>
          <option value="credit_note">{t('invoice.types.credit_note')}</option>
        </Select>
      }
      onRowClick={(r) => router.push(propertyPath(slug, `billing/invoices/${r.id}`))}
      emptyTitle={t('empty.invoices')}
    />
  );
}

function PaymentsTab({ propertyId, slug }: TabProps) {
  const t = useTranslations('billing');
  const stamp = useStamp();
  const router = useRouter();
  const { q, setQ, page, setPage, reset } = useListState();
  const [method, setMethod] = useState('');
  const [kind, setKind] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const list = usePayments(propertyId, { page, pageSize: PAGE_SIZE, q, method, kind, from, to });
  // Not memoised: `stamp` is a new function on every render.
  const columns: DataTableColumn<PaymentListItem>[] = [
    { id: 'at', header: t('columns.when'), enableSorting: false, meta: { pinned: true }, cell: (c) => <span className="whitespace-nowrap tabular-nums text-ink">{stamp(c.row.original.at)}</span> },
    { id: 'kind', header: t('columns.type'), enableSorting: false, cell: (c) => <Badge tone={c.row.original.kind === 'refund' ? 'danger' : c.row.original.kind === 'deposit' ? 'info' : 'success'}>{t(`paymentKinds.${c.row.original.kind}`)}</Badge> },
    {
      id: 'folio',
      header: t('columns.folio'),
      enableSorting: false,
      cell: ({ row: { original: p } }) => (
        <span className="block">
          <Link href={propertyPath(slug, `billing/folios/${p.folioId}`)} className={rowLink} onClick={(e) => e.stopPropagation()}>{p.folioNumber}</Link>
          <span className="block text-caption text-muted">{p.name}</span>
        </span>
      ),
    },
    {
      id: 'method',
      header: t('columns.method'),
      enableSorting: false,
      cell: ({ row: { original: p } }) => (
        <span className="block">
          <span className="block text-ink">{t(`methods.${p.method}`)}</span>
          {p.reference || p.reason ? <span className="block text-caption text-muted">{p.reference || p.reason}</span> : null}
        </span>
      ),
    },
    { id: 'by', header: t('columns.by'), enableSorting: false, cell: (c) => <span className="text-muted">{c.row.original.by || t('notRecorded')}</span> },
    { id: 'amount', header: t('columns.amount'), enableSorting: false, meta: { numeric: true }, cell: ({ row: { original: p } }) => <MoneyText fils={p.kind === 'refund' ? -p.amount : p.amount} className={p.kind === 'refund' ? undefined : 'text-ink'} /> },
  ];
  if (list.isError) return <LoadError onRetry={() => void list.refetch()} />;
  return (
    <DataTable<PaymentListItem>
      columns={columns}
      data={list.data?.data ?? []}
      getRowId={(r) => r.id}
      loading={list.isPending}
      search={q}
      onSearchChange={setQ}
      searchPlaceholder={t('search.payments')}
      sorting={noSort}
      onSortingChange={ignore}
      pagination={{ page, pageSize: PAGE_SIZE, total: list.data?.meta.total ?? 0, onPageChange: setPage }}
      filters={
        <>
          <Select aria-label={t('filters.type')} className="w-auto" value={kind} onChange={(e) => reset(setKind)(e.target.value)}>
            <option value="">{t('filters.anyType')}</option>
            {(['deposit', 'payment', 'refund'] as const).map((k) => <option key={k} value={k}>{t(`paymentKinds.${k}`)}</option>)}
          </Select>
          <Select aria-label={t('filters.method')} className="w-auto" value={method} onChange={(e) => reset(setMethod)(e.target.value)}>
            <option value="">{t('filters.anyMethod')}</option>
            {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{t(`methods.${m}`)}</option>)}
          </Select>
          <DatePicker className="w-44" clearable value={from} onChange={reset(setFrom)} placeholder={t('filters.from')} aria-label={t('filters.from')} />
          <DatePicker className="w-44" clearable value={to} onChange={reset(setTo)} placeholder={t('filters.to')} aria-label={t('filters.to')} />
        </>
      }
      onRowClick={(r) => router.push(propertyPath(slug, `billing/folios/${r.folioId}`))}
      emptyTitle={t('empty.payments')}
    />
  );
}

function OutstandingTab({ propertyId, slug }: TabProps) {
  const t = useTranslations('billing');
  const locale = useLocale();
  const report = useOutstanding(propertyId);
  if (report.isPending) return <Skeleton className="h-96 w-full" />;
  if (report.isError) return <LoadError onRetry={() => void report.refetch()} />;
  const { rows, total, today } = report.data;
  return (
    <div className="space-y-6">
      <StatCard label={t('outstanding.total')} value={formatAed(total)} subStats={[{ label: t('outstanding.folios'), value: rows.length }, { label: t('outstanding.left'), value: formatAed(rows.filter((r) => r.bookingStatus !== 'checked_in').reduce((s, r) => s + r.balance, 0)) }]} className="max-w-xl" />
      <Card className="py-2">
        {rows.length === 0 ? (
          <EmptyState icon={CircleCheck} title={t('outstanding.none')} />
        ) : (
          <ul className="divide-y divide-default">
            {rows.map((r) => {
              const days = daysBetween(r.to, today);
              return (
                <li key={r.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 py-4 text-small">
                  <div className="min-w-48 flex-1">
                    <Link href={propertyPath(slug, `billing/folios/${r.id}`)} className={rowLink}>{r.name}</Link>
                    <p className="tabular-nums text-muted">{r.number}</p>
                  </div>
                  <div className="w-36">{r.bookingStatus ? <BookingStatusBadge status={r.bookingStatus} /> : <Badge>{t(`folio.kinds.${r.kind}`)}</Badge>}</div>
                  <div className="w-52">
                    <p className="tabular-nums text-ink">{r.from === r.to ? formatDay(r.from, locale) : t('range', { from: formatDay(r.from, locale), to: formatDay(r.to, locale) })}</p>
                    {days > 0 ? <p className="text-warning">{t('outstanding.overdue', { days })}</p> : null}
                  </div>
                  <MoneyText fils={r.balance} className="w-32 text-end text-body-strong text-ink" />
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}

const sumOf = (m: CashReportRow['methods'], side: 'in' | 'out') => PAYMENT_METHODS.reduce((s, x) => s + m[x][side], 0);

function CashTab({ propertyId }: TabProps) {
  const t = useTranslations('billing.cash');
  const tb = useTranslations('billing');
  const locale = useLocale();
  const today = todayString();
  const [date, setDate] = useState(today);
  const report = useCashReport(propertyId, date);
  const property = useCurrentProperty();
  if (report.isPending) return <Skeleton className="h-96 w-full" />;
  if (report.isError) return <LoadError onRetry={() => void report.refetch()} />;
  const { users, totals, ownOnly } = report.data;
  const cell = 'whitespace-nowrap py-3 ps-4 text-end';
  const used = PAYMENT_METHODS.filter((m) => totals[m].in > 0 || totals[m].out > 0);
  const row = (name: string, m: CashReportRow['methods'], strong = false) => (
    <>
      <th scope="row" className="py-3 pe-4 text-start font-normal text-ink">{name}</th>
      {used.map((x) => (
        <td key={x} className={cell}>
          <MoneyText fils={m[x].in} className={strong ? 'text-body-strong text-ink' : 'text-ink'} />
          {m[x].out > 0 ? <MoneyText fils={-m[x].out} className="block text-caption" /> : null}
        </td>
      ))}
      <td className={cell}><MoneyText fils={sumOf(m, 'in') - sumOf(m, 'out')} className="text-body-strong text-ink" /></td>
    </>
  );
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <DatePicker className="w-52" value={date} max={today} onChange={(v) => v && setDate(v)} aria-label={t('date')} />
        <Button variant="secondary" onClick={() => window.print()}><Printer className="size-4" aria-hidden />{t('print')}</Button>
      </div>
      <div className="hidden print:block">
        <h2 className="text-h1 text-ink">{t('title', { date: formatDay(date, locale) })}</h2>
        <p className="text-small text-muted">{property?.name}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label={t('cashIn')} value={formatAed(totals.cash.in)} />
        <StatCard label={t('cashOut')} value={formatAed(totals.cash.out)} />
        <StatCard label={t('drawer')} value={formatAed(totals.cash.in - totals.cash.out)} />
      </div>
      <Card className="space-y-3">
        <p className="text-small text-muted">{ownOnly ? t('ownOnly') : t('text')}</p>
        {users.length === 0 ? (
          <EmptyState icon={CircleCheck} title={t('none')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-small tabular-nums">
              <thead>
                <tr className="text-caption text-muted">
                  <th className="py-2 pe-4 text-start font-normal">{t('person')}</th>
                  {used.map((m) => <th key={m} className="py-2 ps-4 text-end font-normal">{tb(`methods.${m}`)}</th>)}
                  <th className="py-2 ps-4 text-end font-normal">{t('net')}</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => <tr key={u.userId ?? u.name} className="border-t border-default align-top">{row(u.name || tb('notRecorded'), u.methods)}</tr>)}
              </tbody>
              {users.length > 1 ? <tfoot><tr className="border-t border-strong align-top">{row(t('all'), totals, true)}</tr></tfoot> : null}
            </table>
          </div>
        )}
        {totals.city_ledger.in > 0 ? <p className="text-caption text-muted">{t('cityLedger')}</p> : null}
      </Card>
    </div>
  );
}

function LoadError({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations('billing');
  return <ErrorState description={t('loadError')} action={<Button variant="secondary" onClick={onRetry}>{t('retry')}</Button>} />;
}

const VIEWS: Record<Tab, (props: TabProps) => React.ReactNode> = { folios: FoliosTab, invoices: InvoicesTab, payments: PaymentsTab, outstanding: OutstandingTab, cash: CashTab };

/** Billing: folios, tax invoices and credit notes, payments, who still owes, and the day's cash per person. The tab is in the address, so Back returns to it. */
export function BillingPage() {
  const t = useTranslations('billing');
  const router = useRouter();
  const { can } = useSession();
  const property = useCurrentProperty();
  const propertyId = property?.id ?? '';
  const slug = property?.slug ?? '';
  const [opening, setOpening] = useState(false);
  const wanted = useSearchParams().get('tab');
  const tabs = TABS.filter((x) => x !== 'invoices' || can('invoices.view'));
  const tab = tabs.find((x) => x === wanted) ?? 'folios';
  const View = VIEWS[tab];
  return (
    <>
      <PageHeader
        className="print:hidden"
        title={t('title')}
        description={t('description')}
        actions={can('payments.record') ? <Button onClick={() => setOpening(true)}><Plus className="size-4" aria-hidden />{t('newFolio')}</Button> : null}
      />
      <div className="mb-6 overflow-x-auto print:hidden">
        <SegmentedControl aria-label={t('tabsLabel')} value={tab} onValueChange={(x) => router.replace(`${propertyPath(slug, 'billing')}?tab=${x}`, { scroll: false })} options={tabs.map((x) => ({ value: x, label: t(`tabs.${x}`) }))} />
      </div>
      {can('payments.view') ? <View propertyId={propertyId} slug={slug} /> : <ErrorState description={t('noAccess')} />}
      {opening ? <FolioLinesDialog propertyId={propertyId} slug={slug} onClose={() => setOpening(false)} /> : null}
    </>
  );
}
