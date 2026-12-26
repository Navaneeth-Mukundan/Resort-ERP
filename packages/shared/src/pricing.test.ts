import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TAX_CONFIGS,
  cancellationCharge,
  computeTaxes,
  confirmationNumber,
  discountAmount,
  extraAmount,
  extraGuests,
  firstNightsCharge,
  netFee,
  priceBooking,
  priceDifference,
  priceUnit,
  taxConfigSchema,
} from './pricing';
import type { PriceUnitInput, PricingPlan, TaxRule } from './pricing';

const plan: PricingPlan = {
  baseRate: 100_000, // AED 1,000
  weekendRate: 125_000,
  weekendDays: [5, 6],
  seasonalOverrides: [{ name: 'Winter', from: '2026-12-20', to: '2026-12-31', rate: 150_000, weekendRate: 180_000 }],
  extraAdult: 20_000,
  extraChild: 10_000,
};

const unit = (over: Partial<PriceUnitInput> = {}): PriceUnitInput => ({ key: 'a', adults: 2, children: 0, occupancy: 2, plan, ...over });
const vat: TaxRule = { id: 'vat', name: 'VAT', kind: 'percentage', value: 500, inclusive: false, compound: true, order: 100, appliesTo: ['accommodation', 'extras'], enabled: true };
const tax = (over: Partial<TaxRule>): TaxRule => ({ ...vat, ...over });

// 2026-03-02 is a Monday; Friday 2026-03-06 and Saturday 2026-03-07 are weekend nights.
describe('priceUnit', () => {
  it('prices each night from the plan: base on weekdays, weekend rate on Fri and Sat', () => {
    const p = priceUnit(unit(), '2026-03-05', '2026-03-09'); // Thu, Fri, Sat, Sun
    expect(p.nights.map((n) => [n.date, n.rate, n.source])).toEqual([
      ['2026-03-05', 100_000, 'base'],
      ['2026-03-06', 125_000, 'weekend'],
      ['2026-03-07', 125_000, 'weekend'],
      ['2026-03-08', 100_000, 'base'],
    ]);
    expect(p.roomTotal).toBe(450_000);
    expect(p.total).toBe(450_000);
  });

  it('does not charge the departure day', () => {
    expect(priceUnit(unit(), '2026-03-02', '2026-03-03').nights).toHaveLength(1);
  });

  it('uses seasonal prices (with their own weekend price) over the plan', () => {
    const p = priceUnit(unit(), '2026-12-24', '2026-12-26'); // Thu 24th, Fri 25th
    expect(p.nights.map((n) => [n.rate, n.source])).toEqual([[150_000, 'season'], [180_000, 'season']]);
  });

  it('lets a manual calendar price beat the season and the weekend', () => {
    const p = priceUnit(unit({ manualRates: { '2026-12-25': 99_000 } }), '2026-12-24', '2026-12-26');
    expect(p.nights.map((n) => [n.rate, n.source])).toEqual([[150_000, 'season'], [99_000, 'manual']]);
  });

  it('applies an agreed custom rate on every night, over manual prices', () => {
    const p = priceUnit(unit({ customRate: 80_000, manualRates: { '2026-03-02': 1 } }), '2026-03-02', '2026-03-05');
    expect(p.nights.every((n) => n.rate === 80_000 && n.source === 'custom')).toBe(true);
    expect(p.roomTotal).toBe(240_000);
  });

  it('adds the extra adult and child charge for every night', () => {
    const p = priceUnit(unit({ adults: 3, children: 2 }), '2026-03-02', '2026-03-04');
    // 1 extra adult (20,000) + 2 extra children (20,000) = 40,000 a night
    expect(p.nights.map((n) => n.extraGuests)).toEqual([40_000, 40_000]);
    expect(p.extraGuestTotal).toBe(80_000);
    expect(p.total).toBe(200_000 + 80_000);
  });

  it('rejects stays of no nights or a negative length', () => {
    expect(() => priceUnit(unit(), '2026-03-02', '2026-03-02')).toThrow(RangeError);
    expect(() => priceUnit(unit(), '2026-03-05', '2026-03-02')).toThrow(RangeError);
  });

  it('rejects stays beyond a year and fractional prices', () => {
    expect(() => priceUnit(unit(), '2026-01-01', '2027-02-01')).toThrow(/365/);
    expect(() => priceUnit(unit({ customRate: 100.5 }), '2026-03-02', '2026-03-03')).toThrow(RangeError);
  });

  it('keeps the arrival month boundary and leap days right', () => {
    expect(priceUnit(unit(), '2028-02-28', '2028-03-01').nights.map((n) => n.date)).toEqual(['2028-02-28', '2028-02-29']);
  });
});

