export const locales = ['en', 'ar'] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = 'en';
export const LOCALE_COOKIE = 'NEXT_LOCALE';

/** Native names: shown as-is in the language switcher, never translated. */
export const localeNames: Record<Locale, string> = { en: 'English', ar: 'العربية' };

export function isLocale(value: string | undefined): value is Locale {
  return locales.includes(value as Locale);
}

export function localeDirection(locale: Locale): 'ltr' | 'rtl' {
  return locale === 'ar' ? 'rtl' : 'ltr';
}
