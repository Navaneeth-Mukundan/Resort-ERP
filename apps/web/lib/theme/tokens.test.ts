import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** Parse `--name: value;` declarations out of one CSS block. */
function parseBlock(css: string, selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`Missing ${selector} in tokens.css`);
  const body = css.slice(start, css.indexOf('\n}', start));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6}|var\(--[\w-]+\))\s*;/g)) out[m[1]!] = m[2]!;
  return out;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const css = readFileSync(fileURLToPath(new URL('./tokens.css', import.meta.url)), 'utf8');
const light = parseBlock(css, ':root');
const dark = { ...light, ...parseBlock(css, "[data-theme='dark']") };

// [foreground, background] pairs that must meet WCAG AA (4.5:1) for normal text.
const textPairs: [string, string][] = [
  ['text', 'bg'], ['text', 'surface'], ['text', 'surface-2'], ['text', 'surface-3'],
  ['text-muted', 'bg'], ['text-muted', 'surface'], ['text-muted', 'surface-2'],
  ['text-faint', 'bg'], ['text-faint', 'surface'],
  ['primary-fg', 'primary'], ['accent-fg', 'accent'],
  ['accent-text', 'bg'], ['accent-text', 'surface'], ['accent-text', 'accent-soft'],
  ['lavender', 'lavender-soft'], ['lavender', 'surface'], ['lavender', 'bg'],
  ['coral', 'coral-soft'], ['coral', 'surface'], ['coral', 'bg'],
  ['success', 'success-soft'], ['warning', 'warning-soft'],
  ['danger', 'danger-soft'], ['info', 'info-soft'],
  ['success', 'surface'], ['warning', 'surface'], ['danger', 'surface'], ['info', 'surface'],
  ['success', 'bg'], ['warning', 'bg'], ['danger', 'bg'], ['info', 'bg'],
];

describe.each([
  ['light (Mist)', light],
  ['dark (Graphite)', dark],
])('%s theme contrast', (_name, theme) => {
  it.each(textPairs)('%s on %s meets WCAG AA', (fg, bg) => {
    const ratio = contrast(theme[fg]!, theme[bg]!);
    expect(ratio, `${fg} ${theme[fg]} on ${bg} ${theme[bg]} = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
  });
});

describe('token completeness', () => {
  it('dark theme overrides every themed color', () => {
    const darkOnly = parseBlock(css, "[data-theme='dark']");
    for (const name of ['bg', 'surface', 'text', 'primary', 'accent', 'lavender', 'coral', 'success', 'danger', 'chart-1', 'chart-6']) {
      expect(darkOnly[name], name).toBeDefined();
    }
  });
});

/** Resolve `var(--x)` references until a hex value is reached. */
function resolve(theme: Record<string, string>, name: string): string {
  let v = theme[name];
  for (let i = 0; v?.startsWith('var(') && i < 5; i++) v = theme[v.slice(6, -1)];
  if (!v) throw new Error(`Cannot resolve --${name}`);
  return v.toLowerCase();
}

const chartNames = [1, 2, 3, 4, 5, 6].map((n) => `chart-${n}`);
const sourceNames = ['direct', 'walk-in', 'website', 'phone', 'booking-com', 'makemytrip', 'other'].map(
  (s) => `source-${s}`,
);

describe.each([
  ['light (Mist)', light],
  ['dark (Graphite)', dark],
])('%s distinct series colors', (_name, theme) => {
  it.each([
    ['chart colors', chartNames],
    ['booking source colors', sourceNames],
  ] as const)('no two %s are identical', (_label, names) => {
    const seen = new Map<string, string>();
    for (const n of names) {
      const hex = resolve(theme, n);
      expect(seen.get(hex), `--${n} duplicates --${seen.get(hex)} (${hex})`).toBeUndefined();
      seen.set(hex, n);
    }
  });
});