describe('extraGuests', () => {
  it('lets adults fill the included places first, then children', () => {
    expect(extraGuests(2, 2, 0)).toEqual({ extraAdults: 0, extraChildren: 0 });
    expect(extraGuests(2, 1, 1)).toEqual({ extraAdults: 0, extraChildren: 0 });
    expect(extraGuests(2, 1, 3)).toEqual({ extraAdults: 0, extraChildren: 2 });
    expect(extraGuests(2, 4, 1)).toEqual({ extraAdults: 2, extraChildren: 1 });
    expect(extraGuests(4, 2, 2)).toEqual({ extraAdults: 0, extraChildren: 0 });
  });
});

describe('extras', () => {
  it('multiplies by stay, night or person', () => {
    const e = { name: 'Breakfast', quantity: 2, unitPrice: 5_000 };
    expect(extraAmount({ ...e, mode: 'per_stay' }, 3, 4)).toBe(10_000);
    expect(extraAmount({ ...e, mode: 'per_night' }, 3, 4)).toBe(30_000);
    expect(extraAmount({ ...e, mode: 'per_person' }, 3, 4)).toBe(40_000);
    expect(extraAmount({ ...e, mode: 'per_person_night' }, 3, 4)).toBe(120_000);
  });
});

describe('discountAmount', () => {
  it('takes a percentage in basis points, rounded to the fil', () => {
    expect(discountAmount({ type: 'percent', value: 1000 }, 450_000)).toBe(45_000);
    expect(discountAmount({ type: 'percent', value: 333 }, 100_001)).toBe(3_330); // 3,330.03
    expect(discountAmount({ type: 'percent', value: 10_000 }, 12_345)).toBe(12_345);
  });
  it('caps a fixed discount at the accommodation total and ignores nothing-to-discount', () => {
    expect(discountAmount({ type: 'fixed', value: 50_000 }, 450_000)).toBe(50_000);
    expect(discountAmount({ type: 'fixed', value: 900_000 }, 450_000)).toBe(450_000);
    expect(discountAmount(null, 450_000)).toBe(0);
    expect(discountAmount({ type: 'fixed', value: 5 }, 0)).toBe(0);
  });
});

