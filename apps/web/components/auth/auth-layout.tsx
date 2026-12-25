import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { PRODUCT_NAME } from '@resort/shared';

/**
 * Split layout: a graphite brand panel (always the dark palette, in both themes) with one soft yellow
 * accent, and the form on the canvas. Below lg the panel collapses to a brand line above the form.
 */
export function AuthLayout({ children }: { children: ReactNode }) {
  const t = useTranslations('auth.hero');
  return (
    <div className="grid min-h-dvh bg-bg lg:grid-cols-2">
      <aside
        data-theme="dark"
        className="relative m-3 hidden flex-col justify-between overflow-hidden rounded-shell bg-surface p-12 text-ink lg:flex"
      >
        {/* Subtle yellow accent on the end side: a soft glow and a short bar. */}
        <span aria-hidden className="pointer-events-none absolute -end-32 top-1/3 size-96 rounded-full bg-accent/15 blur-3xl" />
        <span aria-hidden className="absolute inset-y-16 end-4 w-1 rounded-full bg-accent" />
        <p className="font-display text-h2 text-muted">{t('kicker')}</p>
        <div className="space-y-6">
          <h1 className="font-display text-hero text-ink">{PRODUCT_NAME}</h1>
          <span aria-hidden className="block h-1 w-16 rounded-full bg-accent" />
          <p className="max-w-sm text-body text-muted">{t('tagline')}</p>
        </div>
        <p className="text-caption text-faint">{t('footer')}</p>
      </aside>
      <main className="flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-sm space-y-8">
          <p className="font-display text-display text-ink lg:hidden">{PRODUCT_NAME}</p>
          {children}
        </div>
      </main>
    </div>
  );
}
