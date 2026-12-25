'use client';

import { useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { Layers, Pencil, Plus, Trash2 } from 'lucide-react';
import { UNIT_CATEGORIES, aedToFils, filsToAedInput, formatAed, unitTypeSchema } from '@resort/shared';
import type { UnitTypeRecord } from '@resort/shared';
import { ConfirmDialog } from '@/components/kit/confirm-dialog';
import { EmptyState } from '@/components/kit/empty-state';
import { ErrorState } from '@/components/kit/error-state';
import { PageHeader } from '@/components/kit/page-header';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { propertiesApi, usePropertyMutation, useUnitTypes } from '@/lib/api/hooks/properties';
import { unitsApi } from '@/lib/api/hooks/units';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';
import { propertyPath } from '@/lib/shell/paths';
import { SectionNav } from './section-nav';
import { useCurrentProperty } from './use-current-property';

export function UnitTypesPage() {
  const t = useTranslations('units.typesPage');
  const tu = useTranslations('units');
  const message = useApiErrorMessage();
  const { can } = useSession();
  const property = useCurrentProperty();
  const propertyId = property?.id ?? '';
  const slug = property?.slug ?? '';
  const canManage = can('units.manage');
  const types = useUnitTypes(propertyId);
  const [editing, setEditing] = useState<UnitTypeRecord | 'new' | null>(null);
  const [toDelete, setToDelete] = useState<UnitTypeRecord | null>(null);
  const remove = usePropertyMutation((id: string) => propertiesApi.removeUnitType(propertyId, id));
  const rows = types.data ?? [];

  return (
    <>
      <PageHeader
        title={tu('title')}
        description={tu('description')}
        actions={
          canManage ? (
            <Button onClick={() => setEditing('new')}>
              <Plus className="size-4" aria-hidden />
              {t('add')}
            </Button>
          ) : undefined
        }
      />
      <SectionNav
        label={tu('tabs.label')}
        items={[
          { href: propertyPath(slug, 'units'), label: tu('tabs.units') },
          { href: propertyPath(slug, 'units/types'), label: tu('tabs.types') },
        ]}
      />
      {types.isError ? (
        <ErrorState description={tu('loadError')} action={<Button variant="secondary" onClick={() => void types.refetch()}>{tu('retry')}</Button>} />
      ) : types.isPending ? (
        <div className="grid gap-gutter sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-44 rounded-card" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <EmptyState icon={Layers} title={t('empty')} />
      ) : (
        <ul className="grid gap-gutter sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-col gap-4 rounded-card bg-surface p-6 shadow-card">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-h2 text-ink">{r.name}</p>
                  <p className="text-small text-muted">{t('meta', { category: tu(`categories.${r.category}`), count: r.defaultOccupancy })}</p>
                </div>
                {canManage ? (
                  <div className="flex">
                    <Button variant="ghost" size="icon" aria-label={`${t('edit')}: ${r.name}`} onClick={() => setEditing(r)}>
                      <Pencil className="size-4" aria-hidden />
                    </Button>
                    <Button variant="ghost" size="icon" aria-label={`${t('delete')}: ${r.name}`} onClick={() => setToDelete(r)}>
                      <Trash2 className="size-4" aria-hidden />
                    </Button>
                  </div>
                ) : null}
              </div>
              {r.description ? <p className="line-clamp-2 text-small text-muted">{r.description}</p> : null}
              <p className="mt-auto flex items-baseline justify-between gap-3 border-t border-default pt-4 text-small">
                <span className="text-muted">{t('units', { count: r.unitCount })}</span>
                <span className="text-body-strong text-ink">{t('rateLine', { rate: formatAed(r.baseRate) })}</span>
              </p>
            </li>
          ))}
        </ul>
      )}

      <TypeDialog propertyId={propertyId} editing={editing} onClose={() => setEditing(null)} />
      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(open) => !open && setToDelete(null)}
        title={t('deleteTitle', { name: toDelete?.name ?? '' })}
        description={t('deleteText')}
        confirmLabel={t('deleteConfirm')}
        loading={remove.isPending}
        onConfirm={() =>
          toDelete &&
          remove.mutate(toDelete.id, {
            onSuccess: () => {
              toast({ title: t('deleted'), tone: 'success' });
              setToDelete(null);
            },
            onError: (e) => {
              toast({ title: message(e), tone: 'danger' });
              setToDelete(null);
            },
          })
        }
      />
    </>
  );
}