describe('computeTaxes', () => {
  const buckets = { accommodation: 400_000, extras: 50_000 };

  it('adds an exclusive percentage tax on the matching categories', () => {
    const [line] = computeTaxes([vat], buckets, 4, 1);
    expect(line).toMatchObject({ base: 450_000, amount: 22_500, inclusive: false });
    expect(computeTaxes([tax({ appliesTo: ['accommodation'] })], buckets, 4, 1)[0]!.amount).toBe(20_000);
    expect(computeTaxes([tax({ appliesTo: ['extras'] })], buckets, 4, 1)[0]!.amount).toBe(2_500);
  });

  it('skips disabled taxes and sorts by order', () => {
    const lines = computeTaxes(
      [tax({ id: 'b', name: 'B', order: 2, compound: false }), tax({ id: 'off', enabled: false }), tax({ id: 'a', name: 'A', order: 1, compound: false })],
      buckets,
      4,
      1,
    );
    expect(lines.map((l) => l.id)).toEqual(['a', 'b']);
  });

  it('charges fixed amounts per night and per stay, once for each unit', () => {
    const perNight = tax({ id: 'n', kind: 'fixed_per_night', value: 1_500, compound: false, appliesTo: ['accommodation'] });
    const perStay = tax({ id: 's', kind: 'fixed_per_stay', value: 5_000, compound: false, appliesTo: ['accommodation'] });
    const lines = computeTaxes([perNight, perStay], buckets, 4, 3);
    expect(lines.find((l) => l.id === 'n')!.amount).toBe(1_500 * 4 * 3);
    expect(lines.find((l) => l.id === 's')!.amount).toBe(5_000 * 3);
  });

  it('charges a compound tax on the base plus the exclusive taxes before it', () => {
    const fee = tax({ id: 'fee', kind: 'percentage', value: 400, compound: false, order: 10, appliesTo: ['accommodation'] });
    const night = tax({ id: 'night', kind: 'fixed_per_night', value: 1_500, compound: false, order: 20, appliesTo: ['accommodation'] });
    const lines = computeTaxes([vat, fee, night], buckets, 4, 1);
    const feeAmount = 16_000; // 4% of 400,000
    const nightAmount = 6_000;
    expect(lines.find((l) => l.id === 'vat')).toMatchObject({ base: 450_000 + feeAmount + nightAmount, amount: Math.round((450_000 + feeAmount + nightAmount) * 0.05) });
  });

  it('does not compound on a tax that comes later in the order', () => {
    const late = tax({ id: 'late', compound: false, order: 200, appliesTo: ['accommodation'], value: 1000 });
    expect(computeTaxes([vat, late], buckets, 4, 1).find((l) => l.id === 'vat')!.base).toBe(450_000);
  });

  it('takes an inclusive percentage out of the entered price', () => {
    const [line] = computeTaxes([tax({ inclusive: true, compound: false })], { accommodation: 105_000, extras: 0 }, 1, 1);
    expect(line).toMatchObject({ base: 105_000, amount: 5_000, inclusive: true });
  });

  it('splits two inclusive percentages that share a base so they add back to the price', () => {
    const a = tax({ id: 'a', value: 500, inclusive: true, compound: false, order: 1 });
    const b = tax({ id: 'b', value: 1000, inclusive: true, compound: false, order: 2 });
    const lines = computeTaxes([a, b], { accommodation: 115_000, extras: 0 }, 1, 1);
    expect(lines.map((l) => l.amount)).toEqual([5_000, 10_000]); // net 100,000
  });

  it('reports an inclusive fixed amount without adding it', () => {
    const [line] = computeTaxes([tax({ kind: 'fixed_per_night', value: 2_000, inclusive: true, compound: false })], buckets, 3, 1);
    expect(line!.amount).toBe(6_000);
  });

  it('ignores a fixed tax that applies only to extras, and a zero-value placeholder', () => {
    expect(computeTaxes([tax({ kind: 'fixed_per_night', value: 2_000, compound: false, appliesTo: ['extras'] })], buckets, 3, 1)[0]!.amount).toBe(0);
    expect(computeTaxes([tax({ value: 0 })], buckets, 3, 1)[0]!.amount).toBe(0);
  });

  it('rounds half up to the fil', () => {
    expect(computeTaxes([tax({ compound: false })], { accommodation: 10_010, extras: 0 }, 1, 1)[0]!.amount).toBe(501); // 500.5
  });
});

