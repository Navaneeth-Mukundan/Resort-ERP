'use client';

import { useState } from 'react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { MERGE_FIELDS, formatAed } from '@resort/shared';
import type { GuestRecord, MergeField } from '@resort/shared';
import { toast } from '@/components/kit/toast';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { guestsApi, useGuestMutation } from '@/lib/api/hooks/guests';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { formatDay } from '@/lib/dates';
import { cn } from '@/lib/utils';
import { useCountries } from './country';

interface Props {
  /** Two or more guests that are the same person. */
  guests: GuestRecord[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMerged: (kept: GuestRecord) => void;
}

export function MergeDialog({ guests, open, onOpenChange, onMerged }: Props) {
  const t = useTranslations('guests.merge');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogTitle>{t('title')}</DialogTitle>
        <DialogDescription>{t('text')}</DialogDescription>
        {open && guests.length > 1 ? <MergeBody key={guests.map((g) => g.id).join()} guests={guests} onCancel={() => onOpenChange(false)} onMerged={onMerged} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function MergeBody({ guests, onCancel, onMerged }: { guests: GuestRecord[]; onCancel: () => void; onMerged: (kept: GuestRecord) => void }) {
  const t = useTranslations('guests.merge');
  const tf = useTranslations('guests.form');
  const tt = useTranslations('guests.titles');
  const tid = useTranslations('guests.idTypes');
  const format = useFormatter();
  const locale = useLocale();
  const message = useApiErrorMessage();
  const countries = useCountries();
  const merge = useGuestMutation((input: Parameters<typeof guestsApi.merge>[0]) => guestsApi.merge(input));
  // The record with the most stays is the likeliest keeper.
  const [primaryId, setPrimaryId] = useState(() => [...guests].sort((a, b) => b.stayCount - a.stayCount)[0]!.id);
  const [picked, setPicked] = useState<Partial<Record<MergeField, string>>>({});

  const label: Record<MergeField, string> = {
    title: tf('title'),
    firstName: tf('firstName'),
    lastName: tf('lastName'),
    nationality: tf('nationality'),
    idType: tf('idType'),
    idNumber: tf('idNumber'),
    idExpiry: tf('idExpiry'),
    dateOfBirth: tf('dateOfBirth'),
    phone: tf('phone'),
    email: tf('email'),
    address: tf('address'),
    company: tf('company'),
  };
  const show = (g: GuestRecord, f: MergeField): string => {
    const raw = g[f] as string;
    if (!raw) return '';
    if (f === 'nationality') return countries.name(raw);
    if (f === 'title') return tt(raw as never);
    if (f === 'idType') return tid(raw as never);
    if (f === 'idExpiry' || f === 'dateOfBirth') return formatDay(raw, locale);
    return raw;
  };

  const primary = guests.find((g) => g.id === primaryId)!;
  const others = guests.filter((g) => g.id !== primaryId);
  // A field needs a decision only when at least two guests have different, non-empty values for it.
  const conflicts = MERGE_FIELDS.filter((f) => new Set(guests.map((g) => (g[f] as string).trim()).filter(Boolean)).size > 1);
  const chosen = (f: MergeField): string => {
    const id = picked[f];
    if (id && guests.some((g) => g.id === id)) return id;
    return guests.find((g) => g.id === primaryId && (g[f] as string))?.id ?? primaryId;
  };
  const tags = [...new Set(guests.flatMap((g) => g.tags))];
  const stays = guests.reduce((n, g) => n + g.stayCount, 0);
  const spend = guests.reduce((n, g) => n + g.totalSpend, 0);

  function submit() {
    const choices: Partial<Record<MergeField, string>> = {};
    for (const f of conflicts) choices[f] = chosen(f);
    merge.mutate(
      { primaryId, duplicateIds: others.map((g) => g.id), choices },
      {
        onSuccess: (kept) => {
          toast({ title: t('done', { name: `${kept.firstName} ${kept.lastName}`, count: others.length }), tone: 'success' });
          onMerged(kept);
        },
        onError: (e) => toast({ title: message(e), tone: 'danger' }),
      },
    );
  }

  return (
    <div className="mt-6 space-y-6">
      <fieldset className="space-y-2">
        <legend className="mb-2 text-body-strong text-ink">{t('keepTitle')}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {guests.map((g) => (
            <label key={g.id} className={cn('flex cursor-pointer items-start gap-3 rounded-panel p-4 transition-colors duration-fast ease-standard', g.id === primaryId ? 'bg-accent-soft' : 'bg-surface-2 hover:bg-surface-3')}>
              <input type="radio" name="merge-primary" value={g.id} checked={g.id === primaryId} onChange={() => setPrimaryId(g.id)} className="mt-1 accent-ink" />
              <span className="min-w-0">
                <span className="block truncate text-body-strong text-ink">{g.firstName} {g.lastName}</span>
                <span className="block text-caption text-muted">{t('recordMeta', { stays: g.stayCount, date: format.dateTime(new Date(g.createdAt), { dateStyle: 'medium' }) })}</span>
                <span dir="ltr" className="block truncate text-caption text-muted">{g.phone || g.email || '—'}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {conflicts.length > 0 ? (
        <section aria-labelledby="merge-conflicts" className="space-y-3">
          <div>
            <h3 id="merge-conflicts" className="text-body-strong text-ink">{t('conflictsTitle')}</h3>
            <p className="text-small text-muted">{t('conflictsText')}</p>
          </div>
          <ul className="divide-y divide-hairline rounded-panel bg-surface-2">
            {conflicts.map((f) => (
              <li key={f} className="p-3">
                <fieldset>
                  <legend className="mb-2 text-caption text-muted">{label[f]}</legend>
                  <div className="flex flex-wrap gap-2">
                    {guests
                      .filter((g) => (g[f] as string).trim())
                      .map((g) => (
                        <label key={g.id} className={cn('flex cursor-pointer items-center gap-2 rounded-full px-4 py-1.5 text-small transition-colors duration-fast ease-standard', chosen(f) === g.id ? 'bg-ink text-bg' : 'bg-surface text-ink hover:bg-surface-3')}>
                          <input type="radio" name={`merge-${f}`} className="sr-only" checked={chosen(f) === g.id} onChange={() => setPicked((p) => ({ ...p, [f]: g.id }))} />
                          <span dir={f === 'phone' || f === 'email' || f === 'idNumber' ? 'ltr' : undefined}>{show(g, f)}</span>
                        </label>
                      ))}
                  </div>
                </fieldset>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <p className="text-small text-muted">{t('noConflicts')}</p>
      )}

      <section aria-labelledby="merge-result" className="space-y-2 rounded-panel bg-surface-2 p-4 text-small text-muted">
        <h3 id="merge-result" className="text-body-strong text-ink">{t('resultTitle')}</h3>
        <p>{t('resultCombined', { stays, spend: formatAed(spend), tags: tags.length })}</p>
        <p>{t('resultKept', { name: `${primary.firstName} ${primary.lastName}`, count: others.length })}</p>
      </section>

      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onCancel}>{t('cancel')}</Button>
        <Button type="button" onClick={submit} loading={merge.isPending}>{t('confirm', { total: guests.length })}</Button>
      </DialogFooter>
    </div>
  );
}
