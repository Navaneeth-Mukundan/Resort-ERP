'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { Plus } from 'lucide-react';
import { formatAed } from '@resort/shared';
import type { GuestRecord } from '@resort/shared';
import type { SortingState } from '@tanstack/react-table';
import { Avatar } from '@/components/kit/avatar';
import { DataTable } from '@/components/kit/data-table';
import type { DataTableColumn } from '@/components/kit/data-table';
import { PageHeader } from '@/components/kit/page-header';
import { toast } from '@/components/kit/toast';
import { SectionNav } from '@/components/units/section-nav';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Select } from '@/components/ui/input';
import { ErrorState } from '@/components/kit/error-state';
import { guestsApi, useDuplicateGroups, useGuestMutation, useGuestsList, useGuestTags } from '@/lib/api/hooks/guests';
import { ApiError } from '@/lib/api/errors';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';
import { formatDay } from '@/lib/dates';
import { propertyPath } from '@/lib/shell/paths';
import { useCountries } from './country';
import { GuestForm } from './guest-form';
import { idExpiryState } from './id-status';
import { useLocale } from 'next-intl';

const PAGE_SIZE = 20;

export function GuestNav({ slug }: { slug: string }) {
  const t = useTranslations('guests.tabs');
  const groups = useDuplicateGroups();
  const count = groups.data?.length ?? 0;
  return (
    <SectionNav
      label={t('label')}
      items={[
        { href: propertyPath(slug, 'guests'), label: t('guests') },
        { href: propertyPath(slug, 'guests/duplicates'), label: count > 0 ? t('duplicatesCount', { count }) : t('duplicates') },
      ]}
    />
  );
}

