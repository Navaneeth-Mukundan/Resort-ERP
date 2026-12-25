import { aedToFils } from '@resort/shared';

/** An AED amount typed in a box ("1,250.50"), as fils. Empty counts as zero; anything that is not an amount is null. */
export function parseAed(input: string): number | null {
  const s = input.replace(/,/g, '').trim();
  if (s === '') return 0;
  return /^\d+(\.\d{1,2})?$/.test(s) ? aedToFils(s) : null;
}

/** A percentage typed in a box ("12.5"), as basis points. */
export function parsePercent(input: string): number | null {
  const s = input.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}
