import type { ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages } from 'next-intl/server';
import { PRODUCT_NAME } from '@resort/shared';
import { localeDirection } from '@/lib/i18n/config';
import type { Locale } from '@/lib/i18n/config';
import { fontVariables } from '@/lib/theme/fonts';
import { ThemeProvider } from '@/lib/theme/theme-provider';
import { themeInitScript } from '@/lib/theme/tokens';
import { AppProviders } from '@/components/providers/app-providers';
import { Toaster } from '@/components/kit/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import './globals.css';

export const metadata = { title: PRODUCT_NAME };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = (await getLocale()) as Locale;
  const messages = await getMessages();
  return (
    <html
      lang={locale}
      dir={localeDirection(locale)}
      className={fontVariables}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>
        <NextIntlClientProvider locale={locale} messages={messages}>
          <ThemeProvider>
            <AppProviders>
              <TooltipProvider delayDuration={200}>
                {children}
                <Toaster />
              </TooltipProvider>
            </AppProviders>
          </ThemeProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
