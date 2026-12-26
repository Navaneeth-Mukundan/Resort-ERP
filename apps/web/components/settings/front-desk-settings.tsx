'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { STAY_FEE_MODES } from '@resort/shared';
import type { PropertyRecord, StayFee } from '@resort/shared';
import { parseAed, parsePercent } from '@/components/bookings/aed';
import { ErrorState } from '@/components/kit/error-state';
import { PageHeader } from '@/components/kit/page-header';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { propertiesApi, useProperty, usePropertyMutation } from '@/lib/api/hooks/properties';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';

interface FeeDraft {
  mode: StayFee['mode'];
  value: string;
}

const draftOf = (fee: StayFee): FeeDraft => ({ mode: fee.mode, value: fee.mode === 'fixed' ? (fee.value / 100).toFixed(2) : String(fee.value / 100) });

/** The fee as typed, or null when it is not an amount (or more than one night). */
function feeOf(d: FeeDraft): StayFee | null {
  const value = d.mode === 'fixed' ? parseAed(d.value) : parsePercent(d.value || '0');
  return value === null || (d.mode === 'percent_of_night' && value > 10_000) ? null : { mode: d.mode, value };
}

function FeeFields({ title, text, draft, onChange, disabled }: { title: string; text: string; draft: FeeDraft; onChange: (d: FeeDraft) => void; disabled: boolean }) {
  const t = useTranslations('settings.frontDesk');
  return (
    <Card className="space-y-4">
      <div>
        <CardTitle>{title}</CardTitle>
        <p className="mt-1 text-small text-muted">{text}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('mode')}>
          {(p) => (
            <Select {...p} value={draft.mode} disabled={disabled} onChange={(e) => onChange({ mode: e.target.value as StayFee['mode'], value: '' })}>
              {STAY_FEE_MODES.map((m) => <option key={m} value={m}>{t(`modes.${m}`)}</option>)}
            </Select>
          )}
        </Field>
        <Field label={draft.mode === 'fixed' ? t('amount') : t('percent')} hint={t('zeroHint')} invalid={feeOf(draft) === null}>
          {(p) => <Input {...p} dir="ltr" inputMode="decimal" value={draft.value} disabled={disabled} onChange={(e) => onChange({ ...draft, value: e.target.value })} />}
        </Field>
      </div>
    </Card>
  );
}

function SettingsForm({ property }: { property: PropertyRecord }) {
  const t = useTranslations('settings.frontDesk');
  const message = useApiErrorMessage();
  const canEdit = useSession().can('properties.manage');
  const [early, setEarly] = useState(draftOf(property.earlyCheckInFee));
  const [late, setLate] = useState(draftOf(property.lateCheckOutFee));
  const earlyCheckInFee = feeOf(early);
  const lateCheckOutFee = feeOf(late);
  const save = usePropertyMutation(() => propertiesApi.update(property.id, { earlyCheckInFee: earlyCheckInFee!, lateCheckOutFee: lateCheckOutFee! }));
  return (
    <div className="space-y-6">
      <div className="grid gap-6 xl:grid-cols-2">
        <FeeFields title={t('early')} text={t('earlyText', { time: property.checkInTime })} draft={early} onChange={setEarly} disabled={!canEdit} />
        <FeeFields title={t('late')} text={t('lateText', { time: property.checkOutTime })} draft={late} onChange={setLate} disabled={!canEdit} />
      </div>
      {canEdit ? (
        <div className="flex justify-end">
          <Button
            disabled={!earlyCheckInFee || !lateCheckOutFee || save.isPending}
            loading={save.isPending}
            onClick={() => save.mutate(undefined, { onSuccess: () => toast({ title: t('saved'), tone: 'success' }), onError: (e) => toast({ title: message(e), tone: 'danger' }) })}
          >
            {t('save')}
          </Button>
        </div>
      ) : (
        <p className="text-small text-muted">{t('readOnly')}</p>
      )}
    </div>
  );
}

/** Settings, Front desk: the suggested early check-in and late check-out fees. */
export function FrontDeskSettings() {
  const t = useTranslations('settings.frontDesk');
  const property = useProperty(useCurrentProperty()?.id);
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      {property.data ? <SettingsForm property={property.data} /> : property.isError ? <ErrorState description={t('loadError')} /> : <Skeleton className="h-64 w-full" />}
    </>
  );
}
