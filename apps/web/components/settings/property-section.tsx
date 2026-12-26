'use client';

import { useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import type { PropertyRecord, UpdatePropertyInput } from '@resort/shared';
import { ErrorState } from '@/components/kit/error-state';
import { PageHeader } from '@/components/kit/page-header';
import { toast } from '@/components/kit/toast';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { isApiError } from '@/lib/api/errors';
import { propertiesApi, useProperty, usePropertyMutation } from '@/lib/api/hooks/properties';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';
import { propertyPath } from '@/lib/shell/paths';

export interface PropertyFormProps {
  property: PropertyRecord;
  formId: string;
  onSave: (patch: UpdatePropertyInput) => Promise<boolean>;
  invalid: Set<string>;
}

const FORM_ID = 'property-settings';

function Loaded({ property, saves, children }: { property: PropertyRecord; saves: boolean; children: (props: PropertyFormProps) => ReactNode }) {
  const t = useTranslations('settings.property');
  const message = useApiErrorMessage();
  const { can, refresh } = useSession();
  const canEdit = can('properties.manage');
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  const update = usePropertyMutation((patch: UpdatePropertyInput) => propertiesApi.update(property.id, patch));

  async function onSave(patch: UpdatePropertyInput): Promise<boolean> {
    try {
      const saved = await update.mutateAsync(patch);
      setInvalid(new Set());
      toast({ title: t('saved'), tone: 'success' });
      // The address of every page of the property starts with its slug, so the old one leads nowhere now.
      if (saved.slug !== property.slug) window.location.assign(propertyPath(saved.slug, 'settings/details'));
      else await refresh();
      return true;
    } catch (e) {
      if (isApiError(e) && e.fields) setInvalid(new Set(Object.keys(e.fields)));
      toast({ title: isApiError(e) && e.code === 'conflict' ? t('conflict') : message(e), tone: 'danger' });
      return false;
    }
  }

  return (
    <Card className="space-y-6">
      <fieldset disabled={!canEdit} className="min-w-0">{children({ property, formId: FORM_ID, onSave, invalid })}</fieldset>
      {!canEdit ? <p className="text-small text-muted">{t('readOnly')}</p> : saves ? (
        <div className="flex justify-end">
          <Button type="submit" form={FORM_ID} loading={update.isPending}>{t('save')}</Button>
        </div>
      ) : null}
    </Card>
  );
}

/** A settings page about the property record: it loads it, and saves what the form inside hands over. */
export function PropertySection({ title, description, saves = true, children }: { title: string; description: string; saves?: boolean; children: (props: PropertyFormProps) => ReactNode }) {
  const t = useTranslations('settings.property');
  const property = useProperty(useCurrentProperty()?.id);
  return (
    <>
      <PageHeader title={title} description={description} />
      {property.data ? <Loaded key={property.data.id} property={property.data} saves={saves}>{children}</Loaded> : property.isError ? <ErrorState description={t('loadError')} action={<Button variant="secondary" onClick={() => void property.refetch()}>{t('retry')}</Button>} /> : <Skeleton className="h-96 w-full rounded-card" />}
    </>
  );
}
