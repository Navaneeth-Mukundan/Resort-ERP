'use client';

import { useBlockedBookings } from '@/components/bookings/blocked-bookings';
import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronLeft, ChevronRight, FileSpreadsheet, Inbox, Plus } from 'lucide-react';
import { UNIT_CATEGORIES, UNIT_STATUSES } from '@resort/shared';
import type { UnitRecord } from '@resort/shared';
import type { RowSelectionState, SortingState } from '@tanstack/react-table';
import { DataTable } from '@/components/kit/data-table';
import type { DataTableColumn } from '@/components/kit/data-table';
import { EmptyState } from '@/components/kit/empty-state';
import { ErrorState } from '@/components/kit/error-state';
import { FilterBar } from '@/components/kit/filter-bar';
import { PageHeader } from '@/components/kit/page-header';
import { SegmentedControl } from '@/components/kit/segmented-control';
import { toast } from '@/components/kit/toast';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Select } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { usePropertyMutation, useUnitTypes } from '@/lib/api/hooks/properties';
import { unitsApi, useUnitsList } from '@/lib/api/hooks/units';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';
import { propertyPath } from '@/lib/shell/paths';
import { AddUnitsForm } from './add-units-form';
import { ImportDialog } from '@/components/imports/import-dialog';
import { SectionNav } from './section-nav';
import { UnitCard } from './unit-card';
import { UnitDrawer } from './unit-drawer';
import { UnitStatusBadge } from './unit-status-badge';
import { useCurrentProperty } from './use-current-property';

const PAGE_SIZE = 20;
type View = 'table' | 'cards';

