'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { updatePropertySchema } from '@resort/shared';
import { Input, Textarea } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Field, fieldSet } from './field';
import type { FormStepProps } from './types';

export function TaxesStep({ property, formId, onSave, invalid }: FormStepProps) {
  const t = useTranslations('properties.wizard.taxes');
  const [v, setV] = useState({
    vat: property.taxProfile.vatRegistered,
    trn: property.taxProfile.trn,
    notes: property.taxProfile.notes,
    legalName: property.invoiceSettings.legalName,
    prefix: property.invoiceSettings.prefix,
    terms: String(property.invoiceSettings.paymentTermsDays),
    footer: property.invoiceSettings.footerNote,
  });
  const [bad, setBad] = useState<Set<string>>(new Set());
  const set = (key: keyof typeof v) => (e: { target: { value: string } }) => setV((s) => ({ ...s, [key]: e.target.value }));
  const isBad = (name: string) => bad.has(name) || invalid.has(name);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = updatePropertySchema.safeParse({
      taxProfile: { vatRegistered: v.vat, trn: v.trn.trim(), notes: v.notes },
      invoiceSettings: { legalName: v.legalName, prefix: v.prefix, footerNote: v.footer, paymentTermsDays: Number(v.terms || 0) },
    });
    if (!parsed.success) return setBad(fieldSet(parsed.error.issues.map((i) => i.path.join('.'))));
    setBad(new Set());
    await onSave(parsed.data);
  }

  return (
    <form id={formId} onSubmit={submit} noValidate className="space-y-8">
      <p className="text-body text-muted">{t('text')}</p>
      <div className="grid gap-6 sm:grid-cols-2">
        <Field label={t('vat')} className="sm:col-span-2">
          {(p) => <Switch id={p.id} checked={v.vat} onCheckedChange={(checked) => setV((s) => ({ ...s, vat: checked }))} />}
        </Field>
        <Field label={t('trn')} hint={t('trnHint')} invalid={isBad('taxProfile.trn')}>
          {(p) => <Input {...p} inputMode="numeric" dir="ltr" value={v.trn} onChange={set('trn')} maxLength={15} />}
        </Field>
        <Field label={t('notes')} invalid={isBad('taxProfile.notes')}>
          {(p) => <Input {...p} value={v.notes} onChange={set('notes')} />}
        </Field>
      </div>
      <fieldset className="space-y-4">
        <legend className="text-h2 text-ink">{t('invoice')}</legend>
        <div className="grid gap-6 sm:grid-cols-2">
          <Field label={t('legalName')} invalid={isBad('invoiceSettings.legalName')} className="sm:col-span-2">
            {(p) => <Input {...p} value={v.legalName} onChange={set('legalName')} />}
          </Field>
          <Field label={t('prefix')} hint={t('prefixHint')} invalid={isBad('invoiceSettings.prefix')}>
            {(p) => <Input {...p} dir="ltr" value={v.prefix} onChange={set('prefix')} maxLength={10} />}
          </Field>
          <Field label={t('terms')} invalid={isBad('invoiceSettings.paymentTermsDays')}>
            {(p) => <Input {...p} type="number" min={0} max={120} dir="ltr" value={v.terms} onChange={set('terms')} />}
          </Field>
          <Field label={t('footer')} invalid={isBad('invoiceSettings.footerNote')} className="sm:col-span-2">
            {(p) => <Textarea {...p} value={v.footer} onChange={set('footer')} />}
          </Field>
        </div>
      </fieldset>
    </form>
  );
}
