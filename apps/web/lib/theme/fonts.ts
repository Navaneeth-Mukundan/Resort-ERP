import { IBM_Plex_Sans_Arabic, Inter, Manrope } from 'next/font/google';

/** Display and numbers: page titles, KPI figures. */
export const manrope = Manrope({
  subsets: ['latin'],
  variable: '--font-manrope',
  display: 'swap',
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

export const fontVariables = [manrope.variable, inter.variable, plexArabic.variable].join(' ');
