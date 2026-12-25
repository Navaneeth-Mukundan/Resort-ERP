import { cookies } from 'next/headers';
import { getRequestConfig } from 'next-intl/server';
import en from './messages/en.json';
import ar from './messages/ar.json';
import { LOCALE_COOKIE, defaultLocale, isLocale } from './config';
import { deepMerge } from './deep-merge';

// Cookie-based locale (no locale in the URL): the property/page routes stay the same in every language.
export default getRequestConfig(async () => {
  const stored = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = isLocale(stored) ? stored : defaultLocale;
  // Arabic is an empty file for now: every missing key falls back to English.
  const messages = locale === 'ar' ? deepMerge(en, ar) : en;
  return { locale, messages };
});
