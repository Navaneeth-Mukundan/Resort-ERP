'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { PROPERTY_TYPES, createPropertySchema } from '@resort/shared';
import type { PropertyRecord } from '@resort/shared';
import { PageHeader } from '@/components/kit/page-header';
import { toast } from '@/components/kit/toast';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { propertiesApi, usePropertyMutation } from '@/lib/api/hooks/properties';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';
import { PROPERTIES_PATH, setupPath } from '@/lib/shell/paths';
import { Redirect } from '../redirect';
import { Field } from './field';

/** First screen of the wizard: a name and a type create the draft, then the steps begin. */
export function StartForm() {
  const t = useTranslations('properties.wizard');
  const tt = useTranslations('properties.wizard.types');
  const router = useRouter();
  const message = useApiErrorMessage();
  const { can, refresh } = useSession();
  const [name, setName] = useState('');
  const [type, setType] = useState<PropertyRecord['type']>('resort');
  const [bad, setBad] = useState(false);
  const create = usePropertyMutation((input: { name: string; type: PropertyRecord['type'] }) => propertiesApi.create(input));

  if (!can('properties.manage')) return <Redirect to={PROPERTIES_PATH} />;

  function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = createPropertySchema.safeParse({ name, type });
    if (!parsed.success) return setBad(true);
    setBad(false);
    create.mutate(parsed.data, {
      onSuccess: async (draft) => {
        await refresh();
        router.replace(setupPath(draft.id));
      },
      onError: (e) => toast({ title: message(e), tone: 'danger' }),
    });
  }

  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <Card className="max-w-xl">
        <h2 className="text-h1 text-ink">{t('start.title')}</h2>
        <p className="mt-1 text-body text-muted">{t('start.text')}</p>
        <form onSubmit={submit} noValidate className="mt-6 space-y-6">
          <Field label={t('start.name')} invalid={bad}>
            {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" autoFocus />}
          </Field>
          <Field label={t('start.type')}>
            {(p) => (
              <Select {...p} value={type} onChange={(e) => setType(e.target.value as PropertyRecord['type'])}>
                {PROPERTY_TYPES.map((x) => (
                  <option key={x} value={x}>{tt(x)}</option>
                ))}
              </Select>
            )}
          </Field>
          <div className="flex gap-2">
            <Button type="submit" loading={create.isPending}>
              {create.isPending ? t('start.creating') : t('start.create')}
            </Button>
            <Button type="button" variant="ghost" onClick={() => router.push(PROPERTIES_PATH)}>
              {t('cancel')}
            </Button>
          </div>
        </form>
      </Card>
    </>
  );
}
