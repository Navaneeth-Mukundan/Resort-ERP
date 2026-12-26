'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { LogOut, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { Tooltip } from '@/components/ui/tooltip';
import { navGroups, navItems } from '@/lib/shell/nav';
import type { NavItem } from '@/lib/shell/nav';
import { parsePath, propertyPath } from '@/lib/shell/paths';
import { useShellProperties } from '@/lib/shell/use-shell-properties';
import { toast } from '@/components/kit/toast';
import { cn } from '@/lib/utils';
import { useShell } from './shell-provider';


function RailLink({ item, expanded, active, href, label }: { item: NavItem; expanded: boolean; active: boolean; href: string; label: string }) {
  const Icon = item.icon;
  const link = (
    <Link
      href={href}
      aria-label={expanded ? undefined : label}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex h-10 items-center rounded-full transition-colors duration-fast ease-standard',
        expanded ? 'w-full gap-3 px-3' : 'size-10 justify-center',
        active ? 'bg-surface-2 text-ink' : 'text-muted hover:bg-surface-2 hover:text-ink',
      )}
    >
      <Icon className="size-5 shrink-0" aria-hidden />
      {expanded ? <span className="truncate text-body-strong">{label}</span> : null}
    </Link>
  );
  return (
    <li className="relative">
      {/* Active indicator: 3px accent bar sitting 4px inside the rail's inline-start edge */}
      {active ? <span aria-hidden className="absolute -start-3 top-2.5 h-5 w-0.75 rounded-full bg-accent" /> : null}
      {expanded ? link : <Tooltip content={label} side="end">{link}</Tooltip>}
    </li>
  );
}

/** Floating icon rail on the inline-start side; expands to 240px with labels. */
export function Rail() {
  const t = useTranslations('nav');
  const pathname = usePathname();
  const { railExpanded: expanded, toggleRail } = useShell();
  const propertyId = useShellProperties().fallbackSlug ?? '';
  const parsed = parsePath(pathname);
  const activeSlug = parsed.kind === 'property' ? parsed.slug : undefined;
  const hrefFor = (slug: string) => propertyPath(propertyId, slug);
  const settings = navItems.find((i) => i.group === 'system');
  const ToggleIcon = expanded ? PanelLeftClose : PanelLeftOpen;
  const toggleLabel = expanded ? t('collapse') : t('expand');

  return (
    <nav
      aria-label={t('primary')}
      className={cn(
        'hidden shrink-0 flex-col rounded-card bg-surface py-4 shadow-card transition-all duration-base ease-standard lg:flex print:hidden',
        expanded ? 'w-rail-expanded' : 'w-rail',
      )}
    >
      <div className={cn('px-4', expanded ? 'flex justify-end' : 'flex justify-center')}>
        <Tooltip content={toggleLabel} side="end">
          <button
            type="button"
            onClick={toggleRail}
            aria-label={toggleLabel}
            aria-expanded={expanded}
            className="flex size-10 items-center justify-center rounded-full text-muted transition-colors duration-fast hover:bg-surface-2 hover:text-ink"
          >
            <ToggleIcon className="size-5 rtl:-scale-x-100" aria-hidden />
          </button>
        </Tooltip>
      </div>

      <div className="mt-2 min-h-0 flex-1 overflow-y-auto px-4">
        {navGroups.map((group, gi) => (
          <div key={group} className={cn(gi > 0 && 'mt-3 border-t border-default pt-3')}>
            {expanded ? <p className="mb-2 px-3 text-caption text-faint">{t(`groups.${group}`)}</p> : null}
            <ul className="space-y-1">
              {navItems
                .filter((i) => i.group === group)
                .map((item) => (
                  <RailLink
                    key={item.slug}
                    item={item}
                    expanded={expanded}
                    active={activeSlug === item.slug}
                    href={hrefFor(item.slug)}
                    label={t(`items.${item.slug}`)}
                  />
                ))}
            </ul>
          </div>
        ))}
      </div>

      <ul className="mt-2 space-y-1 border-t border-default px-4 pt-3">
        {settings ? (
          <RailLink
            item={settings}
            expanded={expanded}
            active={activeSlug === settings.slug}
            href={hrefFor(settings.slug)}
            label={t(`items.${settings.slug}`)}
          />
        ) : null}
        <li>
          {(() => {
            const btn = (
              <button
                type="button"
                aria-label={expanded ? undefined : t('logout')}
                onClick={() => toast({ title: t('logout'), tone: 'info' })}
                className={cn(
                  'flex h-10 items-center rounded-full text-muted transition-colors duration-fast hover:bg-surface-2 hover:text-ink',
                  expanded ? 'w-full gap-3 px-3' : 'size-10 justify-center',
                )}
              >
                <LogOut className="size-5 shrink-0 rtl:-scale-x-100" aria-hidden />
                {expanded ? <span className="text-body-strong">{t('logout')}</span> : null}
              </button>
            );
            return expanded ? btn : <Tooltip content={t('logout')} side="end">{btn}</Tooltip>;
          })()}
        </li>
      </ul>
    </nav>
  );
}
