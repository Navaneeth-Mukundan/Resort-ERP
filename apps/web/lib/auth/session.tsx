'use client';

import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import type { LoginResult, Permission, SessionInfo } from '@resort/shared';
import { authApi } from '@/lib/api/hooks/auth';
import { setAccessToken } from '@/lib/api/client';
import { isApiError } from '@/lib/api/errors';
import { LOCALE_COOKIE } from '@/lib/i18n/config';
import { useLocale } from 'next-intl';
import { useTheme } from '@/lib/theme/theme-provider';
export { landingPath, safeNext } from './paths';

type Status = 'loading' | 'authenticated' | 'anonymous';

interface SessionContextValue {
  status: Status;
  session: SessionInfo | null;
  /** True after an explicit sign out, so the login page does not send the user straight back. */
  signedOut: boolean;
  /** True when the user holds `permission` somewhere in this organization (the API still decides per request). */
  can: (permission: Permission) => boolean;
  /** Store a fresh login/refresh result (access token in memory only). */
  start: (result: LoginResult) => void;
  /** Replace the profile after an edit. */
  update: (info: SessionInfo) => void;
  /** Reload the session from the server (after properties or roles changed). */
  refresh: () => Promise<void>;
  /** End this device's session, clear everything cached, go to the login page. */
  signOut: (options?: { everywhere?: boolean }) => Promise<void>;
  /** Try to restore a session from the refresh cookie (page load). */
  restore: () => Promise<boolean>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

// One refresh at a time, even if React mounts two gates (StrictMode) or two tabs race.
let restoring: Promise<LoginResult | null> | null = null;

function restoreOnce(): Promise<LoginResult | null> {
  restoring ??= authApi
    .refresh()
    .catch((error: unknown) => {
      if (isApiError(error) && error.status !== 0 && error.status < 500) return null;
      throw error;
    })
    .finally(() => {
      setTimeout(() => (restoring = null), 0);
    });
  return restoring;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const locale = useLocale();
  const { setTheme, setDensity } = useTheme();
  const [state, setState] = useState<{ status: Status; session: SessionInfo | null; signedOut: boolean }>({ status: 'loading', session: null, signedOut: false });

  /** The user's saved preferences win over whatever this browser remembered. */
  const applyPreferences = useCallback(
    (info: SessionInfo) => {
      setTheme(info.user.theme);
      setDensity(info.user.density);
      if (info.user.locale !== locale) {
        document.cookie = `${LOCALE_COOKIE}=${info.user.locale}; path=/; max-age=31536000; samesite=lax`;
        router.refresh();
      }
    },
    [locale, router, setDensity, setTheme],
  );

  const start = useCallback(
    (result: LoginResult) => {
      setAccessToken(result.accessToken);
      const { accessToken: _token, expiresIn: _ttl, ...info } = result;
      void _token;
      void _ttl;
      setState({ status: 'authenticated', session: info, signedOut: false });
      applyPreferences(info);
    },
    [applyPreferences],
  );

  const update = useCallback((info: SessionInfo) => setState({ status: 'authenticated', session: info, signedOut: false }), []);

  const refresh = useCallback(async () => {
    update(await authApi.me());
  }, [update]);

  const restore = useCallback(async () => {
    try {
      const result = await restoreOnce();
      if (result) {
        start(result);
        return true;
      }
    } catch {
      // Network trouble: treat as signed out for now; the login page can retry.
    }
    setState({ status: 'anonymous', session: null, signedOut: false });
    return false;
  }, [start]);

  const signOut = useCallback(
    async (options?: { everywhere?: boolean }) => {
      try {
        if (options?.everywhere) await authApi.logoutAll();
        else await authApi.logout();
      } catch {
        // Even if the server cannot be reached, this browser forgets the session.
      }
      setAccessToken(null);
      queryClient.clear();
      setState({ status: 'anonymous', session: null, signedOut: true });
      router.replace('/login');
    },
    [queryClient, router],
  );

  const value = useMemo<SessionContextValue>(
    () => ({
      ...state,
      can: (permission) => state.session?.permissions.includes(permission) ?? false,
      start,
      update,
      refresh,
      signOut,
      restore,
    }),
    [state, start, update, refresh, signOut, restore],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside <SessionProvider>');
  return ctx;
}
