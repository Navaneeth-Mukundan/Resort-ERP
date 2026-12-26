'use client';

import { useMemo } from 'react';
import type { ReactNode } from 'react';
import {
  columnVisibilityFeature,
  rowSelectionFeature,
  rowSortingFeature,
  tableFeatures,
  useTable,
} from '@tanstack/react-table';
import type {
  ColumnDef,
  RowData,
  RowSelectionState,
  SortingState,
  ColumnVisibilityState,
} from '@tanstack/react-table';
import { useTranslations } from 'next-intl';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Columns3, Download, Inbox } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { EmptyState } from './empty-state';
import { FilterBar } from './filter-bar';
import { SegmentedControl } from './segmented-control';
import type { SegmentedOption } from './segmented-control';

const features = tableFeatures({ rowSortingFeature, columnVisibilityFeature, rowSelectionFeature });

/** Column meta keys understood by DataTable. */
declare module '@tanstack/react-table' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TFeatures, TData, TValue> {
    /** Keep this column visible while scrolling horizontally (use on one column). */
    pinned?: boolean;
    /** Right-align (numbers, money). */
    numeric?: boolean;
    /** Label shown on the mobile card list. Defaults to the header text. */
    cardLabel?: string;
  }
}

export type DataTableColumn<TData extends RowData> = ColumnDef<typeof features, TData>;

export interface DataTablePagination {
  page: number; // 1-based
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
}

export interface DataTableView {
  id: string;
  label: string;
}

export interface DataTableProps<TData extends RowData> {
  columns: DataTableColumn<TData>[];
  data: TData[];
  getRowId: (row: TData) => string;
  loading?: boolean;
  /** Server-side search / sort / pagination: the table never sorts or pages locally. */
  search?: string;
  /** Without it the table has no toolbar (search, filters, columns). */
  onSearchChange?: (value: string) => void;
  searchPlaceholder?: string;
  sorting: SortingState;
  onSortingChange: (sorting: SortingState) => void;
  pagination: DataTablePagination;
  /** Filter controls rendered in the FilterBar. */
  filters?: ReactNode;
  /** Saved views (e.g. Arrivals today, In-house). */
  views?: DataTableView[];
  activeView?: string;
  onViewChange?: (id: string) => void;
  onExport?: () => void;
  /** Renders when one or more rows are selected. */
  bulkActions?: (selectedIds: string[]) => ReactNode;
  selection?: RowSelectionState;
  onSelectionChange?: (selection: RowSelectionState) => void;
  columnVisibility?: ColumnVisibilityState;
  onColumnVisibilityChange?: (visibility: ColumnVisibilityState) => void;
  onRowClick?: (row: TData) => void;
  emptyTitle?: string;
  emptyAction?: ReactNode;
  className?: string;
}

const SKELETON_ROWS = 6;

