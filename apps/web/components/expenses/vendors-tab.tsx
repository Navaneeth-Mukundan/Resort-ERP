'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Pencil, Plus, Store } from 'lucide-react';
import type { VendorRecord } from '@resort/shared';
import { EmptyState } from '@/components/kit/empty-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useExpenseCategories, useVendors } from '@/lib/api/hooks/expenses';
import { useSession } from '@/lib/auth/session';
import { LoadError } from './parts';
import { VendorDialog } from './vendor-dialog';

export function VendorsTab({ propertyId }: { propertyId: string }) {
  const t = useTranslations('expenses.vendors');
  const canEdit = useSession().can('expenses.approve');
  const list = useVendors(propertyId);
  const categories = useExpenseCategories(propertyId).data ?? [];
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<VendorRecord | 'new' | null>(null);
  if (list.isPending) return <Skeleton className="h-96 w-full" />;
  if (list.isError) return <LoadError onRetry={() => void list.refetch()} />;
  const words = q.trim().toLowerCase();
  const rows = list.data.filter((v) => [v.name, v.trn, v.contactName, v.email, v.phone].some((x) => x.toLowerCase().includes(words)));
  const head = 'py-2 pe-4 text-start font-normal';
  const cell = 'py-4 pe-4 align-top';
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Input type="search" className="max-w-xs" aria-label={t('search')} placeholder={t('search')} value={q} onChange={(e) => setQ(e.target.value)} />
        {canEdit ? <Button variant="secondary" onClick={() => setEditing('new')}><Plus className="size-4" aria-hidden />{t('add')}</Button> : null}
      </div>
      {rows.length === 0 ? (
        <EmptyState icon={Store} title={words ? t('noMatch') : t('none')} />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-small">
            <thead>
              <tr className="text-caption text-muted">
                {(['name', 'category', 'contact', 'bank'] as const).map((k) => <th key={k} scope="col" className={head}>{t(k)}</th>)}
                {canEdit ? <th className="py-2"><span className="sr-only">{t('actions')}</span></th> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((v) => (
                <tr key={v.id} className="border-t border-default">
                  <th scope="row" className={`${cell} text-start font-normal`}>
                    <span className="flex flex-wrap items-center gap-2 text-body-strong text-ink">{v.name}{v.active ? null : <Badge>{t('off')}</Badge>}</span>
                    {v.trn ? <span className="block tabular-nums text-muted">{t('trn', { trn: v.trn })}</span> : null}
                  </th>
                  <td className={`${cell} text-ink`}>{categories.find((c) => c.id === v.categoryId)?.name}</td>
                  <td className={`${cell} text-ink`}>
                    {v.contactName}
                    {v.phone ? <a href={`tel:${v.phone}`} dir="ltr" className="block text-muted hover:underline">{v.phone}</a> : null}
                    {v.email ? <a href={`mailto:${v.email}`} dir="ltr" className="block text-muted hover:underline">{v.email}</a> : null}
                  </td>
                  <td className={`${cell} text-ink`}>
                    {v.bankName}
                    {v.iban ? <span dir="ltr" className="block tabular-nums text-muted">{v.iban.replace(/(.{4})(?=.)/g, '$1 ')}</span> : null}
                  </td>
                  {canEdit ? <td className="py-4 text-end align-top"><Button variant="ghost" size="icon" aria-label={t('edit', { name: v.name })} onClick={() => setEditing(v)}><Pencil className="size-4" aria-hidden /></Button></td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing ? <VendorDialog propertyId={propertyId} {...(editing === 'new' ? {} : { vendor: editing })} onClose={() => setEditing(null)} /> : null}
    </Card>
  );
}
