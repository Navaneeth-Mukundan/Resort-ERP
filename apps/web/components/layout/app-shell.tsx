'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { BottomBar } from './bottom-bar';
import { Breadcrumbs } from './breadcrumbs';
import { CommandPalette } from './command-palette';
import { Rail } from './rail';
import { ShellProvider } from './shell-provider';
import { ShortcutsDialog } from './shortcuts-dialog';
import { TopBar } from './top-bar';
import { useShortcuts } from './use-shortcuts';

function ShellFrame({ children }: { children: ReactNode }) {
  const t = useTranslations('app');
  useShortcuts();
  return (
    <div className="flex h-dvh flex-col gap-4 bg-bg p-4 lg:p-5 print:block print:h-auto print:bg-transparent print:p-0">
      <a
        href="#main"
        className="sr-only rounded-full bg-accent px-4 py-2 text-body-strong text-accent-fg focus:not-sr-only focus:absolute focus:start-4 focus:top-4 focus:z-palette"
      >
        {t('skipToContent')}
      </a>
      <TopBar />
      {/* Printing shows only the page itself: the shell and its scroll container step aside. */}
      <div className="flex min-h-0 flex-1 gap-4 lg:gap-5 print:block">
        <Rail />
        {/* -m-2 / p-2 keeps card shadows from being clipped by the scroll container */}
        <main id="main" className="-m-2 min-w-0 flex-1 overflow-y-auto p-2 print:m-0 print:overflow-visible print:p-0">
          <div className="mx-auto max-w-content pb-24 lg:pb-4 print:max-w-none print:pb-0">
            <Breadcrumbs />
            {children}
          </div>
        </main>
      </div>
      <BottomBar />
      <CommandPalette />
      <ShortcutsDialog />
    </div>
  );
}

/** The real app shell: floating top bar and icon rail around a scrolling canvas. */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <ShellProvider>
      <ShellFrame>{children}</ShellFrame>
    </ShellProvider>
  );
}
