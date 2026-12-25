/**
 * Typed names for the design tokens, for places that cannot use a Tailwind class
 * (charts, canvas). Values are CSS variables, never raw colors, so themes still swap.
 */
export const chartColors = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
  'var(--chart-6)',
] as const;

export const chartTokens = {
  accent: 'var(--accent)',
  accentFg: 'var(--accent-fg)',
  track: 'var(--surface-3)',
  stripe: 'var(--border-strong)',
  grid: 'var(--border)',
  axis: 'var(--text-faint)',
  surface: 'var(--surface)',
  text: 'var(--text)',
} as const;

/** Recharts tooltip surface, token-backed. */
export const chartTooltipStyle = {
  background: 'var(--surface)',
  border: '1px solid var(--border)',
  borderRadius: 'var(--r-panel)',
  color: 'var(--text)',
} as const;

export type Theme = 'light' | 'dark';
export type Density = 'comfortable' | 'compact';

export const THEME_STORAGE_KEY = 'resort-os.theme';
export const DENSITY_STORAGE_KEY = 'resort-os.density';

/** Runs before first paint so there is no flash of the wrong theme. */
export const themeInitScript = `(function(){try{var d=document.documentElement;var t=localStorage.getItem('${THEME_STORAGE_KEY}');if(!t){t=window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}d.setAttribute('data-theme',t);d.setAttribute('data-density',localStorage.getItem('${DENSITY_STORAGE_KEY}')||'comfortable')}catch(e){}})();`;
