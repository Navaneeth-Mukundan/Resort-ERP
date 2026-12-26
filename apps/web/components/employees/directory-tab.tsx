'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import type { SortingState } from '@tanstack/react-table';
import { LayoutGrid, Mail, Phone, Rows3, UsersRound } from 'lucide-react';
import { EMPLOYEE_STATUSES } from '@resort/shared';
import type { EmployeeListItem } from '@resort/shared';
import { Avatar } from '@/components/kit/avatar';
import { DataTable } from '@/components/kit/data-table';
import type { DataTableColumn } from '@/components/kit/data-table';
import { EmptyState } from '@/components/kit/empty-state';
import { FilterBar } from '@/components/kit/filter-bar';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Select } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useDepartments, useEmployees } from '@/lib/api/hooks/employees';
import type { EmployeeFilters } from '@/lib/api/hooks/employees';
import { formatDay } from '@/lib/dates';
import { useShellProperties } from '@/lib/shell/use-shell-properties';
import { EmployeeLink, EmployeeStatusBadge, LoadError, useProfilePath } from './parts';

const PAGE_SIZE = 24;

export function DirectoryTab({ propertyId }: { propertyId: string }) {
  const t = useTranslations('employees');
  const td = useTranslations('employees.directory');
  const locale = useLocale();
  const router = useRouter();
  const path = useProfilePath();
  const { open: properties } = useShellProperties();
  const propertyName = useMemo(() => new Map(properties.map((p) => [p.id, p.name])), [properties]);
  const departments = useDepartments().data ?? [];
  const [view, setView] = useState<'cards' | 'table'>('cards');
  const [filters, setFilters] = useState<EmployeeFilters>({ q: '', propertyId, departmentId: '', status: 'current' });
  const [page, setPage] = useState(1);
  const [sorting, setSorting] = useState<SortingState>([{ id: 'firstName', desc: false }]);
  const set = (change: Partial<EmployeeFilters>) => {
    setFilters({ ...filters, ...change });
    setPage(1);
  };
  const list = useEmployees({ ...filters, page, pageSize: PAGE_SIZE, sort: `${sorting[0]?.id ?? 'firstName'}:${sorting[0]?.desc ? 'desc' : 'asc'}` });
  const columns = useMemo<DataTableColumn<EmployeeListItem>[]>(
    () => [
      { id: 'firstName', header: td('name'), meta: { pinned: true }, cell: (c) => <EmployeeLink employee={c.row.original} note={c.row.original.designationName} /> },
      { id: 'number', header: td('number'), cell: (c) => <span className="whitespace-nowrap tabular-nums text-ink">{c.row.original.number}</span> },
      { id: 'department', header: td('department'), enableSorting: false, cell: (c) => <span className="text-ink">{c.row.original.departmentName}</span> },
      { id: 'property', header: td('property'), enableSorting: false, cell: (c) => <span className="text-ink">{propertyName.get(c.row.original.propertyId)}</span> },
      { id: 'phone', header: td('phone'), enableSorting: false, cell: (c) => <bdi dir="ltr" className="whitespace-nowrap tabular-nums text-ink">{c.row.original.phone}</bdi> },
      { id: 'joiningDate', header: td('joined'), cell: (c) => <span className="whitespace-nowrap tabular-nums text-ink">{formatDay(c.row.original.joiningDate, locale)}</span> },
      { id: 'status', header: td('status'), enableSorting: false, cell: (c) => <EmployeeStatusBadge employee={c.row.original} /> },
    ],
    [td, locale, propertyName],
  );
  if (list.isError) return <LoadError onRetry={() => void list.refetch()} />;
  const rows = list.data?.data ?? [];
  const total = list.data?.meta.total ?? 0;
  return (
    <div className="space-y-4">
      <FilterBar
        search={filters.q}
        onSearchChange={(q) => set({ q })}
        searchPlaceholder={td('search')}
        end={
          <div role="group" aria-label={td('view')} className="flex rounded-full bg-surface-2 p-1">
            {([['cards', LayoutGrid], ['table', Rows3]] as const).map(([v, Icon]) => (
              <button key={v} type="button" aria-pressed={view === v} aria-label={td(v)} onClick={() => setView(v)} className="grid size-8 place-items-center rounded-full text-muted transition-colors duration-fast hover:text-ink aria-pressed:bg-ink aria-pressed:text-bg"><Icon className="size-4" aria-hidden /></button>
            ))}
          </div>
        }
      >
        {properties.length > 1 ? (
          <Select aria-label={td('property')} className="w-auto" value={filters.propertyId} onChange={(e) => set({ propertyId: e.target.value })}>
            <option value="">{td('anyProperty')}</option>
            {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        ) : null}
        <Select aria-label={td('department')} className="w-auto" value={filters.departmentId} onChange={(e) => set({ departmentId: e.target.value })}>
          <option value="">{td('anyDepartment')}</option>
          {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </Select>
        <Select aria-label={td('status')} className="w-auto" value={filters.status} onChange={(e) => set({ status: e.target.value })}>
          <option value="current">{td('current')}</option>
          {EMPLOYEE_STATUSES.map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}
          <option value="">{td('everyone')}</option>
        </Select>
      </FilterBar>
      {view === 'table' ? (
        <DataTable<EmployeeListItem> columns={columns} data={rows} getRowId={(r) => r.id} loading={list.isPending} sorting={sorting} onSortingChange={(s) => { setSorting(s); setPage(1); }} pagination={{ page, pageSize: PAGE_SIZE, total, onPageChange: setPage }} onRowClick={(r) => router.push(path(r.id))} emptyTitle={td('empty')} />
      ) : list.isPending ? (
        <div className="grid gap-gutter sm:grid-cols-2 xl:grid-cols-3">{[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-52 rounded-card" />)}</div>
      ) : rows.length === 0 ? <Card><EmptyState icon={UsersRound} title={td('empty')} /></Card> : (
        <>
          <ul className="grid gap-gutter sm:grid-cols-2 xl:grid-cols-3">
            {rows.map((e) => (
              <li key={e.id}>
                {/* The name is the link; its hit area covers the card, the phone and mail links stay on top. */}
                <Card className="relative flex h-full flex-col gap-5 transition-colors duration-fast hover:bg-surface-2">
                  <div className="flex items-start justify-between gap-3">
                    <Avatar name={e.name} size="lg" {...(e.photoUrl ? { src: e.photoUrl } : {})} />
                    <EmployeeStatusBadge employee={e} />
                  </div>
                  <div className="min-w-0">
                    <Link href={path(e.id)} className="block truncate rounded-xs text-h1 text-ink after:absolute after:inset-0 after:rounded-card">{e.name}</Link>
                    <p className="truncate text-small text-ink">{e.designationName || e.departmentName}</p>
                    <p className="truncate text-small text-muted">{filters.propertyId ? e.departmentName : propertyName.get(e.propertyId)}</p>
                  </div>
                  <div className="mt-auto flex items-center justify-between gap-3 border-t border-default pt-4">
                    <span className="text-caption tabular-nums text-muted">{e.number}</span>
                    <span className="relative flex gap-1">
                      {e.phone ? <a href={`tel:${e.phone}`} aria-label={td('call', { name: e.name })} className="grid size-9 place-items-center rounded-full bg-surface-2 text-ink hover:bg-surface-3"><Phone className="size-4" aria-hidden /></a> : null}
                      {e.email ? <a href={`mailto:${e.email}`} aria-label={td('mail', { name: e.name })} className="grid size-9 place-items-center rounded-full bg-surface-2 text-ink hover:bg-surface-3"><Mail className="size-4" aria-hidden /></a> : null}
                    </span>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
          {total > PAGE_SIZE ? (
            <div className="flex items-center justify-end gap-3">
              <Button variant="secondary" size="sm" disabled={page === 1} onClick={() => setPage(page - 1)}>{td('previous')}</Button>
              <Button variant="secondary" size="sm" disabled={page * PAGE_SIZE >= total} onClick={() => setPage(page + 1)}>{td('next')}</Button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
