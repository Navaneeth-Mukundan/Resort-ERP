import { describe, expect, it } from 'vitest';
import { dayToDate, todayString } from './dates';

describe('dates', () => {
  it('reads today in the property time zone, not the machine one', () => {
    const lateEveningUtc = new Date('2026-12-24T21:30:00Z'); // already the 25th in Abu Dhabi
    expect(todayString('Asia/Dubai', lateEveningUtc)).toBe('2026-12-25');
    expect(todayString('UTC', lateEveningUtc)).toBe('2026-12-24');
  });
  it('turns a calendar day into a UTC midnight date', () => {
    expect(dayToDate('2026-03-01').toISOString()).toBe('2026-03-01T00:00:00.000Z');
  });
});
