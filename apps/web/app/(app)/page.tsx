'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { landingPath, useSession } from '@/lib/auth/session';

/** `/` lands in the only property, or on the property picker when there are several. */
export default function HomePage() {
  const router = useRouter();
  const { session } = useSession();
  useEffect(() => {
    if (session) router.replace(landingPath(session));
  }, [session, router]);
  return null;
}