describe('priceBooking', () => {
  const taxes: TaxRule[] = DEFAULT_TAX_CONFIGS.map((c, i) => ({ id: String(i), ...c }));

  it('prices a plain stay with VAT only (the seeded defaults)', () => {
    const p = priceBooking({ arrival: '2026-03-05', departure: '2026-03-09', units: [unit()], taxes });
    expect(p.nights).toBe(4);
    expect(p.accommodationTotal).toBe(450_000);
    expect(p.taxes.map((t) => t.name)).toEqual(['VAT']); // the disabled placeholders are left out
    expect(p.exclusiveTaxTotal).toBe(22_500);
    expect(p.grandTotal).toBe(472_500);
  });

  it('applies the discount before tax, to accommodation only', () => {
    const p = priceBooking({
      arrival: '2026-03-02',
      departure: '2026-03-04',
      units: [unit()],
      extras: [{ name: 'Transfer', quantity: 1, unitPrice: 20_000, mode: 'per_stay' }],
      discount: { type: 'percent', value: 1000 },
      taxes: [vat],
    });
    expect(p.accommodationTotal).toBe(200_000);
    expect(p.discount).toEqual({ type: 'percent', value: 1000, amount: 20_000 });
    expect(p.netTotal).toBe(180_000 + 20_000);
    expect(p.exclusiveTaxTotal).toBe(10_000);
    expect(p.grandTotal).toBe(210_000);
  });

  it('prices several units as one group, counting guests across all of them', () => {
    const p = priceBooking({
      arrival: '2026-03-02',
      departure: '2026-03-04',
      units: [unit({ key: 'a', adults: 2 }), unit({ key: 'b', adults: 3, children: 1 })],
      extras: [{ name: 'Welcome drinks', quantity: 1, unitPrice: 1_000, mode: 'per_person' }],
      taxes: [],
    });
    expect(p.units.map((u) => u.total)).toEqual([200_000, 200_000 + 2 * 30_000]);
    expect(p.extras[0]!.amount).toBe(6_000); // 6 guests
    expect(p.grandTotal).toBe(200_000 + 260_000 + 6_000);
  });

  it('shows inclusive taxes inside the total, not on top', () => {
    const p = priceBooking({ arrival: '2026-03-02', departure: '2026-03-03', units: [unit({ customRate: 105_000 })], taxes: [tax({ inclusive: true, compound: false })] });
    expect(p.grandTotal).toBe(105_000);
    expect(p.inclusiveTaxTotal).toBe(5_000);
    expect(p.exclusiveTaxTotal).toBe(0);
  });

  it('never goes negative or loses fils: parts always add up to the total', () => {
    for (const nights of [1, 2, 3, 7, 13]) {
      const p = priceBooking({
        arrival: '2026-03-02',
        departure: `2026-03-${String(2 + nights).padStart(2, '0')}`,
        units: [unit({ customRate: 33_333, adults: 3, children: 1 })],
        extras: [{ name: 'x', quantity: 3, unitPrice: 777, mode: 'per_person_night' }],
        discount: { type: 'percent', value: 777 },
        taxes: [vat, tax({ id: 'f', compound: false, order: 1, value: 400 })],
      });
      expect(p.grandTotal).toBe(p.netTotal + p.taxes.reduce((s, t) => s + (t.inclusive ? 0 : t.amount), 0));
      expect(Number.isInteger(p.grandTotal)).toBe(true);
      expect(p.grandTotal).toBeGreaterThan(0);
    }
  });

  it('needs at least one unit', () => {
    expect(() => priceBooking({ arrival: '2026-03-02', departure: '2026-03-03', units: [] })).toThrow(RangeError);
  });

  it('rejects an extra with a zero or fractional quantity', () => {
    const base = { arrival: '2026-03-02', departure: '2026-03-03', units: [unit()] };
    expect(() => priceBooking({ ...base, extras: [{ name: 'x', quantity: 0, unitPrice: 1, mode: 'per_stay' }] })).toThrow(RangeError);
    expect(() => priceBooking({ ...base, extras: [{ name: 'x', quantity: 1.5, unitPrice: 1, mode: 'per_stay' }] })).toThrow(RangeError);
  });

  it('reports the price difference of a change', () => {
    const a = priceBooking({ arrival: '2026-03-02', departure: '2026-03-04', units: [unit()], taxes: [vat] });
    const b = priceBooking({ arrival: '2026-03-02', departure: '2026-03-05', units: [unit()], taxes: [vat] });
    expect(priceDifference(a, b)).toBe(b.grandTotal - a.grandTotal);
    expect(priceDifference(a, b)).toBe(105_000);
    expect(priceDifference(b, a)).toBe(-105_000);
  });
});

