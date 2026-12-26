'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Ellipsis, X } from 'lucide-react';
import { findNavItem, navItems, primaryMobileSlugs } from '@/lib/shell/nav';
import { parsePath, propertyPath } from '@/lib/shell/paths';
import { useShellProperties } from '@/lib/shell/use-shell-properties';
import { cn } from '@/lib/utils';
import { useShell } from './shell-provider';

/** Below 1024px the rail becomes a floating bottom bar: 4 destinations plus "More". */
export function BottomBar() {
  const t = useTranslations('nav');
  const pathname = usePathname();
  const { moreOpen, setMoreOpen } = useShell();
  const propertyId = useShellProperties().fallbackSlug ?? '';
  const parsed = parsePath(pathname);
  const activeSlug = parsed.kind === 'property' ? parsed.slug : undefined;
  const primary = primaryMobileSlugs.map((s) => findNavItem(s)).filter((i) => i !== undefined);
  const moreItems = navItems.filter((i) => !primaryMobileSlugs.includes(i.slug));
  const moreActive = moreItems.some((i) => i.slug === activeSlug);

  const itemClass = (active: boolean) =>
    cn(
      'flex h-12 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-full text-caption transition-colors duration-fast ease-standard',
      active ? 'bg-surface-2 text-ink' : 'text-muted hover:text-ink',
    );

  return (
    <>
      <nav
        aria-label={t('primary')}
        className="fixed inset-x-4 bottom-4 z-sticky flex h-16 items-center rounded-card bg-surface px-1 shadow-card lg:hidden print:hidden"
      >
        {primary.map((item) => {
          const Icon = item.icon;
          const active = activeSlug === item.slug;
          return (
            <Link key={item.slug} href={propertyPath(propertyId, item.slug)} aria-current={active ? 'page' : undefined} className={itemClass(active)}>
              <Icon className="size-5" aria-hidden />
              <span className="max-w-full truncate">{t(`items.${item.slug}`)}</span>
            </Link>
          );
        })}
        <button type="button" onClick={() => setMoreOpen(true)} className={itemClass(moreActive)}>
          <Ellipsis className="size-5" aria-hidden />
          <span>{t('more')}</span>
        </button>
      </nav>

      <DialogPrimitive.Root open={moreOpen} onOpenChange={setMoreOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-overlay animate-fade-in bg-scrim" />
          <DialogPrimitive.Content className="fixed inset-x-4 bottom-4 z-modal animate-fade-up rounded-card bg-surface p-5 shadow-overlay">
            <div className="mb-4 flex items-center justify-between">
              <DialogPrimitive.Title className="text-h1 text-ink">{t('more')}</DialogPrimitive.Title>
              <DialogPrimitive.Description className="sr-only">{t('primary')}</DialogPrimitive.Description>
              <DialogPrimitive.Close aria-label={t('more')} className="rounded-full p-2 text-muted hover:bg-surface-2 hover:text-ink">
                <X className="size-4" aria-hidden />
              </DialogPrimitive.Close>
            </div>
            <ul className="grid grid-cols-3 gap-3">
              {moreItems.map((item) => {
                const Icon = item.icon;
                const active = activeSlug === item.slug;
                return (
                  <li key={item.slug}>
                    <Link
                      href={propertyPath(propertyId, item.slug)}
                      onClick={() => setMoreOpen(false)}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'flex flex-col items-center gap-2 rounded-panel p-3 text-small',
                        active ? 'bg-surface-3 text-ink' : 'bg-surface-2 text-muted hover:text-ink',
                      )}
                    >
                      <Icon className="size-5" aria-hidden />
                      <span className="max-w-full truncate">{t(`items.${item.slug}`)}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  );
}
