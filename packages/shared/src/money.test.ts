import { describe, expect, it } from 'vitest';
import { aedToFils, formatAed } from './money';

describe('money', () => {
  it('converts AED to integer fils', () => {
    expect(aedToFils('12450.5')).toBe(1245050);
    expect(aedToFils(0.1 + 0.2)).toBe(30);
  });
  it('formats AED consistently', () => {
    expect(formatAed(1245000)).toBe('AED 12,450.00');
    expect(formatAed(-5050)).toBe('-AED 50.50');
  });
  it('rejects non-integer fils', () => {
    expect(() => formatAed(1.5)).toThrow(RangeError);
  });
});
