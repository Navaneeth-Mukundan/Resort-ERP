import { describe, expect, it } from 'vitest';
import { closeDaySchema, isDayOverdue, kpisOf } from './night-audit';
import { netRevenue, priceBooking } from './pricing';
import type { TaxRule } from './pricing';

describe('key figures', () => {
  it('follows the definitions: occupancy, ADR and RevPAR', () => {
    expect(kpisOf({ soldNights: 6, availableNights: 10, roomRevenue: 900_000 })).toEqual({ occupancyRate: 0.6, adr: 150_000, revpar: 90_000 });
    expect(kpisOf({ soldNights: 0, availableNights: 0, roomRevenue: 0 })).toEqual({ occupancyRate: 0, adr: 0, revpar: 0 });
  });
});

describe('revenue without tax', () => {
  const plan = { baseRate: 1, weekendRate: null, weekendDays: [], seasonalOverrides: [], extraAdult: 0, extraChild: 0 };
  const fixedNights = Object.fromEntries([33_333, 33_333, 33_334].map((rate, i) => [`2027-01-0${i + 1}`, { rate, source: 'custom' as const }]));
  const vat = (inclusive: boolean): TaxRule => ({ id: 'vat', name: 'VAT', kind: 'percentage', value: 500, inclusive, compound: false, order: 1, appliesTo: ['accommodation', 'extras'], enabled: true });
  const price = (inclusive: boolean) =>
    priceBooking({
      arrival: '2027-01-01',
      departure: '2027-01-04',
      units: [{ key: 'u1', adults: 2, children: 0, occupancy: 2, plan, fixedNights }],
      extras: [{ name: 'Transfer', quantity: 1, unitPrice: 21_000, mode: 'per_stay' }],
      discount: { type: 'percent', value: 1000 },
      taxes: [vat(inclusive)],
    });

  it('takes the discount off and spreads the rounding so the nights add up', () => {
    const net = netRevenue(price(false), [vat(false)]);
    expect(net.room).toBe(90_000);
    expect(net.extras).toBe(21_000);
    expect(net.nights.reduce((s, n) => s + n.amount, 0)).toBe(90_000);
    expect(net.nights.map((n) => n.date)).toEqual(['2027-01-01', '2027-01-02', '2027-01-03']);
  });

  it('takes an inclusive tax out of the price', () => {
    const p = price(true);
    const net = netRevenue(p, [vat(true)]);
    expect(net.room).toBe(90_000 - Math.round((90_000 * 500) / 10_500));
    expect(net.room + net.extras + p.inclusiveTaxTotal).toBe(111_000);
    // Older bookings have no stored rules: the split by price gives the same here.
    expect(netRevenue(p).room).toBe(net.room);
  });
});

describe('closing the day', () => {
  it('is overdue from two in the night after', () => {
    expect(isDayOverdue('2026-12-31', '2026-12-31', '23:59')).toBe(false);
    expect(isDayOverdue('2026-12-31', '2027-01-01', '01:59')).toBe(false);
    expect(isDayOverdue('2026-12-31', '2027-01-01', '02:00')).toBe(true);
    expect(isDayOverdue('2026-12-31', '2027-01-02', '00:10')).toBe(true);
  });

  it('refuses unknown fields and bad ids', () => {
    expect(closeDaySchema.parse({ date: '2026-12-31' })).toEqual({ date: '2026-12-31', noShows: [] });
    expect(closeDaySchema.safeParse({ date: '2026-12-31', force: true }).success).toBe(false);
    expect(closeDaySchema.safeParse({ date: '2026-12-31', noShows: ['x'] }).success).toBe(false);
  });
});
