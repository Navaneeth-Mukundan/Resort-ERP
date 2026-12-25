/** Money is exact: integer fils (1 AED = 100 fils). Never floats. */
export type Fils = number;

export function aedToFils(aed: string | number): Fils {
  const n = typeof aed === 'number' ? aed : Number(aed);
  if (!Number.isFinite(n)) throw new RangeError(`Invalid AED amount: ${aed}`);
  return Math.round(n * 100);
}

export function assertFils(value: number): asserts value is Fils {
  if (!Number.isSafeInteger(value)) throw new RangeError(`Fils must be an integer: ${value}`);
}

/** Formats as `AED 12,450.00`; negatives as `-AED 12,450.00`. */
export function formatAed(fils: Fils): string {
  assertFils(fils);
  const abs = Math.abs(fils);
  const body = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(abs / 100);
  return `${fils < 0 ? '-' : ''}AED ${body}`;
}

/** Fils as a plain decimal for an input box: 12345 → "123.45", 150000 → "1500". */
export function filsToAedInput(fils: Fils): string {
  assertFils(fils);
  const aed = fils / 100;
  return Number.isInteger(aed) ? String(aed) : aed.toFixed(2);
}
