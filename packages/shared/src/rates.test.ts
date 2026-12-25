import { describe, expect, it } from 'vitest';
import { addDays, daysBetween, eachDay, extraGuestCharge, nightlyRate, weekdayOf } from './rates';

const plan = {
  baseRate: 100_000,
  weekendRate: 130_000,
  weekendDays: [5, 6],
  seasonalOverrides: [
    { name: 'Winter', from: '2026-12-15', to: '2027-01-05', rate: 200_000, weekendRate: 240_000 },
    { name: 'New Year', from: '2026-12-31', to: '2027-01-01', rate: 400_000, weekendRate: null },
  ],
};

describe('dates', () => {
  it('works on plain calendar days', () => {
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(daysBetween('2026-01-01', '2026-01-08')).toBe(7);
    expect(eachDay('2026-03-30', '2026-04-02')).toEqual(['2026-03-30', '2026-03-31', '2026-04-01', '2026-04-02']);
    expect(weekdayOf('2026-12-25')).toBe(5); // a Friday
  });
});

describe('nightlyRate', () => {
  it('uses base on weekdays and the weekend rate on weekend nights', () => {
    expect(nightlyRate(plan, '2026-11-02')).toEqual({ rate: 100_000, source: 'base' }); // Monday
    expect(nightlyRate(plan, '2026-11-06')).toEqual({ rate: 130_000, source: 'weekend' }); // Friday
  });
  it('lets a season replace both, using its own weekend rate when it has one', () => {
    expect(nightlyRate(plan, '2026-12-16')).toEqual({ rate: 200_000, source: 'season' }); // Wednesday
    expect(nightlyRate(plan, '2026-12-18')).toEqual({ rate: 240_000, source: 'season' }); // Friday
  });
  it('lets the later season win where seasons overlap', () => {
    expect(nightlyRate(plan, '2026-12-31').rate).toBe(400_000);
  });
  it('lets a manual price from the calendar win over everything', () => {
    expect(nightlyRate(plan, '2026-12-31', 555_000)).toEqual({ rate: 555_000, source: 'manual' });
    expect(nightlyRate(plan, '2026-11-02', 0)).toEqual({ rate: 0, source: 'manual' });
  });
  it('treats a missing weekend rate as the base rate', () => {
    expect(nightlyRate({ ...plan, weekendRate: null }, '2026-11-06').rate).toBe(100_000);
  });
});

describe('extraGuestCharge', () => {
  it('multiplies extras and never goes negative', () => {
    expect(extraGuestCharge({ extraAdult: 15_000, extraChild: 8_000 }, 2, 1)).toBe(38_000);
    expect(extraGuestCharge({ extraAdult: 15_000, extraChild: 8_000 }, -1, 0)).toBe(0);
  });
});
