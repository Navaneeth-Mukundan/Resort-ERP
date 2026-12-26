'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import {
  ArrowRight,
  Building2,
  ConciergeBell,
  Languages,
  PanelLeft,
  Plus,
  Receipt,
  Rows3,
  Search,
  SunMoon,
  UserPlus,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { LOCALE_COOKIE } from '@/lib/i18n/config';
import type { Locale } from '@/lib/i18n/config';
import { COMMAND_GROUP_ORDER, filterCommands, groupCommands } from '@/lib/shell/commands';
import type { Command, CommandGroup } from '@/lib/shell/commands';
import { navItems } from '@/lib/shell/nav';
import { PROPERTIES_PATH, newBookingPath, propertyPath, switchPropertyPath } from '@/lib/shell/paths';
import { useShellProperties } from '@/lib/shell/use-shell-properties';
import { useTheme } from '@/lib/theme/theme-provider';
import { cn } from '@/lib/utils';
import { Kbd } from './kbd';
import { useShell } from './shell-provider';

const groupIcon: Record<CommandGroup, LucideIcon> = {
  actions: Plus,
  pages: ArrowRight,
  properties: Building2,
  preferences: SunMoon,
};

/** Ctrl/⌘ K palette: jump to any page, quick actions, switch property, toggle preferences. */
export function CommandPalette() {
  const t = useTranslations();
  const router = useRouter();
  const pathname = usePathname();
  const locale = useLocale() as Locale;
  const { paletteOpen, setPaletteOpen, toggleRail, modKey } = useShell();
  const { theme, setTheme, density, setDensity } = useTheme();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const { open: openList, fallbackSlug } = useShellProperties();
  const propertyId = fallbackSlug;

  const commands = useMemo<Command[]>(() => {
    const go = (href: string) => () => router.push(href);
    const here = (build: (slug: string) => string): string => (propertyId ? build(propertyId) : PROPERTIES_PATH);
    const list: Command[] = [
      { id: 'a-new-booking', group: 'actions', label: t('palette.actions.newBooking'), keywords: 'reservation create add', run: go(here(newBookingPath)) },
      { id: 'a-check-in', group: 'actions', label: t('palette.actions.checkIn'), keywords: 'arrival front desk', run: go(here((id) => propertyPath(id, 'front-desk'))) },
      { id: 'a-add-expense', group: 'actions', label: t('palette.actions.addExpense'), keywords: 'cost spend vendor', run: go(here((id) => `${propertyPath(id, 'expenses')}?add=1`)) },
      { id: 'a-new-guest', group: 'actions', label: t('palette.actions.newGuest'), keywords: 'customer profile', run: go(here((id) => propertyPath(id, 'guests'))) },
      ...navItems.map<Command>((i) => ({
        id: `p-${i.slug}`,
        group: 'pages',
        label: t(`nav.items.${i.slug}`),
        keywords: i.slug.replace('-', ' '),
        run: go(here((id) => propertyPath(id, i.slug))),
      })),
      ...(openList.length > 1 ? openList : []).map<Command>((p) => ({
        id: `s-${p.id}`,
        group: 'properties',
        label: t('palette.switchTo', { name: p.name }),
        keywords: `${p.location} property`,
        run: go(switchPropertyPath(pathname, p.slug)),
      })),
      { id: 'x-theme', group: 'preferences', label: t('palette.preferences.toggleTheme'), keywords: 'dark light mode', run: () => setTheme(theme === 'dark' ? 'light' : 'dark') },
      { id: 'x-density', group: 'preferences', label: t('palette.preferences.toggleDensity'), keywords: 'compact comfortable rows', run: () => setDensity(density === 'compact' ? 'comfortable' : 'compact') },
      {
        id: 'x-language',
        group: 'preferences',
        label: t('palette.preferences.toggleLanguage'),
        keywords: 'arabic english rtl',
        run: () => {
          document.cookie = `${LOCALE_COOKIE}=${locale === 'ar' ? 'en' : 'ar'}; path=/; max-age=31536000; samesite=lax`;
          router.refresh();
        },
      },
      { id: 'x-rail', group: 'preferences', label: t('palette.preferences.toggleRail'), keywords: 'sidebar menu', run: toggleRail },
    ];
    return list;
  }, [t, router, pathname, propertyId, openList, theme, setTheme, density, setDensity, locale, toggleRail]);

  const filtered = useMemo(() => filterCommands(commands, query), [commands, query]);
  const groups = useMemo(() => groupCommands(filtered), [filtered]);
  // Flat, display-ordered list for keyboard navigation.
  const flat = useMemo(() => COMMAND_GROUP_ORDER.flatMap((g) => groups.find((x) => x.group === g)?.items ?? []), [groups]);

  useEffect(() => {
    if (!paletteOpen) {
      setQuery('');
      setActive(0);
    }
  }, [paletteOpen]);
  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const choose = (command: Command | undefined) => {
    if (!command) return;
    setPaletteOpen(false);
    command.run();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => (flat.length ? (i + 1) % flat.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (flat.length ? (i - 1 + flat.length) % flat.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(flat[active]);
    }
  };

  const groupLabels: Record<CommandGroup, string> = {
    actions: t('palette.groups.actions'),
    pages: t('palette.groups.pages'),
    properties: t('palette.groups.properties'),
    preferences: t('palette.groups.preferences'),
  };

  let index = -1;
  return (
    <DialogPrimitive.Root open={paletteOpen} onOpenChange={setPaletteOpen}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-palette animate-fade-in bg-scrim" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed inset-x-4 top-20 z-palette mx-auto max-w-xl animate-dialog-in overflow-hidden rounded-card bg-surface shadow-overlay"
        >
          <DialogPrimitive.Title className="sr-only">{t('palette.title')}</DialogPrimitive.Title>
          <div className="flex items-center gap-3 border-b border-default px-5">
            <Search className="size-5 shrink-0 text-faint" aria-hidden />
            <input
              autoFocus
              role="combobox"
              aria-expanded
              aria-controls={listId}
              aria-activedescendant={flat[active] ? `${listId}-${flat[active].id}` : undefined}
              aria-label={t('palette.title')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder={t('palette.placeholder')}
              className="h-14 flex-1 bg-transparent text-body text-ink focus-visible:shadow-none"
            />
            <Kbd>Esc</Kbd>
          </div>

          <ul ref={listRef} id={listId} role="listbox" className="max-h-96 overflow-y-auto p-2">
            {flat.length === 0 ? (
              <li className="px-4 py-10 text-center text-small text-muted">{t('palette.empty')}</li>
            ) : (
              groups.map(({ group, items }) => (
                <li key={group} role="presentation">
                  <p className="px-3 pb-1 pt-3 text-caption text-faint">{groupLabels[group]}</p>
                  <ul role="presentation">
                    {items.map((c) => {
                      index += 1;
                      const i = index;
                      const Icon = c.id === 'a-check-in' ? ConciergeBell : c.id === 'a-add-expense' ? Receipt : c.id === 'a-new-guest' ? UserPlus : c.id === 'x-language' ? Languages : c.id === 'x-rail' ? PanelLeft : c.id === 'x-density' ? Rows3 : groupIcon[group];
                      return (
                        <li
                          key={c.id}
                          id={`${listId}-${c.id}`}
                          role="option"
                          aria-selected={i === active}
                          onMouseMove={() => setActive(i)}
                          onClick={() => choose(c)}
                          className={cn(
                            'flex cursor-pointer items-center gap-3 rounded-input px-3 py-2.5 text-body text-ink',
                            i === active && 'bg-surface-2',
                          )}
                        >
                          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-surface-3 text-muted">
                            <Icon className="size-4 rtl:-scale-x-100" aria-hidden />
                          </span>
                          <span className="flex-1 truncate">{c.label}</span>
                          {i === active ? <Kbd>↵</Kbd> : null}
                        </li>
                      );
                    })}
                  </ul>
                </li>
              ))
            )}
          </ul>

          <div className="flex items-center gap-4 border-t border-default px-5 py-3 text-caption text-faint">
            <span className="flex items-center gap-1.5"><Kbd>↑</Kbd><Kbd>↓</Kbd>{t('palette.hintNavigate')}</span>
            <span className="flex items-center gap-1.5"><Kbd>↵</Kbd>{t('palette.hintSelect')}</span>
            <span className="ms-auto hidden items-center gap-1.5 sm:flex"><Kbd>{modKey} K</Kbd>{t('palette.hintClose')}</span>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