function TypeDialog({ propertyId, editing, onClose }: { propertyId: string; editing: UnitTypeRecord | 'new' | null; onClose: () => void }) {
  return (
    <Dialog open={editing !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>{editing !== null ? <TypeForm key={editing === 'new' ? 'new' : editing.id} propertyId={propertyId} editing={editing} onClose={onClose} /> : null}</DialogContent>
    </Dialog>
  );
}

function TypeForm({ propertyId, editing, onClose }: { propertyId: string; editing: UnitTypeRecord | 'new'; onClose: () => void }) {
  const t = useTranslations('units.typesPage');
  const tu = useTranslations('units');
  const format = useFormatter();
  const message = useApiErrorMessage();
  const existing = editing === 'new' ? null : editing;
  const [v, setV] = useState({
    name: existing?.name ?? '',
    category: existing?.category ?? 'room',
    occupancy: String(existing?.defaultOccupancy ?? 2),
    rate: existing ? filsToAedInput(existing.baseRate) : '',
    description: existing?.description ?? '',
  });
  const [bad, setBad] = useState<Set<string>>(new Set());
  const set = (key: keyof typeof v) => (e: { target: { value: string } }) => setV((s) => ({ ...s, [key]: e.target.value }));
  const save = usePropertyMutation((input: Parameters<typeof propertiesApi.addUnitType>[1]) =>
    existing ? unitsApi.updateType(propertyId, existing.id, input) : propertiesApi.addUnitType(propertyId, input),
  );

  function submit() {
    let baseRate: number | null;
    try {
      baseRate = v.rate.trim() === '' ? 0 : aedToFils(v.rate);
    } catch {
      baseRate = null;
    }
    if (baseRate === null) return setBad(new Set(['baseRate']));
    const parsed = unitTypeSchema.safeParse({ name: v.name, category: v.category, defaultOccupancy: Number(v.occupancy), baseRate, description: v.description });
    if (!parsed.success) return setBad(new Set(parsed.error.issues.map((i) => String(i.path[0]))));
    setBad(new Set());
    save.mutate(parsed.data, {
      onSuccess: () => {
        toast({ title: existing ? t('saved') : t('created'), tone: 'success' });
        onClose();
      },
      onError: (e) => toast({ title: message(e), tone: 'danger' }),
    });
  }

  return (
    <>
      <DialogTitle>{existing ? t('edit') : t('add')}</DialogTitle>
      <DialogDescription className="sr-only">{t('edit')}</DialogDescription>
      <form
        noValidate
        className="mt-6 space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field label={t('name')} invalid={bad.has('name')}>
          {(p) => <Input {...p} value={v.name} onChange={set('name')} autoComplete="off" />}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('category')} invalid={bad.has('category')}>
            {(p) => (
              <Select {...p} value={v.category} onChange={set('category')}>
                {UNIT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{tu(`categories.${c}`)}</option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('occupancy')} invalid={bad.has('defaultOccupancy')}>
            {(p) => <Input {...p} type="number" min={1} max={20} dir="ltr" value={v.occupancy} onChange={set('occupancy')} />}
          </Field>
        </div>
        <Field label={t('rate')} invalid={bad.has('baseRate')}>
          {(p) => <Input {...p} inputMode="decimal" dir="ltr" value={v.rate} onChange={set('rate')} placeholder={format.number(0)} />}
        </Field>
        <Field label={t('description')} invalid={bad.has('description')}>
          {(p) => <Textarea {...p} rows={3} value={v.description} onChange={set('description')} />}
        </Field>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>{t('cancel')}</Button>
          <Button type="submit" loading={save.isPending}>{save.isPending ? t('saving') : t('save')}</Button>
        </DialogFooter>
      </form>
    </>
  );
}
