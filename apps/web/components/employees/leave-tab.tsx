'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import type { SortingState } from '@tanstack/react-table';
import { CircleCheck, Plus, ShieldQuestion } from 'lucide-react';
import { LEAVE_STATUSES, LEAVE_TYPES } from '@resort/shared';
import type { LeaveRecord } from '@resort/shared';
import { DataTable } from '@/components/kit/data-table';
import type { DataTableColumn } from '@/components/kit/data-table';
import { EmptyState } from '@/components/kit/empty-state';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Select } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useLeaveRules, useLeaves } from '@/lib/api/hooks/employees';
import { useSession } from '@/lib/auth/session';
import { formatDay } from '@/lib/dates';
import { propertyPath } from '@/lib/shell/paths';
import { LeaveActions, LeaveDialog, useDays } from './leave-parts';
import { EmployeeLink, LeaveStatusBadge, LoadError } from './parts';

const PAGE_SIZE = 20;

/** The rules are a starting point until HR confirmed them. */
export function VerifyNotice() {
  const t = useTranslations('employees.leave');
  const rules = useLeaveRules().data;
  const slug = useCurrentProperty()?.slug ?? '';
  const canManage = useSession().can('employees.manage');
  if (!rules || rules.verified) return null;
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 rounded-panel bg-warning-soft p-4 text-small text-warning">
      <ShieldQuestion className="size-5 shrink-0" aria-hidden />
      <p className="min-w-56 flex-1">{t('verify')}</p>
      {canManage ? <Link href={propertyPath(slug, 'settings/employees')} className="rounded-xs text-body-strong underline underline-offset-4">{t('openRules')}</Link> : null}
    </div>
  );
}

export function LeaveTab({ propertyId }: { propertyId: string }) {
  const t = useTranslations('employees.leave');
  const locale = useLocale();
  const days = useDays();
  const canManage = useSession().can('employees.manage');
  const [adding, setAdding] = useState(false);
  const [filters, setFilters] = useState({ type: '', status: '' });
  const [page, setPage] = useState(1);
  const [sorting, setSorting] = useState<SortingState>([{ id: 'from', desc: true }]);
  const set = (change: Partial<typeof filters>) => {
    setFilters({ ...filters, ...change });
    setPage(1);
  };
  const waiting = useLeaves({ propertyId, status: 'pending', page: 1, pageSize: 50, sort: 'from:asc' });
  const list = useLeaves({ propertyId, ...filters, page, pageSize: PAGE_SIZE, sort: `from:${sorting[0]?.desc === false ? 'asc' : 'desc'}` });
  const columns = useMemo<DataTableColumn<LeaveRecord>[]>(
    () => [
      { id: 'employee', header: t('employee'), enableSorting: false, meta: { pinned: true }, cell: (c) => <EmployeeLink employee={c.row.original.employee} tab="leave" /> },
      { id: 'type', header: t('type'), enableSorting: false, cell: (c) => <span className="text-ink">{t(`types.${c.row.original.type}`)}</span> },
      { id: 'from', header: t('period'), cell: ({ row: { original: l } }) => <span className="block"><span className="block whitespace-nowrap tabular-nums text-ink">{t('range', { from: formatDay(l.from, locale), to: formatDay(l.to, locale) })}</span><span className="block text-caption text-muted">{t('length', { count: l.days })}</span></span> },
      { id: 'status', header: t('statusLabel'), enableSorting: false, cell: ({ row: { original: l } }) => <span className="block space-y-1"><LeaveStatusBadge status={l.status} />{l.decisionReason ? <span className="block max-w-56 text-caption text-muted">{l.decisionReason}</span> : null}</span> },
      { id: 'actions', header: t('actions'), enableSorting: false, meta: { numeric: true }, cell: (c) => (c.row.original.status === 'approved' ? <LeaveActions leave={c.row.original} canManage={canManage} /> : null) },
    ],
    [t, locale, canManage],
  );
  if (list.isError || waiting.isError) return <LoadError onRetry={() => { void list.refetch(); void waiting.refetch(); }} />;
  return (
    <div className="space-y-gutter">
      <VerifyNotice />
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle>{t('waiting')}</CardTitle>
          {canManage ? <Button variant="secondary" size="sm" onClick={() => setAdding(true)}><Plus className="size-4" aria-hidden />{t('request')}</Button> : null}
        </div>
        {!waiting.data ? <Skeleton className="mt-4 h-24 w-full" /> : waiting.data.data.length === 0 ? <EmptyState icon={CircleCheck} title={t('noneWaiting')} className="py-6" /> : (
          <ul className="mt-2 divide-y divide-default">
            {waiting.data.data.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center gap-x-6 gap-y-3 py-4">
                <div className="min-w-56 flex-1"><EmployeeLink employee={l.employee} tab="leave" /></div>
                <div className="min-w-56 flex-1 text-small">
                  <p className="text-ink">{t('summary', { type: t(`types.${l.type}`), count: l.days })}</p>
                  <p className="tabular-nums text-muted">{t('range', { from: formatDay(l.from, locale), to: formatDay(l.to, locale) })}</p>
                  {l.reason ? <p className="text-muted">{l.reason}</p> : null}
                  {l.available !== null ? <p className={l.days > l.available ? 'text-warning' : 'text-muted'}>{l.days > l.available ? t('overBalance', { days: days(l.available) }) : t('hasBalance', { days: days(l.available) })}</p> : null}
                </div>
                <LeaveActions leave={l} canManage={canManage} />
              </li>
            ))}
          </ul>
        )}
      </Card>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="me-auto text-h1 text-ink">{t('all')}</h2>
        <Select aria-label={t('type')} className="w-auto" value={filters.type} onChange={(e) => set({ type: e.target.value })}>
          <option value="">{t('anyType')}</option>
          {LEAVE_TYPES.map((x) => <option key={x} value={x}>{t(`types.${x}`)}</option>)}
        </Select>
        <Select aria-label={t('statusLabel')} className="w-auto" value={filters.status} onChange={(e) => set({ status: e.target.value })}>
          <option value="">{t('anyStatus')}</option>
          {LEAVE_STATUSES.map((x) => <option key={x} value={x}>{t(`status.${x}`)}</option>)}
        </Select>
      </div>
      <DataTable<LeaveRecord> columns={columns} data={list.data?.data ?? []} getRowId={(r) => r.id} loading={list.isPending} sorting={sorting} onSortingChange={(s) => { setSorting(s); setPage(1); }} pagination={{ page, pageSize: PAGE_SIZE, total: list.data?.meta.total ?? 0, onPageChange: setPage }} emptyTitle={t('empty')} />
      {adding ? <LeaveDialog propertyId={propertyId} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}
