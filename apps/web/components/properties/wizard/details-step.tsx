'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { EMIRATES, PROPERTY_TYPES, updatePropertySchema } from '@resort/shared';
import { Input, Select } from '@/components/ui/input';
import { Field, fieldSet } from './field';
import type { FormStepProps } from './types';

export function DetailsStep({ property, formId, onSave, invalid }: FormStepProps) {
  const t = useTranslations('properties.wizard.details');
  const tt = useTranslations('properties.wizard.types');
  const te = useTranslations('properties.wizard.emirates');
  const [v, setV] = useState({
    name: property.name,
    slug: property.slug,
    code: property.code,
    type: property.type,
    line1: property.address.line1,
    line2: property.address.line2,
    city: property.address.city,
    emirate: property.address.emirate,
    location: property.location,
    phone: property.contact.phone,
    email: property.contact.email,
    website: property.contact.website,
  });
  const [bad, setBad] = useState<Set<string>>(new Set());
  const set = (key: keyof typeof v) => (e: { target: { value: string } }) => setV((s) => ({ ...s, [key]: e.target.value }));
  const isBad = (name: string) => bad.has(name) || invalid.has(name);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = updatePropertySchema.safeParse({
      name: v.name,
      slug: v.slug,
      code: v.code,
      type: v.type,
      location: v.location,
      address: { line1: v.line1, line2: v.line2, city: v.city, emirate: v.emirate },
      contact: { phone: v.phone, email: v.email, website: v.website },
    });
    if (!parsed.success) return setBad(fieldSet(parsed.error.issues.map((i) => i.path.join('.'))));
    setBad(new Set());
    await onSave(parsed.data);
  }

  return (
    <form id={formId} onSubmit={submit} noValidate className="space-y-8">
      <div className="grid gap-6 sm:grid-cols-2">
        <Field label={t('name')} invalid={isBad('name')} className="sm:col-span-2">
          {(p) => <Input {...p} value={v.name} onChange={set('name')} autoComplete="off" />}
        </Field>
        <Field label={t('type')} invalid={isBad('type')}>
          {(p) => (
            <Select {...p} value={v.type} onChange={set('type')}>
              {PROPERTY_TYPES.map((x) => (
                <option key={x} value={x}>{tt(x)}</option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t('code')} invalid={isBad('code')} hint={t('codeHint')}>
          {(p) => <Input {...p} value={v.code} onChange={set('code')} maxLength={5} autoComplete="off" />}
        </Field>
        <Field label={t('slug')} invalid={isBad('slug')} hint={t('slugHint', { slug: v.slug || '…' })} className="sm:col-span-2">
          {(p) => <Input {...p} value={v.slug} onChange={set('slug')} dir="ltr" autoComplete="off" />}
        </Field>
      </div>

      <fieldset className="space-y-4">
        <legend className="text-h2 text-ink">{t('address')}</legend>
        <div className="grid gap-6 sm:grid-cols-2">
          <Field label={t('line1')} invalid={isBad('address.line1')}>
            {(p) => <Input {...p} value={v.line1} onChange={set('line1')} />}
          </Field>
          <Field label={t('line2')} invalid={isBad('address.line2')}>
            {(p) => <Input {...p} value={v.line2} onChange={set('line2')} />}
          </Field>
          <Field label={t('city')} invalid={isBad('address.city')}>
            {(p) => <Input {...p} value={v.city} onChange={set('city')} />}
          </Field>
          <Field label={t('emirate')} invalid={isBad('address.emirate')}>
            {(p) => (
              <Select {...p} value={v.emirate} onChange={set('emirate')}>
                {EMIRATES.map((x) => (
                  <option key={x} value={x}>{te(x)}</option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('location')} invalid={isBad('location')} hint={t('locationHint')} className="sm:col-span-2">
            {(p) => <Input {...p} value={v.location} onChange={set('location')} />}
          </Field>
        </div>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="text-h2 text-ink">{t('contact')}</legend>
        <div className="grid gap-6 sm:grid-cols-2">
          <Field label={t('phone')} invalid={isBad('contact.phone')}>
            {(p) => <Input {...p} type="tel" dir="ltr" value={v.phone} onChange={set('phone')} />}
          </Field>
          <Field label={t('email')} invalid={isBad('contact.email')}>
            {(p) => <Input {...p} type="email" dir="ltr" value={v.email} onChange={set('email')} />}
          </Field>
          <Field label={t('website')} invalid={isBad('contact.website')} className="sm:col-span-2">
            {(p) => <Input {...p} type="url" dir="ltr" value={v.website} onChange={set('website')} />}
          </Field>
        </div>
      </fieldset>
    </form>
  );
}
