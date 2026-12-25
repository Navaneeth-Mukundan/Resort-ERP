'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ArrowLeft } from 'lucide-react';
import { SETUP_STEPS } from '@resort/shared';
import type { SetupStep, UpdatePropertyInput } from '@resort/shared';
import { ErrorState } from '@/components/kit/error-state';
import { PageHeader } from '@/components/kit/page-header';
import { Stepper } from '@/components/kit/stepper';
import { toast } from '@/components/kit/toast';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { propertiesApi, useProperty, usePropertyMutation } from '@/lib/api/hooks/properties';
import { isApiError } from '@/lib/api/errors';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';
import { PROPERTIES_PATH, propertyPath } from '@/lib/shell/paths';
import { Redirect } from '../redirect';
import { DetailsStep } from './details-step';
import { HoursStep } from './hours-step';
import { PhotosStep } from './photos-step';
import { StaffStep } from './staff-step';
import { TaxesStep } from './taxes-step';
import { UnitTypesStep } from './unit-types-step';
import { UnitsStep } from './units-step';

const FORM_STEPS: readonly SetupStep[] = ['details', 'hours', 'taxes'];
const FORM_ID = 'wizard-step-form';

/** Server field names, mapped to the step that owns them (for the "not ready" list). */
const STEP_OF_FIELD: Record<string, SetupStep> = {
  location: 'details',
  checkInTime: 'hours',
  unitTypes: 'types',
  units: 'units',
};

export function PropertyWizard({ propertyId }: { propertyId: string }) {
  const t = useTranslations('properties.wizard');
  const router = useRouter();
  const message = useApiErrorMessage();
  const { refresh } = useSession();
  const query = useProperty(propertyId);
  const property = query.data;
  const update = usePropertyMutation((patch: UpdatePropertyInput) => propertiesApi.update(propertyId, patch));
  const activate = usePropertyMutation(() => propertiesApi.activate(propertyId));
  const [index, setIndex] = useState<number | null>(null);
  // Once opened we are on our way to the dashboard; do not bounce through the picker meanwhile.
  const [opened, setOpened] = useState(false);
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  const [missing, setMissing] = useState<SetupStep[]>([]);
  const intent = useRef<'next' | 'exit'>('next');

  if (query.isError) {
    return <ErrorState description={t('loadError')} action={<Button variant="secondary" onClick={() => void query.refetch()}>{t('back')}</Button>} />;
  }
  if (!property) return <Skeleton className="h-96 rounded-card" />;
  if (opened) return null;
  if (property.status !== 'draft') return <Redirect to={PROPERTIES_PATH} />;

  const current = index ?? Math.max(0, SETUP_STEPS.indexOf(property.setupStep));
  const step = SETUP_STEPS[current] ?? SETUP_STEPS[0];
  const last = current === SETUP_STEPS.length - 1;
  const isForm = FORM_STEPS.includes(step);
  const labels = SETUP_STEPS.map((s) => t(`steps.${s}`));

  /** Saves a patch together with the step to resume from, then moves on (or leaves). */
  async function save(patch: UpdatePropertyInput): Promise<boolean> {
    const target = intent.current === 'exit' ? current : Math.min(current + 1, SETUP_STEPS.length - 1);
    try {
      await update.mutateAsync({ ...patch, setupStep: SETUP_STEPS[target] ?? step });
    } catch (e) {
      if (isApiError(e) && e.fields) setInvalid(new Set(Object.keys(e.fields)));
      toast({ title: e && isApiError(e) && e.code === 'conflict' ? t('conflict') : message(e), tone: 'danger' });
      return false;
    }
    setInvalid(new Set());
    toast({ title: t('saved'), tone: 'success' });
    if (intent.current === 'exit') router.push(PROPERTIES_PATH);
    else setIndex(target);
    return true;
  }

  /** Steps that save as they go (photos, types, units, staff) only need to remember where we are. */
  async function advance() {
    if (step === 'types' && property && property.unitTypeCount === 0) return toast({ title: t('unitTypes.empty'), tone: 'danger' });
    if (step === 'units' && property && property.unitCount === 0) return toast({ title: t('units.empty'), tone: 'danger' });
    intent.current = 'next';
    await save({});
  }

  async function finish() {
    setMissing([]);
    try {
      const result = await activate.mutateAsync();
      setOpened(true);
      await refresh();
      toast({ title: t('opened', { name: result.name }), tone: 'success' });
      router.push(propertyPath(result.slug, 'dashboard'));
    } catch (e) {
      if (isApiError(e) && e.fields) {
        const steps = Object.keys(e.fields).flatMap((k) => (STEP_OF_FIELD[k] ? [STEP_OF_FIELD[k]] : []));
        setMissing([...new Set(steps)]);
      }
      toast({ title: message(e), tone: 'danger' });
    }
  }

  const formProps = { property, formId: FORM_ID, onSave: save, invalid };
  const busy = update.isPending || activate.isPending;

  return (
    <>
      <PageHeader title={t('titleNamed', { name: property.name })} description={t('description')} />
      <Card className="space-y-8">
        <div className="space-y-2">
          <Stepper steps={labels} current={current} />
          <p className="text-caption text-muted">{t('stepLabel', { current: current + 1, total: SETUP_STEPS.length })}</p>
        </div>

        <div className="max-w-3xl" aria-live="polite">
          <h2 className="mb-6 text-h1 text-ink">{t(`steps.${step}`)}</h2>
          {step === 'details' ? <DetailsStep {...formProps} /> : null}
          {step === 'photos' ? <PhotosStep property={property} /> : null}
          {step === 'hours' ? <HoursStep {...formProps} /> : null}
          {step === 'taxes' ? <TaxesStep {...formProps} /> : null}
          {step === 'types' ? <UnitTypesStep property={property} /> : null}
          {step === 'units' ? <UnitsStep property={property} /> : null}
          {step === 'staff' ? <StaffStep property={property} /> : null}
        </div>

        {missing.length > 0 ? (
          <div role="alert" className="max-w-3xl rounded-panel bg-danger-soft p-4 text-small text-danger">
            <p>{t('notReady')}</p>
            <ul className="mt-2 flex flex-wrap gap-2">
              {missing.map((s) => (
                <li key={s}>
                  <Button variant="secondary" size="sm" onClick={() => setIndex(SETUP_STEPS.indexOf(s))}>
                    {t(`steps.${s}`)}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-6">
          <div className="flex gap-2">
            {current > 0 ? (
              <Button variant="ghost" onClick={() => setIndex(current - 1)} disabled={busy}>
                <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
                {t('back')}
              </Button>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {isForm ? (
              <Button type="submit" form={FORM_ID} variant="secondary" disabled={busy} onClick={() => (intent.current = 'exit')}>
                {t('saveExit')}
              </Button>
            ) : (
              <Button variant="secondary" disabled={busy} onClick={() => router.push(PROPERTIES_PATH)}>
                {t('saveExit')}
              </Button>
            )}
            {last ? (
              <Button onClick={() => void finish()} loading={activate.isPending} disabled={busy}>
                {activate.isPending ? t('finishing') : t('finish')}
              </Button>
            ) : isForm ? (
              <Button type="submit" form={FORM_ID} loading={update.isPending} disabled={busy} onClick={() => (intent.current = 'next')}>
                {t('next')}
              </Button>
            ) : (
              <Button onClick={() => void advance()} loading={update.isPending} disabled={busy}>
                {t('next')}
              </Button>
            )}
          </div>
        </div>
      </Card>
    </>
  );
}
