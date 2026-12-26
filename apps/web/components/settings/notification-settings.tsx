'use client';

import { useTranslations } from 'next-intl';
import { NOTIFICATION_KINDS } from '@resort/shared';
import type { NotificationKind } from '@resort/shared';
import { ErrorState } from '@/components/kit/error-state';
import { PageHeader } from '@/components/kit/page-header';
import { toast } from '@/components/kit/toast';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { useNotificationPreferences, useSaveNotificationPreferences } from '@/lib/api/hooks/notifications';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';

/** Which of the notifications a person can get are also sent by email. The bell shows them all. */
export function NotificationSettings() {
  const t = useTranslations('settings.notifications');
  const message = useApiErrorMessage();
  const preferences = useNotificationPreferences();
  const save = useSaveNotificationPreferences();
  const set = (kind: NotificationKind, on: boolean) =>
    save.mutate({ email: { [kind]: on } }, { onSuccess: () => toast({ title: t('saved'), tone: 'success' }), onError: (e) => toast({ title: message(e), tone: 'danger' }) });
  const email = preferences.data?.email;
  const kinds = NOTIFICATION_KINDS.filter((k) => email?.[k] !== undefined);
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      {preferences.isError ? <ErrorState action={<Button variant="secondary" onClick={() => void preferences.refetch()}>{t('retry')}</Button>} /> : !email ? <Skeleton className="h-96 w-full rounded-card" /> : (
        <Card>
          <CardTitle>{t('email')}</CardTitle>
          <p className="mt-1 text-small text-muted">{kinds.length > 0 ? t('emailText') : t('none')}</p>
          <ul className="mt-3 divide-y divide-default">
            {kinds.map((k) => (
              <li key={k}>
                <label className="flex items-center justify-between gap-4 py-4">
                  <span className="min-w-0">
                    <span className="block text-body-strong text-ink">{t(`kinds.${k}.name`)}</span>
                    <span className="block text-small text-muted">{t(`kinds.${k}.text`)}</span>
                  </span>
                  <Switch checked={email[k]} disabled={save.isPending} onCheckedChange={(on) => set(k, on)} aria-label={t(`kinds.${k}.name`)} />
                </label>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
