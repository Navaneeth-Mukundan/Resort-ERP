'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { CopyCheck } from 'lucide-react';
import type { DuplicateGroup } from '@resort/shared';
import { EmptyState } from '@/components/kit/empty-state';
import { ErrorState } from '@/components/kit/error-state';
import { PageHeader } from '@/components/kit/page-header';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useDuplicateGroups } from '@/lib/api/hooks/guests';
import { useSession } from '@/lib/auth/session';
import { propertyPath } from '@/lib/shell/paths';
import { GuestNav } from './guests-page';
import { MergeDialog } from './merge-dialog';

export function DuplicatesPage() {
  const t = useTranslations('guests.duplicates');
  const tr = useTranslations('guests.reasons');
  const router = useRouter();
  const { can } = useSession();
  const property = useCurrentProperty();
  const slug = property?.slug ?? '';
  const groups = useDuplicateGroups();
  const [merging, setMerging] = useState<DuplicateGroup | null>(null);
  const canManage = can('guests.manage');

  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <GuestNav slug={slug} />
      {groups.isError ? (
        <ErrorState description={t('loadError')} action={<Button variant="secondary" onClick={() => void groups.refetch()}>{t('retry')}</Button>} />
      ) : groups.isPending ? (
        <Skeleton className="h-48 rounded-card" />
      ) : (groups.data ?? []).length === 0 ? (
        <EmptyState icon={CopyCheck} title={t('empty')} />
      ) : (
        <ul className="space-y-gutter">
          {(groups.data ?? []).map((g) => (
            <li key={`${g.reason}-${g.value}`} className="space-y-4 rounded-card bg-surface p-6 shadow-card">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-body-strong text-ink">{t('sharedValue', { reason: tr(g.reason), value: g.value })}</p>
                {canManage ? <Button variant="outline" onClick={() => setMerging(g)}>{t('review')}</Button> : null}
              </div>
              <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {g.guests.map((x) => (
                  <li key={x.id} className="rounded-panel bg-surface-2 p-4">
                    <button type="button" onClick={() => router.push(propertyPath(slug, `guests/${x.id}`))} className="block text-start text-body-strong text-ink underline-offset-4 hover:underline">
                      {x.firstName} {x.lastName}
                    </button>
                    <p dir="ltr" className="text-small text-muted">{x.phone || '—'}</p>
                    <p className="truncate text-small text-muted">{x.email || '—'}</p>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      <MergeDialog
        guests={merging?.guests ?? []}
        open={merging !== null}
        onOpenChange={(open) => !open && setMerging(null)}
        onMerged={() => setMerging(null)}
      />
    </>
  );
}