export function DataTable<TData extends RowData>({
  columns,
  data,
  getRowId,
  loading,
  search = '',
  onSearchChange,
  searchPlaceholder,
  sorting,
  onSortingChange,
  pagination,
  filters,
  views,
  activeView,
  onViewChange,
  onExport,
  bulkActions,
  selection = {},
  onSelectionChange,
  columnVisibility = {},
  onColumnVisibilityChange,
  onRowClick,
  emptyTitle,
  emptyAction,
  className,
}: DataTableProps<TData>) {
  const t = useTranslations('kit.dataTable');
  const selectable = Boolean(onSelectionChange);
  const table = useTable({
    features,
    columns,
    data,
    getRowId,
    manualSorting: true,
    state: { sorting, rowSelection: selection, columnVisibility },
    onSortingChange: (updater) =>
      onSortingChange(typeof updater === 'function' ? updater(sorting) : updater),
    onRowSelectionChange: (updater) =>
      onSelectionChange?.(typeof updater === 'function' ? updater(selection) : updater),
    onColumnVisibilityChange: (updater) =>
      onColumnVisibilityChange?.(typeof updater === 'function' ? updater(columnVisibility) : updater),
  });

  const selectedIds = Object.keys(selection).filter((id) => selection[id]);
  const rows = table.getRowModel().rows;
  const pageCount = Math.max(1, Math.ceil(pagination.total / pagination.pageSize));
  const from = pagination.total === 0 ? 0 : (pagination.page - 1) * pagination.pageSize + 1;
  const to = Math.min(pagination.total, pagination.page * pagination.pageSize);
  const viewOptions = useMemo<SegmentedOption<string>[]>(
    () => (views ?? []).map((v) => ({ value: v.id, label: v.label })),
    [views],
  );
  const leafColumns = table.getAllLeafColumns();
  const visibleLeafCount = leafColumns.filter((c) => c.getIsVisible()).length + (selectable ? 1 : 0);

  return (
    <div className={cn('space-y-4', className)}>
      {views && onViewChange && activeView ? (
        <div className="overflow-x-auto">
          <SegmentedControl
            aria-label={t('savedViews')}
            value={activeView}
            onValueChange={onViewChange}
            options={viewOptions}
          />
        </div>
      ) : null}

      {onSearchChange ? (
        <FilterBar
          search={search}
          onSearchChange={onSearchChange}
          searchPlaceholder={searchPlaceholder}
          end={
            <>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="secondary" size="sm">
                    <Columns3 className="size-4" aria-hidden />
                    {t('columns')}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>{t('showColumns')}</DropdownMenuLabel>
                  {leafColumns
                    .filter((c) => c.getCanHide())
                    .map((c) => (
                      <DropdownMenuCheckboxItem
                        key={c.id}
                        checked={c.getIsVisible()}
                        onCheckedChange={(v) => c.toggleVisibility(Boolean(v))}
                        onSelect={(e) => e.preventDefault()}
                      >
                        {typeof c.columnDef.header === 'string' ? c.columnDef.header : c.id}
                      </DropdownMenuCheckboxItem>
                    ))}
                </DropdownMenuContent>
              </DropdownMenu>
              {onExport ? (
                <Button variant="secondary" size="sm" onClick={onExport}>
                  <Download className="size-4" aria-hidden />
                  {t('export')}
                </Button>
              ) : null}
            </>
          }
        >
          {filters}
        </FilterBar>
      ) : null}

      {selectable && selectedIds.length > 0 && bulkActions ? (
        <div className="flex items-center gap-3 rounded-panel bg-surface-2 px-4 py-2 text-small animate-fade-in">
          <span className="text-body-strong text-ink">{t('selected', { count: selectedIds.length })}</span>
          {bulkActions(selectedIds)}
        </div>
      ) : null}

      <div className="overflow-hidden rounded-card bg-surface shadow-card">
        {/* Table: sm and up */}
        <div className="hidden overflow-x-auto sm:block">
          <table className="w-full border-collapse text-start text-small">
            <thead className="bg-surface-2">
              {table.getHeaderGroups().map((group) => (
                <tr key={group.id}>
                  {selectable ? (
                    <th className="w-12 ps-cell-x">
                      <Checkbox
                        aria-label={t('selectAll')}
                        checked={
                          table.getIsAllRowsSelected()
                            ? true
                            : table.getIsSomeRowsSelected()
                              ? 'indeterminate'
                              : false
                        }
                        onCheckedChange={(v) => table.toggleAllRowsSelected(Boolean(v))}
                      />
                    </th>
                  ) : null}
                  {group.headers.map((header) => {
                    const col = header.column;
                    const sorted = col.getIsSorted();
                    const meta = col.columnDef.meta;
                    return (
                      <th
                        key={header.id}
                        aria-sort={sorted ? (sorted === 'asc' ? 'ascending' : 'descending') : undefined}
                        className={cn(
                          'h-11 px-cell-x text-start text-caption text-muted',
                          meta?.numeric && 'text-end',
                          meta?.pinned && 'sticky start-0 z-sticky bg-surface-2',
                        )}
                      >
                        {header.isPlaceholder ? null : col.getCanSort() ? (
                          <button
                            type="button"
                            onClick={col.getToggleSortingHandler()}
                            className="inline-flex items-center gap-1.5 hover:text-ink"
                          >
                            <table.FlexRender header={header} />
                            {sorted === 'asc' ? (
                              <ArrowUp className="size-3.5 text-accent-text" aria-hidden />
                            ) : sorted === 'desc' ? (
                              <ArrowDown className="size-3.5 text-accent-text" aria-hidden />
                            ) : (
                              <ArrowUpDown className="size-3.5 text-faint" aria-hidden />
                            )}
                          </button>
                        ) : (
                          <table.FlexRender header={header} />
                        )}
                      </th>
                    );
                  })}
                </tr>
              ))}
            </thead>
            <tbody>
              {loading
                ? Array.from({ length: SKELETON_ROWS }, (_, i) => (
                    <tr key={i} className="h-row border-t border-default">
                      {Array.from({ length: visibleLeafCount }, (_, j) => (
                        <td key={j} className="px-cell-x">
                          <Skeleton className="h-4 w-full max-w-40" />
                        </td>
                      ))}
                    </tr>
                  ))
                : rows.map((row) => (
                    <tr
                      key={row.id}
                      onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                      data-selected={row.getIsSelected() || undefined}
                      className={cn(
                        'group/row h-row border-t border-default transition-colors duration-fast ease-standard hover:bg-surface-2 data-[selected]:bg-surface-3',
                        onRowClick && 'cursor-pointer',
                      )}
                    >
                      {selectable ? (
                        <td className="w-12 ps-cell-x" onClick={(e) => e.stopPropagation()}>
                          <Checkbox
                            aria-label={t('selectRow')}
                            checked={row.getIsSelected()}
                            onCheckedChange={(v) => row.toggleSelected(Boolean(v))}
                          />
                        </td>
                      ) : null}
                      {row.getVisibleCells().map((cell) => {
                        const meta = cell.column.columnDef.meta;
                        return (
                          <td
                            key={cell.id}
                            className={cn(
                              'px-cell-x text-ink',
                              meta?.numeric && 'text-end tabular-nums',
                              meta?.pinned &&
                                'sticky start-0 z-sticky bg-surface group-hover/row:bg-surface-2 group-data-[selected]/row:bg-surface-3',
                            )}
                          >
                            <table.FlexRender cell={cell} />
                          </td>
                        );
                      })}
                    </tr>
                  ))}
            </tbody>
          </table>
        </div>

        {/* Card list: below sm */}
        <ul className="divide-y divide-default sm:hidden">
          {loading
            ? Array.from({ length: 3 }, (_, i) => (
                <li key={i} className="space-y-2 p-4">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-4 w-1/2" />
                </li>
              ))
            : rows.map((row) => (
                <li
                  key={row.id}
                  onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                  className={cn('space-y-2 p-4', onRowClick && 'cursor-pointer active:bg-surface-2')}
                >
                  {row.getVisibleCells().map((cell) => {
                    const def = cell.column.columnDef;
                    const label = def.meta?.cardLabel ?? (typeof def.header === 'string' ? def.header : cell.column.id);
                    return (
                      <div key={cell.id} className="flex items-baseline justify-between gap-4">
                        <span className="text-caption text-faint">{label}</span>
                        <span className="text-end text-small text-ink">
                          <table.FlexRender cell={cell} />
                        </span>
                      </div>
                    );
                  })}
                </li>
              ))}
        </ul>

        {!loading && rows.length === 0 ? (
          <EmptyState icon={Inbox} title={emptyTitle ?? t('empty')} action={emptyAction} />
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-default px-cell-x py-3">
          <p className="text-small text-muted tabular-nums">
            {t('range', { from, to, total: pagination.total })}
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="icon"
              className="size-8"
              aria-label={t('previous')}
              disabled={pagination.page <= 1}
              onClick={() => pagination.onPageChange(pagination.page - 1)}
            >
              <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
            </Button>
            <span className="text-small text-muted tabular-nums">
              {t('page', { page: pagination.page, pages: pageCount })}
            </span>
            <Button
              variant="secondary"
              size="icon"
              className="size-8"
              aria-label={t('next')}
              disabled={pagination.page >= pageCount}
              onClick={() => pagination.onPageChange(pagination.page + 1)}
            >
              <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