describe('cancellationCharge', () => {
  const terms = { policy: 'moderate' as const, freeUntilDays: 3, penaltyNights: 1 };
  const booking = { arrival: '2026-03-10', nights: 4, grandTotal: 400_000 };

  it('is free up to the free-until day, inclusive', () => {
    expect(cancellationCharge(terms, booking, '2026-03-07')).toMatchObject({ free: true, charge: 0, daysBeforeArrival: 3 });
    expect(cancellationCharge(terms, booking, '2026-03-01').free).toBe(true);
  });
  it('charges the penalty nights when it is later', () => {
    expect(cancellationCharge(terms, booking, '2026-03-08')).toMatchObject({ free: false, chargedNights: 1, charge: 100_000 });
    expect(cancellationCharge({ ...terms, penaltyNights: 2 }, booking, '2026-03-09').charge).toBe(200_000);
  });
  it('never charges more nights than the stay has', () => {
    expect(cancellationCharge({ ...terms, penaltyNights: 9 }, booking, '2026-03-09').charge).toBe(400_000);
  });
  it('charges the whole stay on a non-refundable plan, even early', () => {
    expect(cancellationCharge({ ...terms, policy: 'non_refundable' }, booking, '2026-02-01')).toMatchObject({ free: false, charge: 400_000, chargedNights: 4 });
  });
  it('makes a no-show pay the penalty even on a flexible plan', () => {
    const flexible = { policy: 'flexible' as const, freeUntilDays: 0, penaltyNights: 1 };
    expect(cancellationCharge(flexible, booking, '2026-03-10').free).toBe(true);
    expect(cancellationCharge(flexible, booking, '2026-03-10', { noShow: true }).charge).toBe(100_000);
  });
  it('is free when the policy has no penalty nights', () => {
    expect(cancellationCharge({ ...terms, penaltyNights: 0 }, booking, '2026-03-10')).toMatchObject({ free: true, charge: 0 });
  });
  it('rounds a share of an uneven total to the fil', () => {
    expect(cancellationCharge(terms, { arrival: '2026-03-10', nights: 3, grandTotal: 100_000 }, '2026-03-10').charge).toBe(33_333);
  });
});

describe('confirmation numbers and tax settings', () => {
  it('pads the sequence to five digits', () => {
    expect(confirmationNumber('SBV', 2026, 42)).toBe('SBV-2026-00042');
    expect(confirmationNumber('ABC', 2027, 123456)).toBe('ABC-2027-123456');
  });
  it('ships VAT 5% as the only enabled default', () => {
    const enabled = DEFAULT_TAX_CONFIGS.filter((c) => c.enabled);
    expect(enabled.map((c) => [c.code, c.value])).toEqual([['vat', 500]]);
    expect(DEFAULT_TAX_CONFIGS.filter((c) => !c.enabled).map((c) => c.code).sort()).toEqual(['municipality_fee', 'service_charge', 'tourism_fee']);
    expect(DEFAULT_TAX_CONFIGS.filter((c) => !c.enabled).every((c) => c.value === 0)).toBe(true);
    for (const { code, ...fields } of DEFAULT_TAX_CONFIGS) expect(taxConfigSchema.safeParse(fields).success, code).toBe(true);
  });
  it('rejects an inclusive compound tax and a percentage above 1000%', () => {
    const ok = { name: 'X', kind: 'percentage', value: 500, inclusive: false, compound: false, order: 1, appliesTo: ['accommodation'], enabled: true };
    expect(taxConfigSchema.safeParse(ok).success).toBe(true);
    expect(taxConfigSchema.safeParse({ ...ok, inclusive: true, compound: true }).success).toBe(false);
    expect(taxConfigSchema.safeParse({ ...ok, value: 100_001 }).success).toBe(false);
    expect(taxConfigSchema.safeParse({ ...ok, appliesTo: [] }).success).toBe(false);
  });
});

