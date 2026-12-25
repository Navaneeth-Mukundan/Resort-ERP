'use client';

import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Skeleton } from '@/components/ui/skeleton';
import { useSession } from '@/lib/auth/session';

/** Everything under (app) needs a session: restore it from the refresh cookie, or send the user to sign in. */
export function AuthGate({ children }: { children: ReactNode }) {
  const t = useTranslations('auth');
  const { status, signedOut, restore } = useSession();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (status === 'loading') void restore();
  }, [status, restore]);

  useEffect(() => {
    if (status === 'anonymous') router.replace(signedOut ? '/login' : `/login?next=${encodeURIComponent(pathname)}`);
  }, [status, signedOut, router, pathname]);

  if (status !== 'authenticated') {
    return (
      <div role="status" aria-label={t('restoring')} className="grid min-h-dvh place-items-center bg-bg p-6">
        <div className="w-full max-w-sm space-y-3">
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      </div>
    );
  }
  return <>{children}</>;
}
