'use client';

import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { LogOut, UserRound } from 'lucide-react';
import { Avatar } from '@/components/kit/avatar';
import { SegmentedControl } from '@/components/kit/segmented-control';
import { toast } from '@/components/kit/toast';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { LOCALE_COOKIE, localeNames, locales } from '@/lib/i18n/config';
import type { Locale } from '@/lib/i18n/config';
import { useTheme } from '@/lib/theme/theme-provider';
import type { Density, Theme } from '@/lib/theme/tokens';

const USER_NAME = 'Mariam Hassan';

function Setting({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <p className="text-caption text-muted">{label}</p>
      {children}
    </div>
  );
}

/** Avatar menu: theme, density and language toggles, profile, log out. */
export function UserMenu() {
  const t = useTranslations('userMenu');
  const router = useRouter();
  const locale = useLocale() as Locale;
  const { theme, setTheme, density, setDensity } = useTheme();

  const changeLocale = (next: Locale) => {
    document.cookie = `${LOCALE_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
    router.refresh();
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" aria-label={t('open')} className="rounded-full">
          <Avatar name={USER_NAME} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-5">
        <div className="flex items-center gap-3">
          <Avatar name={USER_NAME} size="lg" />
          <div className="min-w-0">
            <p className="truncate text-h2 text-ink">{USER_NAME}</p>
            <p className="text-small text-muted">{t('role')}</p>
          </div>
        </div>

        <Setting label={t('theme')}>
          <SegmentedControl<Theme>
            aria-label={t('theme')}
            value={theme}
            onValueChange={setTheme}
            options={[
              { value: 'light', label: t('themeLight') },
              { value: 'dark', label: t('themeDark') },
            ]}
          />
        </Setting>
        <Setting label={t('density')}>
          <SegmentedControl<Density>
            aria-label={t('density')}
            value={density}
            onValueChange={setDensity}
            options={[
              { value: 'comfortable', label: t('densityComfortable') },
              { value: 'compact', label: t('densityCompact') },
            ]}
          />
        </Setting>
        <Setting label={t('language')}>
          <SegmentedControl<Locale>
            aria-label={t('language')}
            value={locale}
            onValueChange={changeLocale}
            options={locales.map((l) => ({ value: l, label: localeNames[l] }))}
          />
        </Setting>

        <div className="space-y-1 border-t border-default pt-3">
          <Button variant="ghost" className="w-full justify-start" onClick={() => toast({ title: t('profileSoon'), tone: 'info' })}>
            <UserRound className="size-4" aria-hidden />
            {t('profile')}
          </Button>
          <Button variant="ghost" className="w-full justify-start" onClick={() => toast({ title: t('logoutSoon'), tone: 'info' })}>
            <LogOut className="size-4 rtl:-scale-x-100" aria-hidden />
            {t('logout')}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
