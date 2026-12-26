'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { ALL_OPTIONS } from '@resort/shared';
import type { PropertyOptions } from '@resort/shared';
import { Switch } from '@/components/ui/switch';
import { PropertySection } from './property-section';
import type { PropertyFormProps } from './property-section';

type OptionKey = keyof PropertyOptions;

function Options({ name, labelOf, property, formId, onSave }: PropertyFormProps & { name: OptionKey; labelOf: (value: string) => string }) {
  const t = useTranslations('settings.options');
  const [on, setOn] = useState<readonly string[]>(property.options[name]);
  return (
    <form
      id={formId}
      onSubmit={(e) => {
        e.preventDefault();
        void onSave({ options: { [name]: ALL_OPTIONS[name].filter((o) => on.includes(o)) } });
      }}
    >
      <ul className="divide-y divide-default">
        {ALL_OPTIONS[name].map((o) => (
          <li key={o}>
            <label className="flex items-center justify-between gap-4 py-3 text-body-strong text-ink">
              {labelOf(o)}
              {/* The last one stays on: a picker without any choice would block the form it is in. */}
              <Switch checked={on.includes(o)} disabled={on.length === 1 && on.includes(o)} onCheckedChange={(v) => setOn(v ? [...on, o] : on.filter((x) => x !== o))} />
            </label>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-small text-muted">{t('note')}</p>
    </form>
  );
}

export function PaymentMethodSettings() {
  const t = useTranslations('settings.options.paymentMethods');
  const label = useTranslations('billing.methods');
  return <PropertySection title={t('title')} description={t('description')}>{(p) => <Options {...p} name="paymentMethods" labelOf={label} />}</PropertySection>;
}
export function MealPlanSettings() {
  const t = useTranslations('settings.options.mealPlans');
  const label = useTranslations('rates.plans.mealPlans');
  return <PropertySection title={t('title')} description={t('description')}>{(p) => <Options {...p} name="mealPlans" labelOf={label} />}</PropertySection>;
}
export function BookingSourceSettings() {
  const t = useTranslations('settings.options.bookingSources');
  const label = useTranslations('bookings.sources');
  return <PropertySection title={t('title')} description={t('description')}>{(p) => <Options {...p} name="bookingSources" labelOf={label} />}</PropertySection>;
}
