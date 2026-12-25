'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Check, ChevronDown, LayoutGrid } from 'lucide-react';
import { Avatar } from '@/components/kit/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { findProperty, shellProperties } from '@/lib/shell/properties';
import { PROPERTIES_PATH, currentPropertyId, switchPropertyPath } from '@/lib/shell/paths';

/** Property pill in the top bar. Switching keeps you on the same page type. */
export function PropertySwitcher() {
  const t = useTranslations('topbar');
  const router = useRouter();
  const pathname = usePathname();
  const current = findProperty(currentPropertyId(pathname)) ?? shellProperties[0]!;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`${t('currentProperty')}: ${current.name}`}
          className="flex items-center gap-2 rounded-full bg-surface-2 py-1.5 pe-3 ps-1.5 text-body-strong text-ink transition-colors duration-fast hover:bg-surface-3"
        >
          <Avatar name={current.name} size="sm" className="bg-surface" />
          <span className="hidden max-w-48 truncate lg:inline">{current.name}</span>
          <ChevronDown className="size-4 text-muted" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuLabel>{t('switchProperty')}</DropdownMenuLabel>
        {shellProperties.map((p) => (
          <DropdownMenuItem key={p.id} onSelect={() => router.push(switchPropertyPath(pathname, p.id))} className="gap-3">
            <Avatar name={p.name} size="sm" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-body-strong">{p.name}</span>
              <span className="block truncate text-caption text-muted">{p.location}</span>
            </span>
            {p.id === current.id ? <Check className="size-4 text-accent-text" aria-hidden /> : null}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => router.push(PROPERTIES_PATH)} className="gap-3">
          <LayoutGrid className="size-4 text-muted" aria-hidden />
          {t('allProperties')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