export function UnitsPage() {
  const t = useTranslations('units');
  const tr = useTranslations('rates');
  const message = useApiErrorMessage();
  const { can } = useSession();
  const property = useCurrentProperty();
  const propertyId = property?.id ?? '';
  const slug = property?.slug ?? '';
  const canManage = can('units.manage');

  const [view, setView] = useState<View>('table');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [sorting, setSorting] = useState<SortingState>([{ id: 'name', desc: false }]);
  const [typeId, setTypeId] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('');
  const [availability, setAvailability] = useState('');
  const [selection, setSelection] = useState<RowSelectionState>({});
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);

  const types = useUnitTypes(propertyId);
  const sort = sorting[0] ? `${sorting[0].id}:${sorting[0].desc ? 'desc' : 'asc'}` : 'name:asc';
  const list = useUnitsList(propertyId, {
    page,
    pageSize: PAGE_SIZE,
    sort,
    q,
    filter: { unitTypeId: typeId, category, status, active: availability },
  });
  const blocked = useBlockedBookings(property?.slug ?? '');
  const bulk = usePropertyMutation((input: Parameters<typeof unitsApi.bulk>[1]) => unitsApi.bulk(propertyId, input));

  const rows = list.data?.data ?? [];
  const total = list.data?.meta.total ?? 0;
  const noFilters = !q && !typeId && !category && !status && !availability;

  const resetPage = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPage(1);
    setSelection({});
  };

  const columns = useMemo<DataTableColumn<UnitRecord>[]>(
    () => [
      { id: 'name', accessorKey: 'name', header: t('columns.name'), meta: { pinned: true }, cell: (c) => <span className="text-body-strong text-ink">{c.row.original.name}</span> },
      { id: 'type', accessorKey: 'unitTypeName', header: t('columns.type'), enableSorting: false },
      { id: 'category', accessorKey: 'category', header: t('columns.category'), cell: (c) => t(`categories.${c.row.original.category}`) },
      { id: 'bedrooms', accessorKey: 'bedrooms', header: t('columns.bedrooms'), meta: { numeric: true } },
      { id: 'sleeps', header: t('columns.sleeps'), enableSorting: false, cell: (c) => t('sleeps', { adults: c.row.original.maxAdults, children: c.row.original.maxChildren }) },
      { id: 'floor', accessorKey: 'floor', header: t('columns.floor'), enableSorting: false, cell: (c) => c.row.original.floor || '—' },
      { id: 'status', header: t('columns.status'), enableSorting: false, cell: (c) => <UnitStatusBadge status={c.row.original.effectiveStatus} /> },
      { id: 'active', header: t('columns.active'), enableSorting: false, cell: (c) => (c.row.original.active ? t('active') : <span className="text-warning">{t('inactive')}</span>) },
    ],
    [t],
  );

  function runBulk(ids: string[], input: Omit<Parameters<typeof unitsApi.bulk>[1], 'ids'>) {
    bulk.mutate(
      { ids, ...input },
      {
        onSuccess: (r) => {
          toast({ title: t('bulk.result', { updated: r.updated, requested: r.requested }), tone: r.updated === r.requested ? 'success' : 'info' });
          setSelection({});
        },
        onError: (e) => {
          if (!blocked.report(e)) toast({ title: message(e), tone: 'danger' });
        },
      },
    );
  }

  const actions = canManage ? (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" onClick={() => setImporting(true)}>
        <FileSpreadsheet className="size-4" aria-hidden />
        {t('import')}
      </Button>
      <Button onClick={() => setAdding(true)}>
        <Plus className="size-4" aria-hidden />
        {t('add')}
      </Button>
    </div>
  ) : undefined;

  const filters = (
    <>
      <Select aria-label={t('filters.type')} className="w-auto" value={typeId} onChange={(e) => resetPage(setTypeId)(e.target.value)}>
        <option value="">{t('filters.allTypes')}</option>
        {(types.data ?? []).map((r) => (
          <option key={r.id} value={r.id}>{r.name}</option>
        ))}
      </Select>
      <Select aria-label={t('filters.category')} className="w-auto" value={category} onChange={(e) => resetPage(setCategory)(e.target.value)}>
        <option value="">{t('filters.allCategories')}</option>
        {UNIT_CATEGORIES.map((c) => (
          <option key={c} value={c}>{t(`categories.${c}`)}</option>
        ))}
      </Select>
      <Select aria-label={t('filters.status')} className="w-auto" value={status} onChange={(e) => resetPage(setStatus)(e.target.value)}>
        <option value="">{t('filters.allStatuses')}</option>
        {UNIT_STATUSES.map((s) => (
          <option key={s} value={s}>{t(`status.${s}`)}</option>
        ))}
      </Select>
      <Select aria-label={t('filters.availability')} className="w-auto" value={availability} onChange={(e) => resetPage(setAvailability)(e.target.value)}>
        <option value="">{t('filters.anyAvailability')}</option>
        <option value="true">{t('filters.activeOnly')}</option>
        <option value="false">{t('filters.inactiveOnly')}</option>
      </Select>
      <SegmentedControl<View>
        aria-label={t('view')}
        value={view}
        onValueChange={setView}
        options={[
          { value: 'table', label: t('viewTable') },
          { value: 'cards', label: t('viewCards') },
        ]}
      />
    </>
  );

  const bulkActions = (ids: string[]) =>
    canManage ? (
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => runBulk(ids, { status: 'vacant_clean' })}>{t('bulk.markClean')}</Button>
        <Button size="sm" variant="outline" onClick={() => runBulk(ids, { status: 'vacant_dirty' })}>{t('bulk.markDirty')}</Button>
        <Button size="sm" variant="outline" onClick={() => runBulk(ids, { active: true })}>{t('bulk.activate')}</Button>
        <Button size="sm" variant="outline" onClick={() => runBulk(ids, { active: false })}>{t('bulk.deactivate')}</Button>
      </div>
    ) : null;

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const selectedIds = Object.keys(selection).filter((id) => selection[id]);

  return (
    <>
      <PageHeader title={t('title')} description={t('description')} actions={actions} />
      <SectionNav
        label={t('tabs.label')}
        items={[
          { href: propertyPath(slug, 'units'), label: t('tabs.units') },
          { href: propertyPath(slug, 'units/types'), label: t('tabs.types') },
        ]}
      />

      {list.isError ? (
        <ErrorState description={t('loadError')} action={<Button variant="secondary" onClick={() => void list.refetch()}>{t('retry')}</Button>} />
      ) : view === 'table' ? (
        <DataTable<UnitRecord>
          columns={columns}
          data={rows}
          getRowId={(r) => r.id}
          loading={list.isPending}
          search={q}
          onSearchChange={resetPage(setQ)}
          searchPlaceholder={t('search')}
          sorting={sorting}
          onSortingChange={(s) => {
            setSorting(s);
            setPage(1);
          }}
          pagination={{ page, pageSize: PAGE_SIZE, total, onPageChange: setPage }}
          filters={filters}
          bulkActions={canManage ? bulkActions : undefined}
          selection={selection}
          onSelectionChange={canManage ? setSelection : undefined}
          onRowClick={(r) => setOpenId(r.id)}
          emptyTitle={noFilters ? t('emptyNone') : t('emptyTitle')}
        />
      ) : (
        <div className="space-y-5">
          <FilterBar search={q} onSearchChange={resetPage(setQ)} searchPlaceholder={t('search')}>{filters}</FilterBar>
          {canManage && selectedIds.length > 0 ? bulkActions(selectedIds) : null}
          {list.isPending ? (
            <div className="grid gap-gutter sm:grid-cols-2 xl:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-72 rounded-card" />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <EmptyState icon={Inbox} title={noFilters ? t('emptyNone') : t('emptyTitle')} />
          ) : (
            <ul className="grid gap-gutter sm:grid-cols-2 xl:grid-cols-4">
              {rows.map((u) => (
                <li key={u.id}>
                  <UnitCard
                    unit={u}
                    selected={Boolean(selection[u.id])}
                    onSelect={
                      canManage
                        ? (v) =>
                            setSelection((s) => {
                              const next = { ...s };
                              if (v) next[u.id] = true;
                              else delete next[u.id];
                              return next;
                            })
                        : undefined
                    }
                    onOpen={() => setOpenId(u.id)}
                  />
                </li>
              ))}
            </ul>
          )}
          {pages > 1 ? (
            <div className="flex items-center justify-end gap-2">
              <Button variant="ghost" size="icon" aria-label={tr('calendar.previous')} disabled={page <= 1} onClick={() => setPage(page - 1)}>
                <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
              </Button>
              <span className="text-small text-muted">{page} / {pages}</span>
              <Button variant="ghost" size="icon" aria-label={tr('calendar.next')} disabled={page >= pages} onClick={() => setPage(page + 1)}>
                <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
              </Button>
            </div>
          ) : null}
        </div>
      )}

      <UnitDrawer propertyId={propertyId} unitId={openId} onClose={() => setOpenId(null)} canManage={canManage} />
      {blocked.dialog}

      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent>
          <DialogTitle>{t('addDialog.title')}</DialogTitle>
          <DialogDescription>{t('addDialog.text')}</DialogDescription>
          <div className="mt-6">
            <AddUnitsForm propertyId={propertyId} typesHref={propertyPath(slug, 'units/types')} onAdded={() => setAdding(false)} />
          </div>
        </DialogContent>
      </Dialog>
      <ImportDialog propertyId={propertyId} kind="units" open={importing} onOpenChange={setImporting} />
    </>
  );
}