export function GuestsPage() {
  const t = useTranslations('guests');
  const tid = useTranslations('guests.idStatus');
  const format = useFormatter();
  const locale = useLocale();
  const router = useRouter();
  const message = useApiErrorMessage();
  const { can } = useSession();
  const property = useCurrentProperty();
  const slug = property?.slug ?? '';
  const countries = useCountries();
  const tags = useGuestTags();

  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [sorting, setSorting] = useState<SortingState>([{ id: 'name', desc: false }]);
  const [nationality, setNationality] = useState('');
  const [vip, setVip] = useState('');
  const [repeat, setRepeat] = useState('');
  const [tag, setTag] = useState('');
  const [blacklisted, setBlacklisted] = useState('');
  const [adding, setAdding] = useState(false);
  const [serverFields, setServerFields] = useState<string[]>([]);

  const sortField = sorting[0]?.id === 'name' ? 'lastName' : (sorting[0]?.id ?? 'lastName');
  const list = useGuestsList({
    page,
    pageSize: PAGE_SIZE,
    sort: `${sortField}:${sorting[0]?.desc ? 'desc' : 'asc'}`,
    q,
    filter: { nationality, vip, repeat, tags: tag, blacklisted },
  });
  const create = useGuestMutation((input: Parameters<typeof guestsApi.create>[0]) => guestsApi.create(input));
  const rows = list.data?.data ?? [];
  const total = list.data?.meta.total ?? 0;
  const noFilters = !q && !nationality && !vip && !repeat && !tag && !blacklisted;
  const canManage = can('guests.manage');

  const reset = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPage(1);
  };

  const columns = useMemo<DataTableColumn<GuestRecord>[]>(
    () => [
      {
        id: 'name',
        header: t('columns.guest'),
        meta: { pinned: true },
        cell: (c) => {
          const g = c.row.original;
          return (
            <span className="flex items-center gap-3">
              <Avatar name={`${g.firstName} ${g.lastName}`} size="sm" />
              <span className="min-w-0">
                <span className="block truncate text-body-strong text-ink">{g.firstName} {g.lastName}</span>
                {g.company ? <span className="block truncate text-caption text-muted">{g.company}</span> : null}
              </span>
            </span>
          );
        },
      },
      { id: 'nationality', accessorKey: 'nationality', header: t('columns.nationality'), cell: (c) => countries.name(c.row.original.nationality) || '—' },
      {
        id: 'contact',
        header: t('columns.contact'),
        enableSorting: false,
        cell: (c) => (
          <span className="block">
            <span dir="ltr" className="block tabular-nums">{c.row.original.phone || '—'}</span>
            <span className="block truncate text-caption text-muted">{c.row.original.email}</span>
          </span>
        ),
      },
      {
        id: 'tags',
        header: t('columns.tags'),
        enableSorting: false,
        cell: (c) => (
          <span className="flex flex-wrap gap-1">
            {c.row.original.tags.slice(0, 3).map((x) => (
              <Badge key={x}>{x}</Badge>
            ))}
          </span>
        ),
      },
      { id: 'stayCount', accessorKey: 'stayCount', header: t('columns.stays'), meta: { numeric: true } },
      { id: 'totalSpend', accessorKey: 'totalSpend', header: t('columns.spend'), meta: { numeric: true }, cell: (c) => (c.row.original.totalSpend > 0 ? formatAed(c.row.original.totalSpend) : '—') },
      {
        id: 'idExpiry',
        header: t('columns.idExpiry'),
        enableSorting: false,
        cell: (c) => {
          const state = idExpiryState(c.row.original.idExpiry);
          if (state === 'none') return '—';
          return (
            <span className="inline-flex items-center gap-2 tabular-nums">
              {formatDay(c.row.original.idExpiry, locale)}
              {state === 'expired' ? <Badge tone="danger">{tid('expired')}</Badge> : state === 'soon' ? <Badge tone="warning">{tid('soon')}</Badge> : null}
            </span>
          );
        },
      },
      {
        id: 'status',
        header: t('columns.status'),
        enableSorting: false,
        cell: (c) => {
          const g = c.row.original;
          return (
            <span className="flex flex-wrap gap-1">
              {g.blacklisted ? <Badge tone="danger">{t('badges.blacklisted')}</Badge> : null}
              {g.vip ? <Badge tone="accent">{t('badges.vip')}</Badge> : null}
              {g.stayCount >= 2 ? <Badge tone="lavender">{t('badges.repeat')}</Badge> : null}
            </span>
          );
        },
      },
    ],
    [t, tid, countries, locale],
  );

  const filters = (
    <>
      <Select aria-label={t('filters.nationality')} className="w-auto" value={nationality} onChange={(e) => reset(setNationality)(e.target.value)}>
        <option value="">{t('filters.allNationalities')}</option>
        {countries.all.map((c) => (
          <option key={c.code} value={c.code}>{c.name}</option>
        ))}
      </Select>
      <Select aria-label={t('filters.vip')} className="w-auto" value={vip} onChange={(e) => reset(setVip)(e.target.value)}>
        <option value="">{t('filters.anyVip')}</option>
        <option value="true">{t('filters.vipOnly')}</option>
      </Select>
      <Select aria-label={t('filters.repeat')} className="w-auto" value={repeat} onChange={(e) => reset(setRepeat)(e.target.value)}>
        <option value="">{t('filters.anyRepeat')}</option>
        <option value="true">{t('filters.repeatOnly')}</option>
        <option value="false">{t('filters.firstTime')}</option>
      </Select>
      <Select aria-label={t('filters.tag')} className="w-auto" value={tag} onChange={(e) => reset(setTag)(e.target.value)}>
        <option value="">{t('filters.allTags')}</option>
        {(tags.data ?? []).map((x) => (
          <option key={x} value={x}>{x}</option>
        ))}
      </Select>
      <Select aria-label={t('filters.blacklist')} className="w-auto" value={blacklisted} onChange={(e) => reset(setBlacklisted)(e.target.value)}>
        <option value="">{t('filters.anyBlacklist')}</option>
        <option value="true">{t('filters.blacklistedOnly')}</option>
        <option value="false">{t('filters.notBlacklisted')}</option>
      </Select>
    </>
  );

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('description', { count: format.number(total) })}
        actions={
          canManage ? (
            <Button onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden />
              {t('add')}
            </Button>
          ) : undefined
        }
      />
      <GuestNav slug={slug} />
      {list.isError ? (
        <ErrorState description={t('loadError')} action={<Button variant="secondary" onClick={() => void list.refetch()}>{t('retry')}</Button>} />
      ) : (
        <DataTable<GuestRecord>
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
          onRowClick={(r) => router.push(propertyPath(slug, `guests/${r.id}`))}
          emptyTitle={noFilters ? t('emptyNone') : t('emptyTitle')}
        />
      )}

      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="max-w-3xl">
          <DialogTitle>{t('addDialog.title')}</DialogTitle>
          <DialogDescription>{t('addDialog.text')}</DialogDescription>
          <div className="mt-6">
            <GuestForm
              canSeeIds={can('guests.idDocuments.view')}
              checkDuplicates
              submitLabel={t('addDialog.submit')}
              submitting={create.isPending}
              serverFields={serverFields}
              onCancel={() => setAdding(false)}
              onSubmit={(values) =>
                create.mutate(values, {
                  onSuccess: (g) => {
                    toast({ title: t('addDialog.created', { name: `${g.firstName} ${g.lastName}` }), tone: 'success' });
                    setAdding(false);
                    router.push(propertyPath(slug, `guests/${g.id}`));
                  },
                  onError: (e) => {
                    setServerFields(e instanceof ApiError && e.fields ? Object.keys(e.fields) : []);
                    toast({ title: message(e), tone: 'danger' });
                  },
                })
              }
            />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
