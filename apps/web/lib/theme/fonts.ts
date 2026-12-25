import { Fraunces, Inter, IBM_Plex_Sans_Arabic } from 'next/font/google';

/** Display serif: page titles, hero numbers, login. Optical size on. */
export const fraunces = Fraunces({
  subsets: ['latin'],
  variable: '--font-fraunces',
  display: 'swap',
  axes: ['opsz'],
});

/** UI + body. */
export const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

/** Arabic UI + body (display uses the same family in Arabic). */
export const plexArabic = IBM_Plex_Sans_Arabic({
  subsets: ['arabic'],
  weight: ['400', '500', '600'],
  variable: '--font-plex-arabic',
  display: 'swap',
});

export const fontVariables = [fraunces.variable, inter.variable, plexArabic.variable].join(' ');
