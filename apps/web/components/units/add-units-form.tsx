'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { toast } from '@/components/kit/toast';
import { Button } from '@/components/ui/button';
import { Select, Textarea } from '@/components/ui/input';
import { Field } from '@/components/properties/wizard/field';
import { propertiesApi, usePropertyMutation, useUnitTypes } from '@/lib/api/hooks/properties';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';

/** One unit type, a list of names, one button: the manual way to add units (wizard and units page). */
export function AddUnitsForm({ propertyId, typesHref, onAdded }: { propertyId: string; typesHref?: string; onAdded?: (count: number) => void }) {
  const t = useTranslations('units.addDialog');
  const message = useApiErrorMessage();
  const types = useUnitTypes(propertyId);
  const add = usePropertyMutation((input: { unitTypeId: string; names: string[] }) => propertiesApi.addUnits(propertyId, input));
  const [typeId, setTypeId] = useState('');
  const [names, setNames] = useState('');
  const [bad, setBad] = useState(false);

  const rows = types.data ?? [];
  const chosen = typeId || rows[0]?.id || '';

  if (types.isSuccess && rows.length === 0) {
    return (
      <div className="space-y-3">
        <p className="text-body text-muted">{t('noTypes')}</p>
        {typesHref ? (
          <Button asChild variant="outline" size="sm">
            <Link href={typesHref}>{t('goToTypes')}</Link>
          </Button>
        ) : null}
      </div>
    );
  }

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
          onAdded?.(created.length);
        },
        onError: (e) => {
          setBad(true);
          toast({ title: message(e), tone: 'danger' });
        },
      },
    );
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <Field label={t('type')}>
        {(p) => (
          <Select {...p} value={chosen} onChange={(e) => setTypeId(e.target.value)}>
            {rows.map((r) => (
              <option key={r.id} value={r.id}>{r.name}</option>
            ))}
          </Select>
        )}
      </Field>
      <Field label={t('names')} hint={t('namesHint')} invalid={bad}>
        {(p) => <Textarea {...p} dir="ltr" rows={5} value={names} onChange={(e) => setNames(e.target.value)} />}
      </Field>
      <Button type="submit" loading={add.isPending}>
        {add.isPending ? t('adding') : t('submit')}
      </Button>
    </form>
  );
}
