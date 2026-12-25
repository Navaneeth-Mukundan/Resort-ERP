'use client';

import { useTranslations } from 'next-intl';
import { isApiError } from './errors';

/** Translated, user-facing text for any error. The server's `message` is for developers, never shown. */
export function useApiErrorMessage(): (error: unknown) => string {
  const t = useTranslations('errors');
  return (error) => {
    if (!isApiError(error)) return t('unknown');
    if (error.code === 'rate_limited') {
      return t('rate_limited', { seconds: Math.max(1, Math.ceil((error.retryAfterMs ?? 1000) / 1000)) });
    }
    return t(error.code);
  };
}
