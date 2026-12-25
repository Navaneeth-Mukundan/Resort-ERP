'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import type { PropertyRecord } from '@resort/shared';
import { toast } from '@/components/kit/toast';
import { Button } from '@/components/ui/button';
import { Select, Textarea } from '@/components/ui/input';
import { propertiesApi, usePropertyMutation, useUnitTypes, useUnits } from '@/lib/api/hooks/properties';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { Field } from './field';

export function UnitsStep({ property }: { property: PropertyRecord }) {
  const t = useTranslations('properties.wizard.units');
  const message = useApiErrorMessage();
  const types = useUnitTypes(property.id);
  const units = useUnits(property.id);
  const add = usePropertyMutation((input: { unitTypeId: string; names: string[] }) => propertiesApi.addUnits(property.id, input));
  const remove = usePropertyMutation((id: string) => propertiesApi.removeUnit(property.id, id));
  const [typeId, setTypeId] = useState('');
  const [names, setNames] = useState('');
  const [bad, setBad] = useState(false);

  const typeRows = types.data ?? [];
  const chosen = typeId || typeRows[0]?.id || '';
  const typeName = new Map(typeRows.map((r) => [r.id, r.name]));

  function submit(event: FormEvent) {
    event.preventDefault();
    const list = names.split(/[\n,]+/).map((n) => n.trim()).filter(Boolean);
    if (!chosen || list.length === 0) return setBad(true);
    setBad(false);
    add.mutate(
      { unitTypeId: chosen, names: list },
      {
        onSuccess: (created) => {
          setNames('');
          toast({ title: t('added', { count: created.length }), tone: 'success' });
        },
        onError: (e) => {
          setBad(true);
          toast({ title: message(e), tone: 'danger' });
        },
      },
    );
  }

  if (types.isSuccess && typeRows.length === 0) return <p className="text-body text-muted">{t('noTypes')}</p>;

  const rows = units.data ?? [];
  return (
    <div className="space-y-8">
      <p className="text-body text-muted">{t('text')}</p>
      <form onSubmit={submit} noValidate className="space-y-4">
        <Field label={t('type')}>
          {(p) => (
            <Select {...p} value={chosen} onChange={(e) => setTypeId(e.target.value)}>
              {typeRows.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t('names')} hint={t('namesHint')} invalid={bad}>
          {(p) => <Textarea {...p} dir="ltr" rows={5} value={names} onChange={(e) => setNames(e.target.value)} />}
        </Field>
        <Button type="submit" variant="outline" loading={add.isPending}>
          {add.isPending ? t('adding') : t('add')}
        </Button>
      </form>
      {rows.length === 0 ? (
        <p className="text-small text-muted">{t('empty')}</p>
      ) : (
        <section aria-label={t('listTitle', { count: rows.length })}>
          <h3 className="mb-3 text-h2 text-ink">{t('listTitle', { count: rows.length })}</h3>
          <ul className="flex flex-wrap gap-2">
            {rows.map((u) => (
              <li key={u.id} className="flex items-center gap-1 rounded-full bg-surface-2 py-1 pe-1 ps-4 text-small text-ink">
                <span>{t('chip', { name: u.name, type: typeName.get(u.unitTypeId) ?? '' })}</span>
                <button
                  type="button"
                  aria-label={t('remove', { name: u.name })}
                  onClick={() =>
                    remove.mutate(u.id, { onError: (e) => toast({ title: message(e), tone: 'danger' }) })
                  }
                  className="rounded-full p-1.5 text-faint hover:bg-surface-3 hover:text-ink"
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
