'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { POLICY_TOPICS } from '@resort/shared';
import { DetailsStep } from '@/components/properties/wizard/details-step';
import { Field } from '@/components/properties/wizard/field';
import { HoursStep } from '@/components/properties/wizard/hours-step';
import { PhotosStep } from '@/components/properties/wizard/photos-step';
import { Textarea } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { PropertySection } from './property-section';
import type { PropertyFormProps } from './property-section';

export function DetailsSettings() {
  const t = useTranslations('settings.details');
  return <PropertySection title={t('title')} description={t('description')}>{(p) => <DetailsStep {...p} />}</PropertySection>;
}

export function PhotoSettings() {
  const t = useTranslations('settings.photos');
  return <PropertySection title={t('title')} description={t('description')} saves={false}>{({ property }) => <PhotosStep property={property} />}</PropertySection>;
}

export function HoursSettings() {
  const t = useTranslations('settings.hours');
  return <PropertySection title={t('title')} description={t('description')}>{(p) => <Hours {...p} />}</PropertySection>;
}

/** The times come from the same form as in the wizard; the weekend is saved along with them. */
function Hours({ property, onSave, ...props }: PropertyFormProps) {
  const t = useTranslations('settings.hours');
  const td = useTranslations('rates.plans.editor.days');
  const [weekend, setWeekend] = useState(property.weekendDays);
  return (
    <div className="space-y-8">
      <HoursStep {...props} property={property} onSave={(patch) => onSave({ ...patch, weekendDays: [...weekend].sort() })} />
      <fieldset className="space-y-4">
        <legend className="text-h2 text-ink">{t('weekend')}</legend>
        <p className="text-small text-muted">{t('weekendText')}</p>
        <ul className="flex flex-wrap gap-2">
          {[0, 1, 2, 3, 4, 5, 6].map((d) => (
            <li key={d}>
              <button
                type="button"
                aria-pressed={weekend.includes(d)}
                onClick={() => setWeekend(weekend.includes(d) ? weekend.filter((x) => x !== d) : [...weekend, d])}
                className={cn('rounded-full px-4 py-1.5 text-small transition-colors duration-fast ease-standard disabled:opacity-50', weekend.includes(d) ? 'bg-ink text-bg' : 'bg-surface-2 text-muted hover:text-ink')}
              >
                {td(String(d))}
              </button>
            </li>
          ))}
        </ul>
      </fieldset>
    </div>
  );
}

export function PolicySettings() {
  const t = useTranslations('settings.policies');
  return <PropertySection title={t('title')} description={t('description')}>{(p) => <Policies {...p} />}</PropertySection>;
}

function Policies({ property, formId, onSave, invalid }: PropertyFormProps) {
  const t = useTranslations('settings.policies.topics');
  const [policies, setPolicies] = useState(property.policies);
  return (
    <form
      id={formId}
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave({ policies });
      }}
    >
      {POLICY_TOPICS.map((k) => (
        <Field key={k} label={t(`${k}.name`)} hint={t(`${k}.hint`)} invalid={invalid.has(`policies.${k}`)}>
          {(p) => <Textarea {...p} rows={3} maxLength={1000} value={policies[k]} onChange={(e) => setPolicies({ ...policies, [k]: e.target.value })} />}
        </Field>
      ))}
    </form>
  );
}
