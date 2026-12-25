'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Plus, Search } from 'lucide-react';
import { PRODUCT_NAME } from '@resort/shared';
import { Button } from '@/components/ui/button';
import { currentPropertyId, newBookingPath } from '@/lib/shell/paths';
import { Kbd } from './kbd';
import { Notifications } from './notifications';
import { PropertySwitcher } from './property-switcher';
import { useShell } from './shell-provider';
import { UserMenu } from './user-menu';

/** Floating top bar: logo, property pill, search, notifications, New booking, user menu. */
export function TopBar() {
  const t = useTranslations('topbar');
  const pathname = usePathname();
  const { setPaletteOpen, modKey } = useShell();
  const newBooking = newBookingPath(currentPropertyId(pathname));

  return (
    <header className="flex h-topbar shrink-0 items-center gap-3 rounded-card bg-surface px-3 shadow-card sm:px-4">
      <Link href="/" className="flex items-center gap-3 rounded-full pe-2">
        <span aria-hidden className="flex size-10 items-center justify-center rounded-full bg-accent font-display text-h2 text-accent-fg">
          {PRODUCT_NAME.charAt(0)}
        </span>
        <span className="hidden font-display text-h2 text-ink xl:inline">{PRODUCT_NAME}</span>
      </Link>

      <PropertySwitcher />

      <div className="ms-auto flex items-center gap-2 sm:gap-3">
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          aria-label={t('searchLabel')}
          className="hidden h-10 w-64 items-center gap-3 rounded-full bg-surface-2 px-4 text-small text-faint transition-colors duration-fast hover:bg-surface-3 lg:flex"
        >
          <Search className="size-4 shrink-0" aria-hidden />
          <span className="flex-1 truncate text-start">{t('search')}</span>
          <Kbd>{modKey} K</Kbd>
        </button>
        <Button variant="secondary" size="icon" aria-label={t('searchLabel')} onClick={() => setPaletteOpen(true)} className="lg:hidden">
          <Search className="size-4" aria-hidden />
        </Button>

        <Notifications />

        <Button asChild className="hidden sm:inline-flex">
          <Link href={newBooking}>
            <Plus className="size-4" aria-hidden />
            {t('newBooking')}
          </Link>
        </Button>
        <Button asChild variant="accent" size="icon" className="sm:hidden">
          <Link href={newBooking} aria-label={t('newBooking')}>
            <Plus className="size-4" aria-hidden />
          </Link>
        </Button>

        <UserMenu />
      </div>
    </header>
  );
}
