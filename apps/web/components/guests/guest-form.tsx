'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { AlertTriangle, X } from 'lucide-react';
import { GUEST_TITLES, ID_TYPES, MAX_GUEST_TAGS, createGuestSchema, normalizePhone } from '@resort/shared';
import type { GuestFields, GuestRecord } from '@resort/shared';
import { DatePicker } from '@/components/kit/date-picker';
import { Field } from '@/components/properties/wizard/field';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Button } from '@/components/ui/button';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { guestsApi } from '@/lib/api/hooks/guests';
import type { DuplicateMatch } from '@/lib/api/hooks/guests';
import { todayString } from '@/lib/dates';
import { propertyPath } from '@/lib/shell/paths';
import { useCountries } from './country';

interface Props {
  initial?: GuestRecord;
  /** People without the ID permission see a masked number, so the field is left alone. */
  canSeeIds: boolean;
  submitLabel: string;
  submitting?: boolean;
  /** Field names the server rejected. */
  serverFields?: string[];
  /** Warn about guests who share the phone, email or ID number being typed (new guests only). */
  checkDuplicates?: boolean;
  onSubmit: (values: Partial<GuestFields> & Pick<GuestFields, 'firstName' | 'lastName'>) => void;
  onCancel?: () => void;
}

export function GuestForm({ initial, canSeeIds, submitLabel, submitting, serverFields = [], checkDuplicates, onSubmit, onCancel }: Props) {
  const t = useTranslations('guests.form');
  const tt = useTranslations('guests.titles');
  const tid = useTranslations('guests.idTypes');
  const countries = useCountries();
  const [v, setV] = useState({
    title: initial?.title ?? '',
    firstName: initial?.firstName ?? '',
    lastName: initial?.lastName ?? '',
    nationality: initial?.nationality ?? '',
    dateOfBirth: initial?.dateOfBirth ?? '',
    phone: initial?.phone ?? '',
    email: initial?.email ?? '',
    address: initial?.address ?? '',
    company: initial?.company ?? '',
    idType: initial?.idType ?? '',
    idNumber: initial?.idNumberMasked ? '' : (initial?.idNumber ?? ''),
    idExpiry: initial?.idExpiry ?? '',
    preferences: initial?.preferences ?? '',
    notes: initial?.notes ?? '',
    vip: initial?.vip ?? false,
    marketingConsent: initial?.marketingConsent ?? false,
  });
  const [tags, setTags] = useState<string[]>(initial?.tags ?? []);
  const [tagText, setTagText] = useState('');
  const [bad, setBad] = useState<Set<string>>(new Set(serverFields));
  const set = (key: keyof typeof v) => (e: { target: { value: string } }) => setV((s) => ({ ...s, [key]: e.target.value }));

  const serverKey = serverFields.join(',');
  useEffect(() => setBad(new Set(serverKey ? serverKey.split(',') : [])), [serverKey]);

  const addTag = (raw: string) => {
    const tag = raw.trim().toLowerCase();
    if (tag && !tags.includes(tag) && tags.length < MAX_GUEST_TAGS) setTags([...tags, tag]);
    setTagText('');
  };

  // Phone: whatever is typed becomes +971… (or the given country code) when the field is left.
  const tidyPhone = () => {
    const e164 = normalizePhone(v.phone);
    if (e164) setV((s) => ({ ...s, phone: e164 }));
  };

  const [matches, setMatches] = useState<DuplicateMatch[]>([]);
  useEffect(() => {
    if (!checkDuplicates) return;
    const phone = normalizePhone(v.phone) ?? '';
    const idNumber = v.idNumber.trim();
    const email = v.email.trim();
    if (!phone && !idNumber && !email.includes('@')) return setMatches([]);
    const timer = setTimeout(() => {
      guestsApi.duplicateCheck({ phone, idNumber, email: email.includes('@') ? email : '' }).then(setMatches, () => setMatches([]));
    }, 400);
    return () => clearTimeout(timer);
  }, [checkDuplicates, v.phone, v.idNumber, v.email]);

  function submit() {
    const draft = { ...v, tags, ...(canSeeIds ? {} : { idNumber: undefined }) };
    const parsed = createGuestSchema.safeParse(draft);
    if (!parsed.success) return setBad(new Set(parsed.error.issues.map((i) => String(i.path[0]))));
    setBad(new Set());
    onSubmit(parsed.data as Parameters<Props['onSubmit']>[0]);
  }

  return (
    <form
      noValidate
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-6">
        <Field label={t('title')} className="sm:col-span-1">
          {(p) => (
            <Select {...p} value={v.title} onChange={set('title')}>
              <option value="" />
              {GUEST_TITLES.map((x) => (
                <option key={x} value={x}>{tt(x)}</option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t('firstName')} invalid={bad.has('firstName')} className="sm:col-span-2">
          {(p) => <Input {...p} value={v.firstName} onChange={set('firstName')} autoComplete="off" />}
        </Field>
        <Field label={t('lastName')} invalid={bad.has('lastName')} className="sm:col-span-3">
          {(p) => <Input {...p} value={v.lastName} onChange={set('lastName')} autoComplete="off" />}
        </Field>
        <Field label={t('nationality')} invalid={bad.has('nationality')} className="sm:col-span-3">
          {(p) => (
            <Select {...p} value={v.nationality} onChange={set('nationality')}>
              <option value="">{t('notSet')}</option>
              {countries.all.map((c) => (
                <option key={c.code} value={c.code}>{c.name}</option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t('dateOfBirth')} invalid={bad.has('dateOfBirth')} className="sm:col-span-3">
          {(p) => <DatePicker {...p} clearable value={v.dateOfBirth} max={todayString()} onChange={(d) => setV((s) => ({ ...s, dateOfBirth: d }))} />}
        </Field>
        <Field label={t('phone')} hint={t('phoneHint')} invalid={bad.has('phone')} className="sm:col-span-3">
          {(p) => <Input {...p} type="tel" dir="ltr" inputMode="tel" value={v.phone} onChange={set('phone')} onBlur={tidyPhone} placeholder="+971 50 123 4567" autoComplete="off" />}
        </Field>
        <Field label={t('email')} invalid={bad.has('email')} className="sm:col-span-3">
          {(p) => <Input {...p} type="email" dir="ltr" value={v.email} onChange={set('email')} autoComplete="off" />}
        </Field>
        <Field label={t('company')} invalid={bad.has('company')} className="sm:col-span-3">
          {(p) => <Input {...p} value={v.company} onChange={set('company')} autoComplete="off" />}
        </Field>
        <Field label={t('address')} invalid={bad.has('address')} className="sm:col-span-3">
          {(p) => <Input {...p} value={v.address} onChange={set('address')} autoComplete="off" />}
        </Field>
      </div>

      <fieldset className="space-y-4 rounded-panel bg-surface-2 p-4">
        <legend className="px-1 text-small text-muted">{t('identity')}</legend>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={t('idType')} invalid={bad.has('idType')}>
            {(p) => (
              <Select {...p} className="bg-surface" value={v.idType} onChange={set('idType')}>
                <option value="">{t('notSet')}</option>
                {ID_TYPES.map((x) => (
                  <option key={x} value={x}>{tid(x)}</option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('idNumber')} hint={canSeeIds ? undefined : t('idHidden')} invalid={bad.has('idNumber')}>
            {(p) => <Input {...p} className="bg-surface" dir="ltr" disabled={!canSeeIds} value={v.idNumber} onChange={set('idNumber')} autoComplete="off" />}
          </Field>
          <Field label={t('idExpiry')} invalid={bad.has('idExpiry')}>
            {(p) => <DatePicker {...p} tone="raised" clearable value={v.idExpiry} onChange={(d) => setV((s) => ({ ...s, idExpiry: d }))} />}
          </Field>
        </div>
      </fieldset>

      {matches.length > 0 ? <DuplicateWarning matches={matches} /> : null}

      <div className="space-y-2">
        <label htmlFor="guest-tag" className="text-small text-ink">{t('tags')}</label>
        <div className="flex flex-wrap items-center gap-2 rounded-input bg-surface-2 p-2">
          {tags.map((tag) => (
            <span key={tag} className="inline-flex items-center gap-1 rounded-full bg-surface px-3 py-1 text-small text-ink">
              {tag}
              <button type="button" aria-label={t('removeTag', { tag })} onClick={() => setTags(tags.filter((x) => x !== tag))} className="rounded-full p-0.5 text-faint hover:text-ink">
                <X className="size-3.5" aria-hidden />
              </button>
            </span>
          ))}
          <input
            id="guest-tag"
            value={tagText}
            onChange={(e) => (e.target.value.endsWith(',') ? addTag(e.target.value.slice(0, -1)) : setTagText(e.target.value))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addTag(tagText);
              }
            }}
            onBlur={() => addTag(tagText)}
            placeholder={tags.length >= MAX_GUEST_TAGS ? '' : t('tagsHint')}
            disabled={tags.length >= MAX_GUEST_TAGS}
            className="min-w-32 flex-1 bg-transparent px-2 py-1 text-body text-ink outline-none placeholder:text-faint"
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('preferences')} invalid={bad.has('preferences')}>
          {(p) => <Textarea {...p} rows={3} value={v.preferences} onChange={set('preferences')} />}
        </Field>
        <Field label={t('notes')} invalid={bad.has('notes')}>
          {(p) => <Textarea {...p} rows={3} value={v.notes} onChange={set('notes')} />}
        </Field>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex items-center justify-between gap-4 rounded-panel bg-surface-2 p-4 text-body text-ink">
          {t('vip')}
          <Switch checked={v.vip} onCheckedChange={(c) => setV((s) => ({ ...s, vip: c }))} />
        </label>
        <label className="flex items-center justify-between gap-4 rounded-panel bg-surface-2 p-4 text-body text-ink">
          {t('marketing')}
          <Switch checked={v.marketingConsent} onCheckedChange={(c) => setV((s) => ({ ...s, marketingConsent: c }))} />
        </label>
      </div>

      {bad.size > 0 ? <p role="alert" className="text-small text-danger">{t('invalid')}</p> : null}
      <div className="flex justify-end gap-3">
        {onCancel ? (
          <Button type="button" variant="ghost" onClick={onCancel}>{t('cancel')}</Button>
        ) : null}
        <Button type="submit" loading={submitting}>{submitLabel}</Button>
      </div>
    </form>
  );
}

function DuplicateWarning({ matches }: { matches: DuplicateMatch[] }) {
  const t = useTranslations('guests.duplicates');
  const tr = useTranslations('guests.reasons');
  const format = useFormatter();
  const property = useCurrentProperty();
  return (
    <div role="status" className="space-y-2 rounded-panel bg-warning-soft p-4 text-small text-warning">
      <p className="flex items-center gap-2 text-body-strong">
        <AlertTriangle className="size-4" aria-hidden />
        {t('warningTitle', { count: matches.length })}
      </p>
      <ul className="space-y-1">
        {matches.map((m) => (
          <li key={m.guest.id}>
            <Link href={propertyPath(property?.slug ?? '', `guests/${m.guest.id}`)} target="_blank" className="underline">
              {m.guest.firstName} {m.guest.lastName}
            </Link>
            <span className="block text-caption">{t('because', { reasons: format.list(m.reasons.map((r) => tr(r)), { type: 'conjunction' }) })}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
