'use client';

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { toast } from '@/components/kit/toast';
import { setApiHandlers } from '@/lib/api/client';
import { isApiError } from '@/lib/api/errors';

function makeQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        // The API client already retries GETs with backoff; do not multiply that here.
        retry: false,
      },
      mutations: { retry: false },
    },
  });
}

/** Query cache plus the two app-level reactions the API client hands back: 403 notice and expired session. */
export function AppProviders({ children }: { children: ReactNode }) {
  const t = useTranslations('errors');
  const [queryClient] = useState(makeQueryClient);

  useEffect(() => {
    setApiHandlers({
      onForbidden: (error) => {
        if (isApiError(error)) toast({ title: t('forbidden'), tone: 'warning' });
      },
      onSessionExpired: () => {
        queryClient.clear();
        if (window.location.pathname !== '/login') {
          toast({ title: t('sessionExpired'), tone: 'info' });
          window.location.assign('/login');
        }
      },
    });
    return () => setApiHandlers({});
  }, [queryClient, t]);

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
