import type { ReactNode } from 'react';
import { PRODUCT_NAME } from '@resort/shared';

export const metadata = { title: PRODUCT_NAME };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" dir="ltr">
      <body>{children}</body>
    </html>
  );
}
