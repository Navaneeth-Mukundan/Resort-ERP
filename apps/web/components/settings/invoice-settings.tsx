'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { LOGO_POSITIONS } from '@resort/shared';
import type { InvoiceSettings as Settings, PropertyRecord } from '@resort/shared';
import { ErrorState } from '@/components/kit/error-state';
import { FileDropzone } from '@/components/kit/file-dropzone';
import { PageHeader } from '@/components/kit/page-header';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { propertiesApi, useProperty, usePropertyMutation } from '@/lib/api/hooks/properties';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';

function Form({ property }: { property: PropertyRecord }) {
  const t = useTranslations('settings.invoices');
  const message = useApiErrorMessage();
  const canEdit = useSession().can('properties.manage');
  const [s, setS] = useState<Settings>(property.invoiceSettings);
  const [trn, setTrn] = useState(property.taxProfile.trn);
  const [line1, setLine1] = useState(property.address.line1);
  const [city, setCity] = useState(property.address.city);
  const [terms, setTerms] = useState(String(property.invoiceSettings.paymentTermsDays));
  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => setS({ ...s, [key]: value });
  const badTrn = trn.trim() !== '' && !/^\d{15}$/.test(trn.trim());
  const badTerms = !/^\d{1,3}$/.test(terms.trim()) || Number(terms) > 120;
  const badPrefix = s.prefix !== '' && !/^[A-Z0-9-]{1,10}$/.test(s.prefix);
  const save = usePropertyMutation(() =>
    propertiesApi.update(property.id, { address: { line1, city }, taxProfile: { trn: trn.trim(), ...(trn.trim() ? { vatRegistered: true } : {}) }, invoiceSettings: { ...s, paymentTermsDays: Number(terms) } }),
  );
  const setLogo = usePropertyMutation((file: File) => propertiesApi.setLogo(property.id, file));
  const removeLogo = usePropertyMutation(() => propertiesApi.removeLogo(property.id));
  const said = (title: string) => ({ onSuccess: () => toast({ title, tone: 'success' as const }), onError: (e: unknown) => toast({ title: message(e), tone: 'danger' as const }) });
  const toggle = (key: 'autoIssue' | 'showStay' | 'showPayments') => (
    <label className="flex items-start gap-3 text-small text-ink">
      <Switch checked={s[key]} disabled={!canEdit} onCheckedChange={(v) => set(key, v)} aria-label={t(`${key}.title`)} />
      <span>
        <span className="block text-body-strong">{t(`${key}.title`)}</span>
        <span className="block text-muted">{t(`${key}.text`)}</span>
      </span>
    </label>
  );
  return (
    <div className="space-y-6">
      <div className="grid gap-6 xl:grid-cols-2">
        <Card className="space-y-4">
          <div>
            <CardTitle>{t('supplier')}</CardTitle>
            <p className="mt-1 text-small text-muted">{t('supplierText')}</p>
          </div>
          <Field label={t('legalName')}>{(p) => <Input {...p} value={s.legalName} disabled={!canEdit} maxLength={150} onChange={(e) => set('legalName', e.target.value)} />}</Field>
          <Field label={t('trn')} hint={t('trnHint')} invalid={badTrn}>{(p) => <Input {...p} dir="ltr" inputMode="numeric" value={trn} disabled={!canEdit} maxLength={15} onChange={(e) => setTrn(e.target.value)} />}</Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('address')}>{(p) => <Input {...p} value={line1} disabled={!canEdit} maxLength={150} onChange={(e) => setLine1(e.target.value)} />}</Field>
            <Field label={t('city')}>{(p) => <Input {...p} value={city} disabled={!canEdit} maxLength={100} onChange={(e) => setCity(e.target.value)} />}</Field>
          </div>
        </Card>
        <Card className="space-y-4">
          <div>
            <CardTitle>{t('logo')}</CardTitle>
            <p className="mt-1 text-small text-muted">{t('logoText')}</p>
          </div>
          {property.logoUrl ? (
            <div className="flex items-center justify-between gap-4 rounded-panel bg-surface-2 p-4">
              {/* A signed API link that changes on every load. */}
              <img src={property.logoUrl} alt={t('logo')} className="logo-plate h-12 w-auto" />
              {canEdit ? <Button variant="ghost" size="sm" onClick={() => removeLogo.mutate(undefined, said(t('logoRemoved')))}>{t('removeLogo')}</Button> : null}
            </div>
          ) : null}
          {canEdit ? <FileDropzone accept="image/png,image/jpeg" label={t('upload')} hint={t('uploadHint')} onFiles={(files) => files[0] && setLogo.mutate(files[0], said(t('logoSaved')))} /> : null}
          <Field label={t('logoPosition')}>
            {(p) => (
              <Select {...p} value={s.logoPosition} disabled={!canEdit} onChange={(e) => set('logoPosition', e.target.value as Settings['logoPosition'])}>
                {LOGO_POSITIONS.map((x) => <option key={x} value={x}>{t(`positions.${x}`)}</option>)}
              </Select>
            )}
          </Field>
        </Card>
        <Card className="space-y-4">
          <CardTitle>{t('numbers')}</CardTitle>
          <Field label={t('prefix')} hint={t('prefixHint', { example: `${s.prefix || `${property.code}-INV`}-2026-00001` })} invalid={badPrefix}>{(p) => <Input {...p} dir="ltr" placeholder={`${property.code}-INV`} value={s.prefix} disabled={!canEdit} maxLength={10} onChange={(e) => set('prefix', e.target.value.toUpperCase())} />}</Field>
          <Field label={t('terms')} hint={t('termsHint')} invalid={badTerms}>{(p) => <Input {...p} dir="ltr" inputMode="numeric" value={terms} disabled={!canEdit} onChange={(e) => setTerms(e.target.value)} />}</Field>
          {toggle('autoIssue')}
        </Card>
        <Card className="space-y-4">
          <CardTitle>{t('content')}</CardTitle>
          {toggle('showStay')}
          {toggle('showPayments')}
          <Field label={t('bank')} hint={t('bankHint')}>{(p) => <Textarea {...p} rows={3} value={s.bankDetails} disabled={!canEdit} maxLength={500} onChange={(e) => set('bankDetails', e.target.value)} />}</Field>
          <Field label={t('footer')}>{(p) => <Textarea {...p} rows={2} value={s.footerNote} disabled={!canEdit} maxLength={500} onChange={(e) => set('footerNote', e.target.value)} />}</Field>
        </Card>
      </div>
      {canEdit ? (
        <div className="flex justify-end">
          <Button disabled={badTrn || badTerms || badPrefix || save.isPending} loading={save.isPending} onClick={() => save.mutate(undefined, said(t('saved')))}>{t('save')}</Button>
        </div>
      ) : (
        <p className="text-small text-muted">{t('readOnly')}</p>
      )}
    </div>
  );
}

/** Settings, Invoices: the supplier details the law asks for, the logo, numbering and what the layout shows. */
export function InvoiceSettings() {
  const t = useTranslations('settings.invoices');
  const property = useProperty(useCurrentProperty()?.id);
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      {property.data ? <Form property={property.data} /> : property.isError ? <ErrorState description={t('loadError')} /> : <Skeleton className="h-96 w-full" />}
    </>
  );
}
