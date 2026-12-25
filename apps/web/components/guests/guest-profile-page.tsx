'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { ArrowLeft, Ban, CalendarClock, GitMerge, Pencil, ShieldOff, Trash2 } from 'lucide-react';
import { formatAed } from '@resort/shared';
import type { GuestRecord } from '@resort/shared';
import { Avatar } from '@/components/kit/avatar';
import { ConfirmDialog } from '@/components/kit/confirm-dialog';
import { Drawer } from '@/components/kit/drawer';
import { EmptyState } from '@/components/kit/empty-state';
import { ErrorState } from '@/components/kit/error-state';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardEyebrow, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { guestsApi, useGuest, useGuestDuplicates, useGuestMutation } from '@/lib/api/hooks/guests';
import { ApiError } from '@/lib/api/errors';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';
import { formatDay } from '@/lib/dates';
import { propertyPath } from '@/lib/shell/paths';
import { useCountries } from './country';
import { GuestForm } from './guest-form';
import { GuestIdSection } from './guest-id-section';
import { MergeDialog } from './merge-dialog';

export function GuestProfilePage({ guestId }: { guestId: string }) {
  const t = useTranslations('guests.profile');
  const guest = useGuest(guestId);
  const property = useCurrentProperty();
  const slug = property?.slug ?? '';
  const back = (
    <Link href={propertyPath(slug, 'guests')} className="mb-4 inline-flex items-center gap-2 text-small text-muted hover:text-ink">
      <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
      {t('back')}
    </Link>
  );
  if (guest.isError) {
    const missing = guest.error instanceof ApiError && guest.error.status === 404;
    return (
      <>
        {back}
        <ErrorState description={missing ? t('notFound') : t('loadError')} action={missing ? undefined : <Button variant="secondary" onClick={() => void guest.refetch()}>{t('retry')}</Button>} />
      </>
    );
  }
  if (!guest.data) {
    return (
      <>
        {back}
        <Skeleton className="mb-6 h-20 rounded-card" />
        <Skeleton className="h-96 rounded-card" />
      </>
    );
  }
  return (
    <>
      {back}
      <Profile guest={guest.data} slug={slug} />
    </>
  );
}

