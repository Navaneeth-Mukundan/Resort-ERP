'use client';

import { useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import type { SortingState } from '@tanstack/react-table';
import { CircleCheck, Paperclip, Plus, Settings2 } from 'lucide-react';
import { EXPENSE_STATUSES, formatAed } from '@resort/shared';
import type { ExpenseRecord, ExpenseSummary } from '@resort/shared';
import { parseAed } from '@/components/bookings/aed';
import { DataTable } from '@/components/kit/data-table';
import type { DataTableColumn } from '@/components/kit/data-table';
import { DatePicker } from '@/components/kit/date-picker';
import { EmptyState } from '@/components/kit/empty-state';
import { ErrorState } from '@/components/kit/error-state';
import { MoneyText } from '@/components/kit/money-text';
import { PageHeader } from '@/components/kit/page-header';
import { SegmentedControl } from '@/components/kit/segmented-control';
import { StatCard } from '@/components/kit/stat-card';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { expensesApi, useExpenseCategories, useExpenseMutation, useExpenseSettings, useExpenseSummary, useExpenses, useVendors } from '@/lib/api/hooks/expenses';
import type { ExpenseFilters } from '@/lib/api/hooks/expenses';
import { useToday } from '@/lib/api/hooks/night-audit';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';
import { formatDay } from '@/lib/dates';
import { propertyPath } from '@/lib/shell/paths';
import { BudgetTab } from './budget-tab';
import { ExpenseDialog, toBox } from './expense-dialog';
import { DecisionButtons, ExpenseDrawer } from './expense-drawer';
import { CategoryOptions, ExpenseStatusBadge, LoadError } from './parts';
import { PettyCashTab } from './petty-cash-tab';
import { VendorsTab } from './vendors-tab';

const PAGE_SIZE = 20;
const TABS = ['list', 'approval', 'budget', 'petty', 'vendors'] as const;

const categoryText = (e: ExpenseRecord) => (
  <span className="block">
    <span className="block text-ink">{e.categoryName}</span>
    {e.parentName ? <span className="block text-caption text-muted">{e.parentName}</span> : null}
  </span>
);

function ListTab({ propertyId }: { propertyId: string }) {
  const t = useTranslations('expenses');
  const locale = useLocale();
  const today = useToday();
  const [filters, setFilters] = useState<ExpenseFilters>({ q: '', from: `${today.slice(0, 7)}-01`, to: '', categoryId: '', vendorId: '', status: '', paid: '' });
  const [page, setPage] = useState(1);
  const [sorting, setSorting] = useState<SortingState>([{ id: 'date', desc: true }]);
  const [shown, setShown] = useState('');
  const set = (change: Partial<ExpenseFilters>) => {
    setFilters({ ...filters, ...change });
    setPage(1);
  };
  const list = useExpenses(propertyId, { ...filters, page, pageSize: PAGE_SIZE, sort: `${sorting[0]?.id ?? 'date'}:${sorting[0]?.desc === false ? 'asc' : 'desc'}` });
  const summary = useExpenseSummary(propertyId, filters);
  const categories = useExpenseCategories(propertyId).data ?? [];
  const vendors = useVendors(propertyId).data ?? [];
  const columns = useMemo<DataTableColumn<ExpenseRecord>[]>(
    () => [
      { id: 'number', header: t('columns.number'), meta: { pinned: true }, cell: ({ row: { original: e } }) => <button type="button" className="whitespace-nowrap rounded-xs text-body-strong text-ink hover:underline" onClick={(ev) => { ev.stopPropagation(); setShown(e.id); }}>{e.number}</button> },
      { id: 'date', header: t('columns.date'), cell: (c) => <span className="whitespace-nowrap tabular-nums text-ink">{formatDay(c.row.original.date, locale)}</span> },
      { id: 'category', header: t('columns.category'), enableSorting: false, cell: (c) => categoryText(c.row.original) },
      { id: 'vendor', header: t('columns.vendor'), enableSorting: false, cell: (c) => <span className="text-ink">{c.row.original.vendorName}</span> },
      { id: 'status', header: t('columns.status'), enableSorting: false, cell: (c) => <ExpenseStatusBadge status={c.row.original.status} /> },
      { id: 'paid', header: t('columns.paid'), enableSorting: false, cell: ({ row: { original: e } }) => (e.paid && e.method ? <span className="text-muted">{t(`methods.${e.method}`)}</span> : e.status === 'rejected' ? null : <span className="text-warning">{t('unpaid')}</span>) },
      {
        id: 'amount',
        header: t('columns.amount'),
        meta: { numeric: true },
        cell: ({ row: { original: e } }) => (
          <span className="inline-flex items-center gap-2">
            {e.receipts.length > 0 ? <Paperclip role="img" className="size-3.5 text-faint" aria-label={t('receiptCount', { count: e.receipts.length })} /> : null}
            <MoneyText fils={e.amount} className="text-ink" />
          </span>
        ),
      },
    ],
    [t, locale],
  );
  if (list.isError) return <LoadError onRetry={() => void list.refetch()} />;
  return (
    <div className="space-y-gutter">
      {summary.data ? <Totals s={summary.data} onCategory={(categoryId) => set({ categoryId })} /> : <Skeleton className="h-64 w-full" />}
      <DataTable<ExpenseRecord>
        columns={columns}
        data={list.data?.data ?? []}
        getRowId={(r) => r.id}
        loading={list.isPending}
        search={filters.q}
        onSearchChange={(q) => set({ q })}
        searchPlaceholder={t('search')}
        sorting={sorting}
        onSortingChange={(s) => { setSorting(s); setPage(1); }}
        pagination={{ page, pageSize: PAGE_SIZE, total: list.data?.meta.total ?? 0, onPageChange: setPage }}
        filters={
          <>
            <DatePicker className="w-44" clearable value={filters.from} onChange={(from) => set({ from })} placeholder={t('filters.from')} aria-label={t('filters.from')} />
            <DatePicker className="w-44" clearable value={filters.to} onChange={(to) => set({ to })} placeholder={t('filters.to')} aria-label={t('filters.to')} />
            <Select aria-label={t('columns.category')} className="w-auto" value={filters.categoryId} onChange={(e) => set({ categoryId: e.target.value })}>
              <option value="">{t('filters.anyCategory')}</option>
              <CategoryOptions categories={categories} all />
            </Select>
            <Select aria-label={t('columns.vendor')} className="w-auto" value={filters.vendorId} onChange={(e) => set({ vendorId: e.target.value })}>
              <option value="">{t('filters.anyVendor')}</option>
              {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </Select>
            <Select aria-label={t('columns.status')} className="w-auto" value={filters.status} onChange={(e) => set({ status: e.target.value })}>
              <option value="">{t('filters.anyStatus')}</option>
              {EXPENSE_STATUSES.map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}
            </Select>
            <Select aria-label={t('columns.paid')} className="w-auto" value={filters.paid} onChange={(e) => set({ paid: e.target.value })}>
              <option value="">{t('filters.anyPaid')}</option>
              <option value="true">{t('paid')}</option>
              <option value="false">{t('unpaid')}</option>
            </Select>
          </>
        }
        onRowClick={(r) => setShown(r.id)}
        emptyTitle={t('empty')}
      />
      {shown ? <ExpenseDrawer propertyId={propertyId} id={shown} onClose={() => setShown('')} /> : null}
    </div>
  );
}

/** What the filtered expenses add up to, and where the money went. */
function Totals({ s, onCategory }: { s: ExpenseSummary; onCategory: (id: string) => void }) {
  const t = useTranslations('expenses.totals');
  const largest = Math.max(1, ...s.byCategory.map((c) => c.cost));
  return (
    <div className="grid items-start gap-gutter lg:grid-cols-12">
      <div className="grid gap-gutter sm:grid-cols-2 lg:col-span-4 lg:grid-cols-1">
        <StatCard label={t('cost')} value={formatAed(s.cost)} subStats={[{ label: t('count'), value: s.count }, { label: t('vat'), value: formatAed(s.recoverableVat) }]} />
        <StatCard label={t('unpaid')} value={formatAed(s.unpaid)} />
      </div>
      <Card className="lg:col-span-8">
        <CardTitle>{t('byCategory')}</CardTitle>
        <p className="mt-1 text-caption text-muted">{t('note')}</p>
        {s.byCategory.length === 0 ? <EmptyState icon={CircleCheck} title={t('none')} /> : (
          <ul className="mt-3 space-y-1">
            {s.byCategory.map((c) => (
              <li key={c.categoryId}>
                <button type="button" aria-label={t('filterBy', { name: c.name, amount: formatAed(c.cost) })} onClick={() => onCategory(c.categoryId)} className="grid w-full grid-cols-12 items-center gap-4 rounded-panel px-2 py-2 text-small transition-colors duration-fast hover:bg-surface-2">
                  <span className="col-span-4 truncate text-start text-ink">{c.name}</span>
                  <span className="col-span-5 h-2 overflow-hidden rounded-full bg-surface-3" aria-hidden><span className="block h-full rounded-full bg-accent" style={{ width: `${(c.cost / largest) * 100}%` }} /></span>
                  <MoneyText fils={c.cost} className="col-span-3 text-end text-ink" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

/** Everything waiting for a decision, oldest first. */
function ApprovalTab({ propertyId }: { propertyId: string }) {
  const t = useTranslations('expenses.approval');
  const td = useTranslations('expenses.decision');
  const locale = useLocale();
  const { can } = useSession();
  const [page, setPage] = useState(1);
  const list = useExpenses(propertyId, { status: 'pending', sort: 'date:asc', page, pageSize: PAGE_SIZE });
  const settings = useExpenseSettings(propertyId).data;
  const [shown, setShown] = useState('');
  const [limit, setLimit] = useState(false);
  if (list.isPending) return <Skeleton className="h-96 w-full" />;
  if (list.isError) return <LoadError onRetry={() => void list.refetch()} />;
  const { data: rows, meta } = list.data;
  return (
    <div className="space-y-gutter">
      <Card className="flex flex-wrap items-center justify-between gap-4">
        <p className="text-small text-muted">{settings ? (settings.approvalThreshold === 0 ? t('limitZero') : t('limit', { amount: formatAed(settings.approvalThreshold) })) : null}</p>
        {settings && can('settings.manage') ? <Button variant="secondary" size="sm" onClick={() => setLimit(true)}><Settings2 className="size-4" aria-hidden />{t('changeLimit')}</Button> : null}
      </Card>
      <Card className="py-2">
        {rows.length === 0 ? <EmptyState icon={CircleCheck} title={t('none')} /> : (
          <ul className="divide-y divide-default">
            {rows.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-x-6 gap-y-3 py-5">
                <div className="min-w-56 flex-1">
                  <button type="button" className="rounded-xs text-start text-body-strong text-ink hover:underline" onClick={() => setShown(e.id)}>{e.vendorName ? t('what', { category: e.categoryName, vendor: e.vendorName }) : e.categoryName}</button>
                  <p className="text-small text-muted">{t('meta', { number: e.number, day: formatDay(e.date, locale), by: e.submittedBy })}</p>
                  {e.notes ? <p className="mt-1 line-clamp-2 text-small text-ink">{e.notes}</p> : null}
                  {e.receipts.length > 0 ? (
                    <ul className="mt-2 flex flex-wrap gap-2">
                      {e.receipts.map((r) => <li key={r.id}><a href={r.url} target="_blank" rel="noreferrer" className="inline-flex max-w-60 items-center gap-2 rounded-full bg-surface-2 px-3 py-1 text-caption text-ink hover:underline"><Paperclip className="size-3.5 shrink-0" aria-hidden /><span className="truncate">{r.name}</span></a></li>)}
                    </ul>
                  ) : <p className="mt-1 text-caption text-warning">{t('noReceipt')}</p>}
                </div>
                <div className="text-end">
                  <MoneyText fils={e.amount} className="block text-h1 text-ink" />
                  <span className="text-caption text-muted">{e.paid ? t('paid') : t('unpaid')}</span>
                </div>
                {e.approvable ? <div className="flex gap-2"><DecisionButtons propertyId={propertyId} expense={e} size="sm" /></div> : <p className="max-w-60 text-small text-warning">{td('other')}</p>}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {meta.total > PAGE_SIZE ? (
        <div className="flex justify-end gap-3">
          <Button variant="secondary" size="sm" disabled={page === 1} onClick={() => setPage(page - 1)}>{t('previous')}</Button>
          <Button variant="secondary" size="sm" disabled={page * PAGE_SIZE >= meta.total} onClick={() => setPage(page + 1)}>{t('next')}</Button>
        </div>
      ) : null}
      {shown ? <ExpenseDrawer propertyId={propertyId} id={shown} onClose={() => setShown('')} /> : null}
      {limit && settings ? <LimitDialog propertyId={propertyId} current={settings.approvalThreshold} onClose={() => setLimit(false)} /> : null}
    </div>
  );
}

function LimitDialog({ propertyId, current, onClose }: { propertyId: string; current: number; onClose: () => void }) {
  const t = useTranslations('expenses.limit');
  const message = useApiErrorMessage();
  const [box, setBox] = useState(toBox(current));
  const amount = box.trim() === '' ? null : parseAed(box);
  const save = useExpenseMutation((approvalThreshold: number) => expensesApi.setSettings(propertyId, { approvalThreshold }));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>{t('title')}</DialogTitle>
        <DialogDescription>{t('text')}</DialogDescription>
        <Field label={t('amount')} invalid={amount === null} hint={t('hint')} className="mt-6">{(p) => <Input {...p} dir="ltr" inputMode="decimal" value={box} onChange={(e) => setBox(e.target.value)} />}</Field>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t('cancel')}</Button>
          <Button
            disabled={amount === null}
            loading={save.isPending}
            onClick={() =>
              save.mutate(amount!, {
                onSuccess: () => {
                  toast({ title: t('saved', { amount: formatAed(amount!) }), tone: 'success' });
                  onClose();
                },
                onError: (e) => toast({ title: message(e), tone: 'danger' }),
              })
            }
          >
            {t('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const VIEWS = { list: ListTab, approval: ApprovalTab, budget: BudgetTab, petty: PettyCashTab, vendors: VendorsTab };

/** Expenses: the list with its totals, what waits for approval, budget against actual, the petty cash book and the vendors. Tab and add dialog are in the address. */
export function ExpensesPage() {
  const t = useTranslations('expenses');
  const router = useRouter();
  const { can } = useSession();
  const property = useCurrentProperty();
  const propertyId = property?.id ?? '';
  const params = useSearchParams();
  const sees = can('expenses.view');
  const tabs = TABS.filter((x) => (x === 'list' ? true : x === 'approval' ? can('expenses.approve') : sees));
  const tab = tabs.find((x) => x === params.get('tab')) ?? 'list';
  const waiting = useExpenses(can('expenses.approve') ? propertyId : '', { status: 'pending', sort: 'date:asc', page: 1, pageSize: PAGE_SIZE }).data?.meta.total ?? 0;
  const go = (to: string, add = false) => router.replace(`${propertyPath(property?.slug ?? '', 'expenses')}?tab=${to}${add ? '&add=1' : ''}`, { scroll: false });
  const View = VIEWS[tab];
  if (!sees && !can('expenses.create')) return <ErrorState description={t('noAccess')} />;
  return (
    <>
      <PageHeader title={t('title')} description={sees ? t('description') : t('descriptionOwn')} actions={can('expenses.create') ? <Button onClick={() => go(tab, true)}><Plus className="size-4" aria-hidden />{t('add')}</Button> : null} />
      {tabs.length > 1 ? (
        <div className="mb-6 overflow-x-auto">
          <SegmentedControl aria-label={t('tabsLabel')} value={tab} onValueChange={(x) => go(x)} options={tabs.map((x) => ({ value: x, label: x === 'approval' && waiting > 0 ? t('tabs.approvalCount', { count: waiting }) : t(`tabs.${x}`) }))} />
        </div>
      ) : null}
      <View propertyId={propertyId} />
      {can('expenses.create') && params.get('add') === '1' ? <ExpenseDialog propertyId={propertyId} onClose={() => go(tab)} /> : null}
      {params.get('expense') ? <ExpenseDrawer propertyId={propertyId} id={params.get('expense')!} onClose={() => go(tab)} /> : null}
    </>
  );
}
