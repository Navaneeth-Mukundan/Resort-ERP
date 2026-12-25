'use client';

import { useMemo } from 'react';
import { useLocale } from 'next-intl';
import { COUNTRY_CODES } from '@resort/shared';

/** Country names in the user's language, sorted for that language. Codes are ISO 3166-1 alpha-2. */
export function useCountries() {
  const locale = useLocale();
  return useMemo(() => {
    const names = new Intl.DisplayNames(locale, { type: 'region' });
    const all = COUNTRY_CODES.map((code) => ({ code, name: names.of(code) ?? code })).sort((a, b) => a.name.localeCompare(b.name, locale));
    const byCode = new Map(all.map((c) => [c.code, c.name]));
    return { all, name: (code: string) => (code ? (byCode.get(code) ?? code) : '') };
  }, [locale]);
}
