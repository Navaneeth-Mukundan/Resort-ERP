'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Plus, Search, ShieldAlert, X } from 'lucide-react';
import type { GuestRecord } from '@resort/shared';
import { Avatar } from '@/components/kit/avatar';
import { Field } from '@/components/properties/wizard/field';
import { useCountries } from '@/components/guests/country';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { guestsApi, useGuestMutation, useGuestsList } from '@/lib/api/hooks/guests';
import { ApiError } from '@/lib/api/errors';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';

export interface GuestPickerProps {
  guest: GuestRecord | null;
  onChange: (guest: GuestRecord | null) => void;
  /** The user confirmed they want to book a blacklisted guest. */
  acknowledged: boolean;
  onAcknowledge: (value: boolean) => void;
  canCreate: boolean;
}

/** Search the guest book, or add a new guest with just the basics. A blacklisted guest shows the reason and needs a confirmation. */
export function GuestPicker({ guest, onChange, acknowledged, onAcknowledge, canCreate }: GuestPickerProps) {
  const t = useTranslations('bookings.create.guest');
  const tg = useTranslations('guests');
  const message = useApiErrorMessage();
  const countries = useCountries();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ firstName: '', lastName: '', phone: '', email: '', nationality: '' });
  const [problem, setProblem] = useState<string | null>(null);
  const [invalidFields, setInvalidFields] = useState<string[]>([]);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(id);
  }, [q]);

  const results = useGuestsList({ page: 1, pageSize: 6, q: debounced, sort: 'lastName:asc' });
  const create = useGuestMutation((input: Parameters<typeof guestsApi.create>[0]) => guestsApi.create(input));

  if (guest) {
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-4 rounded-card bg-surface-2 p-4">
          <Avatar name={`${guest.firstName} ${guest.lastName}`} />
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2 text-body-strong text-ink">
              {guest.firstName} {guest.lastName}
              {guest.vip ? <Badge tone="accent">{tg('badges.vip')}</Badge> : null}
              {guest.stayCount >= 2 ? <Badge tone="lavender">{tg('badges.repeat')}</Badge> : null}
              {guest.blacklisted ? <Badge tone="danger">{tg('badges.blacklisted')}</Badge> : null}
            </p>
            <p className="truncate text-small text-muted">
              <span dir="ltr">{guest.phone || t('noPhone')}</span>
              {guest.email ? ` · ${guest.email}` : ''}
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              onChange(null);
              onAcknowledge(false);
            }}
          >
            {t('change')}
          </Button>
        </div>
        {guest.blacklisted ? (
          <div role="alert" className="space-y-3 rounded-card bg-danger-soft p-4">
            <p className="flex items-start gap-2 text-small text-danger">
              <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{t('blacklistWarning', { reason: guest.blacklistReason || t('noReason') })}</span>
            </p>
            <label className="flex items-center gap-3 text-small text-ink">
              <Switch checked={acknowledged} onCheckedChange={onAcknowledge} aria-label={t('blacklistConfirm')} />
              {t('blacklistConfirm')}
            </label>
          </div>
        ) : null}
      </div>
    );
  }

  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const submit = () => {
    setProblem(null);
    setInvalidFields([]);
    create.mutate(
      { firstName: form.firstName, lastName: form.lastName, phone: form.phone, email: form.email, nationality: form.nationality as never },
      {
        onSuccess: (g) => {
          onChange(g);
          setAdding(false);
        },
        onError: (e) => {
          setProblem(message(e));
          setInvalidFields(e instanceof ApiError && e.fields ? Object.keys(e.fields) : []);
        },
      },
    );
  };

  if (adding) {
    return (
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('firstName')} invalid={invalidFields.includes('firstName')}>
            {(p) => <Input {...p} value={form.firstName} onChange={set('firstName')} autoComplete="off" />}
          </Field>
          <Field label={t('lastName')} invalid={invalidFields.includes('lastName')}>
            {(p) => <Input {...p} value={form.lastName} onChange={set('lastName')} autoComplete="off" />}
          </Field>
          <Field label={t('phone')} hint={t('phoneHint')} invalid={invalidFields.includes('phone')}>
            {(p) => <Input {...p} dir="ltr" inputMode="tel" value={form.phone} onChange={set('phone')} placeholder="050 123 4567" />}
          </Field>
          <Field label={t('email')} invalid={invalidFields.includes('email')}>
            {(p) => <Input {...p} dir="ltr" type="email" value={form.email} onChange={set('email')} />}
          </Field>
          <Field label={t('nationality')} className="sm:col-span-2">
            {(p) => (
              <Select {...p} value={form.nationality} onChange={set('nationality')}>
                <option value="">{t('nationalityNone')}</option>
                {countries.all.map((c) => (
                  <option key={c.code} value={c.code}>{c.name}</option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        {problem ? <p role="alert" className="text-small text-danger">{problem}</p> : null}
        <div className="flex gap-3">
          <Button onClick={submit} disabled={create.isPending || !form.firstName.trim() || !form.lastName.trim()}>
            {t('createAndSelect')}
          </Button>
          <Button variant="ghost" onClick={() => setAdding(false)}>{t('backToSearch')}</Button>
        </div>
      </div>
    );
  }

  const rows = results.data?.data ?? [];
  return (
    <div className="space-y-4">
      <div className="relative">
        <Search className="pointer-events-none absolute start-4 top-1/2 size-4 -translate-y-1/2 text-faint" aria-hidden />
        <Input className="ps-11" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('searchPlaceholder')} aria-label={t('searchLabel')} autoComplete="off" />
        {q ? (
          <button type="button" aria-label={t('clearSearch')} className="absolute end-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-faint hover:text-ink" onClick={() => setQ('')}>
            <X className="size-4" aria-hidden />
          </button>
        ) : null}
      </div>
      <ul className="divide-y divide-default overflow-hidden rounded-card bg-surface-2" aria-label={t('results')}>
        {rows.map((g) => (
          <li key={g.id}>
            <button type="button" className="flex w-full items-center gap-3 px-4 py-3 text-start transition-colors duration-fast ease-standard hover:bg-surface-3" onClick={() => onChange(g)}>
              <Avatar name={`${g.firstName} ${g.lastName}`} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body-strong text-ink">{g.firstName} {g.lastName}</span>
                <span className="block truncate text-caption text-muted"><span dir="ltr">{g.phone}</span>{g.email ? ` · ${g.email}` : ''}</span>
              </span>
              {g.blacklisted ? <Badge tone="danger">{tg('badges.blacklisted')}</Badge> : g.vip ? <Badge tone="accent">{tg('badges.vip')}</Badge> : null}
            </button>
          </li>
        ))}
        {rows.length === 0 && !results.isPending ? <li className="px-4 py-6 text-center text-small text-muted">{t('noResults')}</li> : null}
      </ul>
      {canCreate ? (
        <Button variant="secondary" onClick={() => setAdding(true)}>
          <Plus className="size-4" aria-hidden />
          {t('addNew')}
        </Button>
      ) : null}
    </div>
  );
}