function Profile({ guest, slug }: { guest: GuestRecord; slug: string }) {
  const t = useTranslations('guests.profile');
  const tb = useTranslations('guests.badges');
  const tt = useTranslations('guests.titles');
  const format = useFormatter();
  const locale = useLocale();
  const router = useRouter();
  const message = useApiErrorMessage();
  const countries = useCountries();
  const { can } = useSession();
  const canManage = can('guests.manage');
  const duplicates = useGuestDuplicates(guest.id);
  const [editing, setEditing] = useState(false);
  const [blacklisting, setBlacklisting] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonBad, setReasonBad] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [merging, setMerging] = useState(false);
  const [serverFields, setServerFields] = useState<string[]>([]);

  const update = useGuestMutation((input: Parameters<typeof guestsApi.update>[1]) => guestsApi.update(guest.id, input));
  const blacklist = useGuestMutation((r: string) => guestsApi.blacklist(guest.id, r));
  const unblacklist = useGuestMutation(() => guestsApi.unblacklist(guest.id));
  const remove = useGuestMutation(() => guestsApi.remove(guest.id));
  const name = `${guest.firstName} ${guest.lastName}`;
  const matches = duplicates.data ?? [];

  const details: { label: string; value: string }[] = [
    { label: t('nationality'), value: countries.name(guest.nationality) },
    { label: t('dateOfBirth'), value: guest.dateOfBirth ? formatDay(guest.dateOfBirth, locale) : '' },
    { label: t('phone'), value: guest.phone },
    { label: t('email'), value: guest.email },
    { label: t('company'), value: guest.company },
    { label: t('address'), value: guest.address },
  ];

  return (
    <>
      <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-4">
          <Avatar name={name} size="lg" />
          <div>
            <h1 className="font-display text-display text-ink">{guest.title ? `${tt(guest.title)} ${name}` : name}</h1>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-body text-muted">
              {t('since', { date: format.dateTime(new Date(guest.createdAt), { dateStyle: 'medium' }) })}
              {guest.blacklisted ? <Badge tone="danger">{tb('blacklisted')}</Badge> : null}
              {guest.vip ? <Badge tone="accent">{tb('vip')}</Badge> : null}
              {guest.stayCount >= 2 ? <Badge tone="lavender">{tb('repeat')}</Badge> : null}
            </p>
          </div>
        </div>
        {canManage ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setEditing(true)}>
              <Pencil className="size-4" aria-hidden />
              {t('edit')}
            </Button>
            {guest.blacklisted ? (
              <Button
                variant="outline"
                loading={unblacklist.isPending}
                onClick={() => unblacklist.mutate(undefined, { onSuccess: () => toast({ title: t('unblacklisted'), tone: 'success' }), onError: (e) => toast({ title: message(e), tone: 'danger' }) })}
              >
                <ShieldOff className="size-4" aria-hidden />
                {t('unblacklist')}
              </Button>
            ) : (
              <Button variant="outline" onClick={() => setBlacklisting(true)}>
                <Ban className="size-4" aria-hidden />
                {t('blacklist')}
              </Button>
            )}
            <Button variant="ghost" onClick={() => setDeleting(true)}>
              <Trash2 className="size-4" aria-hidden />
              {t('delete')}
            </Button>
          </div>
        ) : null}
      </header>

      {guest.blacklisted ? (
        <div role="alert" className="mb-4 flex items-start gap-3 rounded-panel bg-danger-soft p-4 text-danger">
          <Ban className="mt-0.5 size-5 shrink-0" aria-hidden />
          <div>
            <p className="text-body-strong">{t('blacklistedTitle')}</p>
            <p className="text-small">{t('blacklistedReason', { reason: guest.blacklistReason })}</p>
          </div>
        </div>
      ) : null}

      {matches.length > 0 ? (
        <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-panel bg-warning-soft p-4 text-warning">
          <div className="flex items-start gap-3">
            <GitMerge className="mt-0.5 size-5 shrink-0" aria-hidden />
            <div>
              <p className="text-body-strong">{t('duplicateTitle', { count: matches.length })}</p>
              <p className="text-small">{t('duplicateText', { names: format.list(matches.map((m) => `${m.guest.firstName} ${m.guest.lastName}`), { type: 'conjunction' }) })}</p>
            </div>
          </div>
          {canManage ? <Button variant="outline" onClick={() => setMerging(true)}>{t('reviewMerge')}</Button> : null}
        </div>
      ) : null}

      <div className="grid gap-gutter xl:grid-cols-3">
        <div className="space-y-gutter xl:col-span-2">
          <Card className="space-y-4">
            <CardTitle>{t('details')}</CardTitle>
            <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
              {details.map((d) => (
                <div key={d.label}>
                  <dt className="text-caption text-muted">{d.label}</dt>
                  <dd dir={d.label === t('phone') || d.label === t('email') ? 'ltr' : undefined} className="text-start text-body text-ink">{d.value || '—'}</dd>
                </div>
              ))}
            </dl>
          </Card>
          <GuestIdSection guest={guest} />
          <Card className="space-y-4">
            <CardTitle>{t('preferencesNotes')}</CardTitle>
            <div className="grid gap-6 sm:grid-cols-2">
              <div>
                <CardEyebrow>{t('preferences')}</CardEyebrow>
                <p className="mt-1 whitespace-pre-line text-body text-ink">{guest.preferences || '—'}</p>
              </div>
              <div>
                <CardEyebrow>{t('notes')}</CardEyebrow>
                <p className="mt-1 whitespace-pre-line text-body text-ink">{guest.notes || '—'}</p>
              </div>
            </div>
          </Card>
        </div>

        <div className="space-y-gutter">
          <Card>
            <dl className="grid grid-cols-2 gap-4">
              <div>
                <dt className="text-caption text-muted">{t('stays')}</dt>
                <dd className="text-display text-ink">{guest.stayCount}</dd>
              </div>
              <div>
                <dt className="text-caption text-muted">{t('totalSpend')}</dt>
                <dd className="text-h1 text-ink">{formatAed(guest.totalSpend)}</dd>
              </div>
            </dl>
          </Card>
          <Card className="space-y-2">
            <CardTitle>{t('stayHistory')}</CardTitle>
            <EmptyState icon={CalendarClock} title={t('stayHistoryEmpty')} className="py-6" />
          </Card>
          <Card className="space-y-3">
            <CardTitle>{t('tags')}</CardTitle>
            {guest.tags.length === 0 ? (
              <p className="text-small text-muted">{t('noTags')}</p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {guest.tags.map((x) => (
                  <li key={x}><Badge>{x}</Badge></li>
                ))}
              </ul>
            )}
            <p className="text-caption text-muted">{guest.marketingConsent ? t('marketingYes') : t('marketingNo')}</p>
          </Card>
        </div>
      </div>

      <Drawer open={editing} onOpenChange={setEditing} title={t('editTitle', { name })} className="max-w-2xl">
        {editing ? (
          <GuestForm
            initial={guest}
            canSeeIds={can('guests.idDocuments.view')}
            submitLabel={t('save')}
            submitting={update.isPending}
            serverFields={serverFields}
            onCancel={() => setEditing(false)}
            onSubmit={(values) =>
              update.mutate(values, {
                onSuccess: () => {
                  toast({ title: t('saved'), tone: 'success' });
                  setEditing(false);
                },
                onError: (e) => {
                  setServerFields(e instanceof ApiError && e.fields ? Object.keys(e.fields) : []);
                  toast({ title: message(e), tone: 'danger' });
                },
              })
            }
          />
        ) : null}
      </Drawer>

      <Dialog open={blacklisting} onOpenChange={setBlacklisting}>
        <DialogContent>
          <DialogTitle>{t('blacklistTitle', { name })}</DialogTitle>
          <DialogDescription>{t('blacklistText')}</DialogDescription>
          <form
            noValidate
            className="mt-6 space-y-6"
            onSubmit={(e) => {
              e.preventDefault();
              if (reason.trim().length < 3) return setReasonBad(true);
              setReasonBad(false);
              blacklist.mutate(reason.trim(), {
                onSuccess: () => {
                  toast({ title: t('blacklisted'), tone: 'success' });
                  setBlacklisting(false);
                  setReason('');
                },
                onError: (err) => toast({ title: message(err), tone: 'danger' }),
              });
            }}
          >
            <Field label={t('reason')} invalid={reasonBad}>
              {(p) => <Textarea {...p} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />}
            </Field>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setBlacklisting(false)}>{t('cancel')}</Button>
              <Button type="submit" variant="danger" loading={blacklist.isPending}>{t('blacklistConfirm')}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('deleteTitle', { name })}
        description={t('deleteText')}
        confirmLabel={t('deleteConfirm')}
        loading={remove.isPending}
        onConfirm={() =>
          remove.mutate(undefined, {
            onSuccess: () => {
              toast({ title: t('deleted'), tone: 'success' });
              router.push(propertyPath(slug, 'guests'));
            },
            onError: (e) => toast({ title: message(e), tone: 'danger' }),
          })
        }
      />

      <MergeDialog
        guests={[guest, ...matches.map((m) => m.guest)]}
        open={merging}
        onOpenChange={setMerging}
        onMerged={() => setMerging(false)}
      />
    </>
  );
}
