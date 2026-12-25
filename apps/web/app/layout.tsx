import type { ReactNode } from 'react';
import { PRODUCT_NAME } from '@resort/shared';
import { fontVariables } from '@/lib/theme/fonts';
import { ThemeProvider } from '@/lib/theme/theme-provider';
import { themeInitScript } from '@/lib/theme/tokens';
import { Toaster } from '@/components/kit/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import './globals.css';

export const metadata = { title: PRODUCT_NAME };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" dir="ltr" className={fontVariables} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>
        <ThemeProvider>
          <TooltipProvider delayDuration={200}>
            {children}
            <Toaster />
          </TooltipProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
