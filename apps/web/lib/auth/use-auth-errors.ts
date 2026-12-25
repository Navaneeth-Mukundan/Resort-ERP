'use client';

import { useTranslations } from 'next-intl';
import { fieldErrors, isApiError } from '@/lib/api/errors';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';

const KNOWN_FIELDS = ['email', 'password', 'name', 'token', 'currentPassword', 'newPassword', 'file', 'phone'] as const;

/**
 * Turns an API error into what a form shows: translated per-field messages (the server's English text is
 * never displayed) and one translated banner line for everything else.
 */
export function useAuthErrors() {
  const t = useTranslations('auth.fieldErrors');
  const tLogin = useTranslations('auth.login');
  const message = useApiErrorMessage();

  return (error: unknown): { fields: Record<string, string>; banner: string | null } => {
    const raw = fieldErrors(error);
    const fields: Record<string, string> = {};
    for (const key of Object.keys(raw)) {
      fields[key] = (KNOWN_FIELDS as readonly string[]).includes(key) ? t(key as (typeof KNOWN_FIELDS)[number]) : message(error);
    }
    if (Object.keys(fields).length > 0) return { fields, banner: null };
    if (isApiError(error) && error.code === 'account_locked') {
      const minutes = Math.max(1, Math.ceil((error.retryAfterMs ?? 60_000) / 60_000));
      return { fields: {}, banner: tLogin('locked', { minutes }) };
    }
    if (isApiError(error) && error.code === 'unauthenticated') return { fields: {}, banner: tLogin('invalid') };
    return { fields: {}, banner: message(error) };
  };
}
