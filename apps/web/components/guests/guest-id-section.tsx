'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Eye, ShieldCheck, Trash2 } from 'lucide-react';
import { ID_SIDES } from '@resort/shared';
import type { GuestRecord, IdSide } from '@resort/shared';
import { ConfirmDialog } from '@/components/kit/confirm-dialog';
import { IdScanUpload } from '@/components/kit/id-scan-upload';
import type { IdScanValue } from '@/components/kit/id-scan-upload';
import { toast } from '@/components/kit/toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { guestsApi, useGuestMutation } from '@/lib/api/hooks/guests';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';
import { formatDay } from '@/lib/dates';
import { idExpiryState } from './id-status';

/** ID type, number, expiry and the front and back images. Viewing an image asks the server for a short link, which is logged. */
export function GuestIdSection({ guest }: { guest: GuestRecord }) {
  const t = useTranslations('guests.id');
  const tid = useTranslations('guests.idTypes');
  const tstatus = useTranslations('guests.idStatus');
  const locale = useLocale();
  const message = useApiErrorMessage();
  const { can } = useSession();
  const canManage = can('guests.manage');
  const canView = can('guests.idDocuments.view');
  const [files, setFiles] = useState<IdScanValue>({});
  const [viewing, setViewing] = useState<{ side: IdSide; url: string; mimeType: string } | null>(null);
  const [removing, setRemoving] = useState<{ id: string; side: IdSide } | null>(null);
  const upload = useGuestMutation(async (input: IdScanValue) => {
    let last: GuestRecord | undefined;
    for (const side of ID_SIDES) {
      const file = input[side];
      if (file) last = await guestsApi.addDocument(guest.id, side, file);
    }
    return last;
  });
  const remove = useGuestMutation((docId: string) => guestsApi.removeDocument(guest.id, docId));
  const state = idExpiryState(guest.idExpiry);
  const docOf = (side: IdSide) => guest.documents.find((d) => d.side === side);

  async function view(side: IdSide) {
    const doc = docOf(side);
    if (!doc) return;
    try {
      const link = await guestsApi.documentUrl(guest.id, doc.id);
      if (link.mimeType === 'application/pdf') {
        window.open(link.url, '_blank', 'noopener');
      } else {
        setViewing({ side, url: link.url, mimeType: link.mimeType });
      }
    } catch (e) {
      toast({ title: message(e), tone: 'danger' });
    }
  }

  const pending = Boolean(files.front || files.back);
  return (
    <Card className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle>{t('title')}</CardTitle>
          <p className="mt-1 flex items-center gap-2 text-small text-muted">
            <ShieldCheck className="size-4" aria-hidden />
            {t('protected')}
          </p>
        </div>
        {state === 'expired' ? <Badge tone="danger">{tstatus('expired')}</Badge> : state === 'soon' ? <Badge tone="warning">{tstatus('soon')}</Badge> : null}
      </div>

      <dl className="grid gap-4 sm:grid-cols-3">
        <div>
          <dt className="text-caption text-muted">{t('type')}</dt>
          <dd className="text-body text-ink">{guest.idType ? tid(guest.idType) : '—'}</dd>
        </div>
        <div>
          <dt className="text-caption text-muted">{t('number')}</dt>
          <dd dir="ltr" className="text-start text-body tabular-nums text-ink">{guest.idNumber || '—'}</dd>
        </div>
        <div>
          <dt className="text-caption text-muted">{t('expiry')}</dt>
          <dd className="text-body tabular-nums text-ink">{guest.idExpiry ? formatDay(guest.idExpiry, locale) : '—'}</dd>
        </div>
      </dl>

      <ul className="grid gap-4 sm:grid-cols-2">
        {ID_SIDES.map((side) => {
          const doc = docOf(side);
          return (
            <li key={side} className="flex items-center justify-between gap-3 rounded-panel bg-surface-2 p-4">
              <div>
                <p className="text-body-strong text-ink">{t(side)}</p>
                <p className="text-caption text-muted">{doc ? t('stored') : t('missing')}</p>
              </div>
              {doc ? (
                <div className="flex">
                  {canView ? (
                    <Button variant="outline" size="sm" onClick={() => void view(side)}>
                      <Eye className="size-4" aria-hidden />
                      {t('view')}
                    </Button>
                  ) : null}
                  {canManage ? (
                    <Button variant="ghost" size="icon" aria-label={t('removeImage', { side: t(side) })} onClick={() => setRemoving({ id: doc.id, side })}>
                      <Trash2 className="size-4" aria-hidden />
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      {canManage ? (
        <div className="space-y-4 border-t border-default pt-6">
          <p className="text-body-strong text-ink">{t('uploadTitle')}</p>
          <IdScanUpload value={files} onChange={setFiles} />
          {pending ? (
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setFiles({})}>{t('discard')}</Button>
              <Button
                loading={upload.isPending}
                onClick={() =>
                  upload.mutate(files, {
                    onSuccess: () => {
                      toast({ title: t('uploaded'), tone: 'success' });
                      setFiles({});
                    },
                    onError: (e) => toast({ title: message(e), tone: 'danger' }),
                  })
                }
              >
                {t('save')}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      <Dialog open={viewing !== null} onOpenChange={(open) => !open && setViewing(null)}>
        <DialogContent className="max-w-3xl">
          <DialogTitle>{viewing ? t('viewTitle', { side: t(viewing.side) }) : ''}</DialogTitle>
          <DialogDescription>{t('viewLogged')}</DialogDescription>
          {viewing ? <img src={viewing.url} alt={t('viewAlt', { side: t(viewing.side), name: `${guest.firstName} ${guest.lastName}` })} className="mt-4 max-h-96 w-full rounded-panel bg-surface-2 object-contain" /> : null}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={t('removeTitle', { side: removing ? t(removing.side) : '' })}
        description={t('removeText')}
        confirmLabel={t('removeConfirm')}
        loading={remove.isPending}
        onConfirm={() =>
          removing &&
          remove.mutate(removing.id, {
            onSuccess: () => {
              toast({ title: t('removed'), tone: 'success' });
              setRemoving(null);
            },
            onError: (e) => toast({ title: message(e), tone: 'danger' }),
          })
        }
      />
    </Card>
  );
}
