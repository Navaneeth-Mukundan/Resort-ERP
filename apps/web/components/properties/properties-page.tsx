'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Building2, Plus } from 'lucide-react';
import type { PropertyRecord } from '@resort/shared';
import { ConfirmDialog } from '@/components/kit/confirm-dialog';
import { EmptyState } from '@/components/kit/empty-state';
import { ErrorState } from '@/components/kit/error-state';
import { PageHeader } from '@/components/kit/page-header';
import { toast } from '@/components/kit/toast';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { propertiesApi, useOverview, useProperties, usePropertyMutation, usePropertyStats } from '@/lib/api/hooks/properties';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';
import { NEW_PROPERTY_PATH } from '@/lib/shell/paths';
import { OverviewSection } from './overview-section';
import { PropertyCard } from './property-card';

/** The picker: "All properties" overview for owners and managers, then one card per property. */
export function PropertiesPage() {
  const t = useTranslations('properties');
  const tc = useTranslations('properties.card');
  const message = useApiErrorMessage();
  const { can, refresh } = useSession();
  const canManage = can('properties.manage');
  const showOverview = can('reports.financial.view');
  const list = useProperties();
  const stats = usePropertyStats();
  const overview = useOverview(showOverview);
  const [toDelete, setToDelete] = useState<PropertyRecord | null>(null);
  const remove = usePropertyMutation((id: string) => propertiesApi.remove(id));

  const addButton = canManage ? (
    <Button asChild>
      <Link href={NEW_PROPERTY_PATH}>
        <Plus className="size-4" aria-hidden />
        {t('addProperty')}
      </Link>
    </Button>
  ) : undefined;

  const rows = list.data ?? [];
  const statsById = new Map((stats.data ?? []).map((s) => [s.propertyId, s]));

  return (
    <>
      <PageHeader title={t('title')} description={t('description')} actions={addButton} />
      {list.isError ? (
        <ErrorState
          description={t('loadError')}
          action={<Button variant="secondary" onClick={() => void list.refetch()}>{t('retry')}</Button>}
        />
      ) : list.isPending ? (
        <div className="grid gap-gutter sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-80 rounded-card" />
          ))}
        </div>
      ) : (
        <div className="space-y-gutter">
          {showOverview && rows.some((p) => p.status === 'active') ? <OverviewSection data={overview.data} loading={overview.isPending} /> : null}
          {rows.length === 0 ? (
            <EmptyState
              icon={Building2}
              title={canManage ? t('emptyTitle') : t('emptyStaff')}
              action={
                canManage ? (
                  <Button asChild>
                    <Link href={NEW_PROPERTY_PATH}>{t('emptyOwnerAction')}</Link>
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <ul className="grid gap-gutter sm:grid-cols-2 xl:grid-cols-3">
              {rows.map((p) => (
                <li key={p.id} className="flex">
                  <div className="flex w-full flex-col">
                    <PropertyCard property={p} stats={statsById.get(p.id)} statsFailed={stats.isError} canManage={canManage} onDeleteDraft={setToDelete} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(open) => !open && setToDelete(null)}
        title={tc('deleteTitle')}
        description={tc('deleteText', { name: toDelete?.name ?? '' })}
        confirmLabel={tc('deleteDraft')}
        danger
        loading={remove.isPending}
        onConfirm={() => {
          if (!toDelete) return;
          remove.mutate(toDelete.id, {
            onSuccess: async () => {
              setToDelete(null);
              await refresh();
              toast({ title: tc('deleted'), tone: 'success' });
            },
            onError: (e) => toast({ title: message(e), tone: 'danger' }),
          });
        }}
      />
    </>
  );
}
