'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/** Navigates after render (never during it), then renders nothing. */
export function Redirect({ to }: { to: string }) {
  const router = useRouter();
  useEffect(() => {
    router.replace(to);
  }, [router, to]);
  return null;
}
