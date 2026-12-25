'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Check, ChevronDown, LayoutGrid, Plus } from 'lucide-react';
import { Avatar } from '@/components/kit/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useSession } from '@/lib/auth/session';
import { NEW_PROPERTY_PATH, PROPERTIES_PATH, switchPropertyPath } from '@/lib/shell/paths';
import { useShellProperties } from '@/lib/shell/use-shell-properties';

/**
 * Property pill in the top bar. Switching keeps you on the same page type. With one property there is
 * nothing to switch to, so the pill is a plain label; people who can add properties still get a menu.
 */
export function PropertySwitcher() {
  const t = useTranslations('topbar');
  const router = useRouter();
  const pathname = usePathname();
  const { can } = useSession();
  const { open, current } = useShellProperties();
  const canAdd = can('properties.manage');
  const label = current?.name ?? t('allProperties');

  const pill = (
    <>
      {current ? <Avatar name={current.name} size="sm" className="bg-surface" /> : <LayoutGrid className="ms-1.5 size-4 text-muted" aria-hidden />}
      <span className="hidden max-w-48 truncate lg:inline">{label}</span>
    </>
  );
  const pillClass =
    'flex items-center gap-2 rounded-full bg-surface-2 py-1.5 pe-3 ps-1.5 text-body-strong text-ink transition-colors duration-fast hover:bg-surface-3';

  if (open.length <= 1 && !canAdd) {
    return (
      <div className={pillClass} aria-label={`${t('currentProperty')}: ${label}`}>
        {pill}
      </div>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={`${t('currentProperty')}: ${label}`} className={pillClass}>
          {pill}
          <ChevronDown className="size-4 text-muted" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuLabel>{t('switchProperty')}</DropdownMenuLabel>
        {open.map((p) => (
          <DropdownMenuItem key={p.id} onSelect={() => router.push(switchPropertyPath(pathname, p.slug))} className="gap-3">
            <Avatar name={p.name} size="sm" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-body-strong">{p.name}</span>
              <span className="block truncate text-caption text-muted">{p.location}</span>
            </span>
            {p.id === current?.id ? <Check className="size-4 text-accent-text" aria-hidden /> : null}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        {open.length > 1 ? (
          <DropdownMenuItem onSelect={() => router.push(PROPERTIES_PATH)} className="gap-3">
            <LayoutGrid className="size-4 text-muted" aria-hidden />
            {t('allProperties')}
          </DropdownMenuItem>
        ) : null}
        {canAdd ? (
          <DropdownMenuItem onSelect={() => router.push(NEW_PROPERTY_PATH)} className="gap-3">
            <Plus className="size-4 text-muted" aria-hidden />
            {t('addProperty')}
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
