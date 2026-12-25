import { describe, expect, it } from 'vitest';
import { createGuestSchema, normalizeIdNumber, normalizePhone } from './guests';

describe('normalizePhone', () => {
  it('reads local UAE numbers', () => {
    expect(normalizePhone('050 123 4567')).toBe('+971501234567');
    expect(normalizePhone('501234567')).toBe('+971501234567');
  });
  it('keeps numbers that carry a country code', () => {
    expect(normalizePhone('+44 7700 900123')).toBe('+447700900123');
    expect(normalizePhone('0044 7700 900123')).toBe('+447700900123');
    expect(normalizePhone('971501234567')).toBe('+971501234567');
    expect(normalizePhone('+971 (50) 123-4567')).toBe('+971501234567');
  });
  it('rejects what cannot be a number', () => {
    expect(normalizePhone('abc')).toBeNull();
    expect(normalizePhone('+12')).toBeNull();
    expect(normalizePhone('')).toBeNull();
  });
});

describe('normalizeIdNumber', () => {
  it('ignores spaces, dashes and case', () => {
    expect(normalizeIdNumber('784-1990-1234567-1')).toBe('784199012345671');
    expect(normalizeIdNumber('ab 123456')).toBe('AB123456');
  });
});

describe('createGuestSchema', () => {
  it('needs a name and normalises phone and email', () => {
    const ok = createGuestSchema.parse({ firstName: ' Aisha ', lastName: 'Khan', phone: '050 123 4567', email: 'Aisha@Example.com' });
    expect(ok).toMatchObject({ firstName: 'Aisha', phone: '+971501234567', email: 'aisha@example.com' });
    expect(createGuestSchema.safeParse({ firstName: 'A' }).success).toBe(false);
    expect(createGuestSchema.safeParse({ firstName: 'A', lastName: 'B', phone: 'nope' }).success).toBe(false);
  });
});
