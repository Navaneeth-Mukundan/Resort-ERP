'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { Trash2 } from 'lucide-react';
import { UNIT_CATEGORIES, aedToFils, formatAed, unitTypeSchema } from '@resort/shared';
import type { PropertyRecord } from '@resort/shared';
import { toast } from '@/components/kit/toast';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { propertiesApi, usePropertyMutation, useUnitTypes } from '@/lib/api/hooks/properties';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { Field } from './field';

export function UnitTypesStep({ property }: { property: PropertyRecord }) {
  const t = useTranslations('properties.wizard.unitTypes');
  const format = useFormatter();
  const message = useApiErrorMessage();
  const types = useUnitTypes(property.id);
  const add = usePropertyMutation((input: Parameters<typeof propertiesApi.addUnitType>[1]) => propertiesApi.addUnitType(property.id, input));
  const remove = usePropertyMutation((id: string) => propertiesApi.removeUnitType(property.id, id));
  const [v, setV] = useState({ name: '', category: 'room', occupancy: '2', rate: '', description: '' });
  const [bad, setBad] = useState<Set<string>>(new Set());
  const set = (key: keyof typeof v) => (e: { target: { value: string } }) => setV((s) => ({ ...s, [key]: e.target.value }));

  function submit(event: FormEvent) {
    event.preventDefault();
    const baseRate = (() => {
      try {
        return v.rate.trim() === '' ? 0 : aedToFils(v.rate);
      } catch {
        return null;
      }
    })();
    if (baseRate === null) return setBad(new Set(['baseRate']));
    const parsed = unitTypeSchema.safeParse({
      name: v.name,
      category: v.category,
      defaultOccupancy: Number(v.occupancy),
      baseRate,
      description: v.description,
    });
    if (!parsed.success) return setBad(new Set(parsed.error.issues.map((i) => String(i.path[0]))));
    setBad(new Set());
    add.mutate(parsed.data, {
      onSuccess: () => setV({ name: '', category: v.category, occupancy: v.occupancy, rate: '', description: '' }),
      onError: (e) => toast({ title: message(e), tone: 'danger' }),
    });
  }

  const rows = types.data ?? [];
  return (
    <div className="space-y-8">
      <p className="text-body text-muted">{t('text')}</p>
      {rows.length === 0 ? (
        <p className="text-small text-muted">{t('empty')}</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center gap-4 rounded-panel bg-surface-2 p-4">
              <div className="min-w-0 flex-1">
                <p className="truncate text-body-strong text-ink">{r.name}</p>
                <p className="text-small text-muted">
                  {t('meta', { category: t(`categories.${r.category}`), count: r.defaultOccupancy, rate: formatAed(r.baseRate) })}
                </p>
              </div>
              <span className="text-small text-muted">{t('unitCount', { count: r.unitCount })}</span>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('remove', { name: r.name })}
                onClick={() =>
                  remove.mutate(r.id, {
                    onSuccess: () => toast({ title: t('removed'), tone: 'success' }),
                    onError: (e) => toast({ title: message(e), tone: 'danger' }),
                  })
                }
              >
                <Trash2 className="size-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={submit} noValidate className="rounded-panel bg-surface-2 p-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('name')} invalid={bad.has('name')}>
            {(p) => <Input {...p} className="bg-surface" value={v.name} onChange={set('name')} autoComplete="off" />}
          </Field>
          <Field label={t('category')} invalid={bad.has('category')}>
            {(p) => (
              <Select {...p} className="bg-surface" value={v.category} onChange={set('category')}>
                {UNIT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{t(`categories.${c}`)}</option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('occupancy')} invalid={bad.has('defaultOccupancy')}>
            {(p) => <Input {...p} className="bg-surface" type="number" min={1} max={20} dir="ltr" value={v.occupancy} onChange={set('occupancy')} />}
          </Field>
          <Field label={t('rate')} invalid={bad.has('baseRate')}>
            {(p) => <Input {...p} className="bg-surface" inputMode="decimal" dir="ltr" value={v.rate} onChange={set('rate')} placeholder={format.number(0)} />}
          </Field>
        </div>
        <Button type="submit" variant="outline" className="mt-4" loading={add.isPending}>
          {add.isPending ? t('adding') : t('add')}
        </Button>
      </form>
    </div>
  );
}
