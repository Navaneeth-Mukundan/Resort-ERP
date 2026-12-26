'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { Ban, Bell, CalendarPlus, FileWarning, MoonStar, Settings2, Wallet, WalletCards } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { formatAed } from '@resort/shared';
import type { NotificationKind, NotificationRecord } from '@resort/shared';
import { useStamp } from '@/components/bookings/use-stamp';
import { Button } from '@/components/ui/button';
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useMarkRead, useNotifications } from '@/lib/api/hooks/notifications';
import { formatDay } from '@/lib/dates';
import { propertyPath } from '@/lib/shell/paths';
import { useShellProperties } from '@/lib/shell/use-shell-properties';
import { cn } from '@/lib/utils';

const LOOK: Record<NotificationKind, [LucideIcon, string]> = {
  website_booking: [CalendarPlus, 'bg-success-soft text-success'],
  booking_cancelled: [Ban, 'bg-danger-soft text-danger'],
  deposit_unpaid: [Wallet, 'bg-warning-soft text-warning'],
  expense_approval: [WalletCards, 'bg-info-soft text-info'],
  document_expiring: [FileWarning, 'bg-warning-soft text-warning'],
  night_audit: [MoonStar, 'bg-lavender-soft text-lavender'],
};

/** The values of a notification as the reader's language writes them. */
function useWords() {
  const t = useTranslations('notifications.kinds');
  const td = useTranslations('employees.documentTypes');
  const locale = useLocale();
  return ({ kind, data }: NotificationRecord) => {
    const day = (key: string) => formatDay(String(data[key]), locale);
    const amount = 'amount' in data ? formatAed(Number(data.amount)) : '';
    if (kind === 'document_expiring') {
      const document = td(data.document as 'passport');
      return { title: String(data.employee), text: Number(data.daysLeft) < 0 ? t('documentExpired', { document, day: day('date') }) : t('documentExpires', { document, day: day('date') }) };
    }
    if (kind === 'night_audit') return { title: t('night_audit.title'), text: t('night_audit.text', { day: day('date') }) };
    if (kind === 'expense_approval') return { title: t('expense_approval.title'), text: t('expense_approval.text', { by: String(data.by), amount, category: String(data.category) }) };
    return { title: t(`${kind}.title`), text: t(`${kind}.text`, { guest: String(data.guest), number: String(data.number), arrival: day('arrival'), amount }) };
  };
}

/** Bell with a coral count of what is unread, and the latest notifications of every property the person works at. */
export function Notifications() {
  const t = useTranslations('notifications');
  const tb = useTranslations('topbar');
  const words = useWords();
  const stamp = useStamp();
  const { all, current, fallbackSlug } = useShellProperties();
  const list = useNotifications().data ?? { items: [], unread: 0 };
  const markRead = useMarkRead();
  const here = current?.slug ?? fallbackSlug ?? '';
  const propertyOf = (id: string) => all.find((p) => p.id === id);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={list.unread > 0 ? tb('notificationsUnread', { count: list.unread }) : tb('notifications')}
          className="relative flex size-10 items-center justify-center rounded-full bg-surface-2 text-ink transition-colors duration-fast hover:bg-surface-3"
        >
          <Bell className="size-4" aria-hidden />
          {list.unread > 0 ? <span aria-hidden className="absolute end-0 top-0 flex h-4 min-w-4 items-center justify-center rounded-full bg-coral px-1 text-caption text-bg">{list.unread > 99 ? '99+' : list.unread}</span> : null}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={16} className="w-96 max-w-(--radix-popover-content-available-width) p-0">
        <div className="flex min-h-14 items-center justify-between gap-2 ps-5 pe-3">
          <h2 className="text-h2 text-ink">{t('title')}</h2>
          {list.unread > 0 ? <Button variant="ghost" size="sm" loading={markRead.isPending} onClick={() => markRead.mutate(undefined)}>{t('markAllRead')}</Button> : null}
        </div>
        {list.items.length === 0 ? <p className="px-5 pb-5 text-small text-muted">{t('empty')}</p> : (
          <ul className="max-h-96 divide-y divide-default overflow-y-auto border-t border-default">
            {list.items.map((n) => {
              const [Icon, tone] = LOOK[n.kind];
              const { title, text } = words(n);
              const property = propertyOf(n.propertyId);
              return (
                <li key={n.id}>
                  <PopoverClose asChild>
                    <Link href={propertyPath(property?.slug ?? here, n.path)} onClick={() => !n.read && markRead.mutate([n.id])} className="flex gap-3 px-5 py-3 hover:bg-surface-2">
                      <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-full', tone)}><Icon className="size-4" aria-hidden /></span>
                      <span className="min-w-0 flex-1">
                        <span className={cn('block text-ink', n.read ? 'text-body' : 'text-body-strong')}>{title}</span>
                        <span className="block text-small text-muted">{text}</span>
                        <span className="block text-caption text-faint">{all.length > 1 && property ? t('where', { at: stamp(n.createdAt), property: property.name }) : stamp(n.createdAt)}</span>
                      </span>
                      {n.read ? null : <span className="mt-2 size-2 shrink-0 rounded-full bg-coral"><span className="sr-only">{t('unread')}</span></span>}
                    </Link>
                  </PopoverClose>
                </li>
              );
            })}
          </ul>
        )}
        <div className="border-t border-default p-2">
          <PopoverClose asChild>
            <Link href={propertyPath(here, 'settings/notifications')} className="flex items-center gap-2 rounded-full px-3 py-2 text-small text-muted hover:bg-surface-2 hover:text-ink">
              <Settings2 className="size-4" aria-hidden />
              {t('settings')}
            </Link>
          </PopoverClose>
        </div>
      </PopoverContent>
    </Popover>
  );
}
