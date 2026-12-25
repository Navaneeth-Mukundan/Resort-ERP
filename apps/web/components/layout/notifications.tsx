'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Bell, CalendarClock, FileWarning, Globe } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

const sample = [
  { key: 'websiteBooking', icon: Globe },
  { key: 'unpaidDeposit', icon: CalendarClock },
  { key: 'documentExpiring', icon: FileWarning },
] as const;

/** Bell with a coral count dot; the list is placeholder data until step 17. */
export function Notifications() {
  const t = useTranslations();
  const [unread, setUnread] = useState<number>(2);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={unread > 0 ? t('topbar.notificationsUnread', { count: unread }) : t('topbar.notifications')}
          className="relative flex size-10 items-center justify-center rounded-full bg-surface-2 text-ink transition-colors duration-fast hover:bg-surface-3"
        >
          <Bell className="size-4" aria-hidden />
          {unread > 0 ? (
            <span aria-hidden className="absolute end-0.5 top-0.5 flex size-4 items-center justify-center rounded-full bg-coral text-caption text-bg">
              {unread}
            </span>
          ) : null}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="flex items-center justify-between px-5 pb-2 pt-4">
          <h2 className="text-h2 text-ink">{t('notifications.title')}</h2>
          <Button variant="ghost" size="sm" disabled={unread === 0} onClick={() => setUnread(0)}>
            {t('notifications.markAllRead')}
          </Button>
        </div>
        <ul className="divide-y divide-default pb-2">
          {sample.map(({ key, icon: Icon }, i) => (
            <li key={key} className="flex gap-3 px-5 py-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-surface-2 text-ink">
                <Icon className="size-4" aria-hidden />
              </span>
              <div className="min-w-0">
                <p className={cn('text-body-strong text-ink', i >= unread && 'text-muted')}>{t(`notifications.items.${key}.title`)}</p>
                <p className="text-small text-muted">{t(`notifications.items.${key}.body`)}</p>
                <p className="mt-0.5 text-caption text-faint">{t(`notifications.items.${key}.time`)}</p>
              </div>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