describe('group stays and snapshots', () => {
  it('prices each unit its own nights and runs the booking from the first arrival to the last departure', () => {
    const b = priceBooking({
      arrival: '2026-03-02',
      departure: '2026-03-06',
      units: [unit({ key: 'a' }), unit({ key: 'b', arrival: '2026-03-03', departure: '2026-03-05' })],
      taxes: [vat],
    });
    expect(b.units.map((u) => u.nights.length)).toEqual([4, 2]);
    expect(b.arrival).toBe('2026-03-02');
    expect(b.departure).toBe('2026-03-06');
    expect(b.nights).toBe(4);
    expect(b.accommodationTotal).toBe(600_000);
  });

  it('counts a fixed nightly fee once per night of each unit', () => {
    const b = priceBooking({
      arrival: '2026-03-02',
      departure: '2026-03-06',
      units: [unit({ key: 'a' }), unit({ key: 'b', arrival: '2026-03-03', departure: '2026-03-05' })],
      taxes: [tax({ id: 'fee', name: 'Tourism fee', kind: 'fixed_per_night', value: 1_500, compound: false, appliesTo: ['accommodation'] })],
    });
    expect(b.taxes[0]!.amount).toBe(6 * 1_500);
  });

  it('reuses nights that were already priced and prices only the new ones', () => {
    const fixed = { '2026-03-02': { rate: 90_000, source: 'custom' as const, extraGuests: 0 }, '2026-03-03': { rate: 90_000, source: 'custom' as const, extraGuests: 0 } };
    const u = priceUnit(unit({ fixedNights: fixed }), '2026-03-02', '2026-03-05');
    expect(u.nights.map((n) => n.rate)).toEqual([90_000, 90_000, 100_000]);
  });
});

describe('cancellation charge from the priced nights', () => {
  const nights = priceBooking({ arrival: '2026-03-06', departure: '2026-03-09', units: [unit()], taxes: [vat] });
  // Friday 1,250 (weekend), Saturday 1,250, Sunday 1,000.
  it('charges the first night and its taxes, not the average', () => {
    expect(nights.units[0]!.nights.map((n) => n.rate)).toEqual([125_000, 125_000, 100_000]);
    expect(firstNightsCharge(nights, [vat], 1)).toBe(Math.round(125_000 * 1.05));
    const terms = { policy: 'moderate' as const, freeUntilDays: 3, penaltyNights: 1 };
    const charge = cancellationCharge(terms, { arrival: '2026-03-06', nights: 3, grandTotal: nights.grandTotal, pricing: nights, taxRules: [vat] }, '2026-03-05');
    expect(charge.charge).toBe(131_250);
    // The old average would have been 1,166.67 plus VAT.
    expect(charge.charge).not.toBe(Math.round(nights.grandTotal / 3));
  });

  it('takes the first nights of every unit and the discount share', () => {
    const b = priceBooking({ arrival: '2026-03-02', departure: '2026-03-04', units: [unit({ key: 'a' }), unit({ key: 'b' })], discount: { type: 'percent', value: 1_000 }, taxes: [vat] });
    expect(firstNightsCharge(b, [vat], 1)).toBe(Math.round(200_000 * 0.9 * 1.05));
  });

  it('still charges the whole stay for a non-refundable plan', () => {
    const terms = { policy: 'non_refundable' as const, freeUntilDays: 0, penaltyNights: 1 };
    expect(cancellationCharge(terms, { arrival: '2026-03-06', nights: 3, grandTotal: nights.grandTotal, pricing: nights, taxRules: [vat] }, '2026-02-01').charge).toBe(nights.grandTotal);
  });
});

describe('netFee', () => {
  const rules = [tax({ id: 'city', name: 'City fee', value: 1000, compound: false, order: 1, appliesTo: ['accommodation'] }), vat];
  const price = priceBooking({ arrival: '2026-03-02', departure: '2026-03-04', units: [unit()], extras: [{ name: 'Transfer', quantity: 1, unitPrice: 50_000, mode: 'per_stay' }], taxes: rules });
  it('takes every tax on nights out of a fee of some nights, and the taxes of the stay out of a full one', () => {
    // One night: 1,000 + 10% city fee + 5% VAT on 1,100.
    expect(firstNightsCharge(price, rules, 1)).toBe(115_500);
    expect(netFee(115_500, price, rules)).toBe(100_000);
    expect(netFee(price.grandTotal, price, rules)).toBe(250_000);
    expect(netFee(0, price, rules)).toBe(0);
  });
  it('takes inclusive tax out too, and works without stored rules', () => {
    const inclusive = [tax({ inclusive: true })];
    const p = priceBooking({ arrival: '2026-03-02', departure: '2026-03-04', units: [unit()], extras: [], taxes: inclusive });
    expect(netFee(105_000, p, inclusive)).toBe(100_000);
    expect(netFee(105_000, p)).toBe(100_000);
  });
});
