'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { Bell, FileWarning } from 'lucide-react';
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useExpiringDocuments } from '@/lib/api/hooks/employees';
import { useSession } from '@/lib/auth/session';
import { formatDay } from '@/lib/dates';
import { propertyPath } from '@/lib/shell/paths';
import { useShellProperties } from '@/lib/shell/use-shell-properties';
import { cn } from '@/lib/utils';

const SHOWN = 6;

/** Bell with a coral count dot: staff documents that expired or are about to. Other alerts arrive in step 17. */
export function Notifications() {
  const t = useTranslations();
  const locale = useLocale();
  const { can } = useSession();
  const { all, current, fallbackSlug } = useShellProperties();
  const documents = useExpiringDocuments('', can('employees.documents.view')).data ?? [];
  const slugOf = (propertyId: string) => all.find((p) => p.id === propertyId)?.slug ?? current?.slug ?? fallbackSlug ?? '';
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={documents.length > 0 ? t('topbar.notificationsUnread', { count: documents.length }) : t('topbar.notifications')}
          className="relative flex size-10 items-center justify-center rounded-full bg-surface-2 text-ink transition-colors duration-fast hover:bg-surface-3"
        >
          <Bell className="size-4" aria-hidden />
          {documents.length > 0 ? <span aria-hidden className="absolute end-0 top-0 flex h-4 min-w-4 items-center justify-center rounded-full bg-coral px-1 text-caption text-bg">{documents.length}</span> : null}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <h2 className="px-5 pb-2 pt-4 text-h2 text-ink">{t('notifications.title')}</h2>
        {documents.length === 0 ? <p className="px-5 pb-5 text-small text-muted">{t('notifications.empty')}</p> : (
          <ul className="divide-y divide-default pb-2">
            {documents.slice(0, SHOWN).map((d) => {
              const values = { document: t(`employees.documentTypes.${d.type}`), day: formatDay(d.expiryDate, locale) };
              return (
                <li key={d.id}>
                  <PopoverClose asChild>
                    <Link href={propertyPath(slugOf(d.employee.propertyId), `employees/${d.employee.id}?tab=documents`)} className="flex gap-3 px-5 py-3 hover:bg-surface-2">
                      <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-full', d.daysLeft <= 7 ? 'bg-danger-soft text-danger' : 'bg-warning-soft text-warning')}><FileWarning className="size-4" aria-hidden /></span>
                      <span className="min-w-0">
                        <span className="block truncate text-body-strong text-ink">{d.employee.name}</span>
                        <span className="block text-small text-muted">{d.daysLeft < 0 ? t('notifications.documentExpired', values) : t('notifications.documentExpires', values)}</span>
                      </span>
                    </Link>
                  </PopoverClose>
                </li>
              );
            })}
            {documents.length > SHOWN ? <li className="px-5 py-3 text-small text-muted">{t('notifications.more', { count: documents.length - SHOWN })}</li> : null}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
