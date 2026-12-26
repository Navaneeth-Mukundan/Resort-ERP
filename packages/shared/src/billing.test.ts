import { describe, expect, it } from 'vitest';
import { cancellationFeeLine, creditLine, splitByWeight, sumLines, taxedLines, vatSummary } from './billing';
import type { InvoiceLine } from './billing';
import { priceBooking } from './pricing';
import type { PricingPlan, TaxRule } from './pricing';

const plan: PricingPlan = { baseRate: 33_333, weekendRate: null, weekendDays: [5, 6], seasonalOverrides: [], extraAdult: 0, extraChild: 0 };
const vat: TaxRule = { id: 'vat', name: 'VAT', kind: 'percentage', value: 500, inclusive: false, compound: true, order: 100, appliesTo: ['accommodation', 'extras'], enabled: true };
const fee: TaxRule = { ...vat, id: 'fee', name: 'Tourism fee', kind: 'fixed_per_night', value: 1_500, order: 30, appliesTo: ['accommodation'] };
const price = (taxRules: TaxRule[]) =>
  priceBooking({
    arrival: '2026-03-02',
    departure: '2026-03-05',
    units: [{ key: 'a', adults: 2, children: 0, occupancy: 2, plan }],
    extras: [{ name: 'Transfer', unitPrice: 7_777, quantity: 1, mode: 'per_stay' }],
    discount: { type: 'percent', value: 1_000 },
    taxes: taxRules,
  });
const line = (over: Partial<InvoiceLine> = {}): InvoiceLine => ({ description: 'x', quantity: 1, unitPrice: 333, discount: 0, net: 333, vatRate: 500, vat: 17, total: 350, ...over });

describe('splitByWeight', () => {
  it('always adds up to the total', () => {
    expect(splitByWeight(100, [1, 1, 1])).toEqual([33, 34, 33]);
    expect(splitByWeight(7, [0, 5, 0, 3]).reduce((a, b) => a + b, 0)).toBe(7);
    expect(splitByWeight(5, [0, 0])).toEqual([0, 0]);
  });
});

describe('taxedLines', () => {
  it.each([
    ['VAT on top', [fee, vat]],
    ['VAT inside the prices', [{ ...vat, inclusive: true }]],
    ['VAT not on extras', [fee, { ...vat, appliesTo: ['accommodation' as const] }]],
    ['no VAT', [fee]],
  ])('adds up to the grand total to the fils: %s', (_name, rules) => {
    const p = price(rules);
    const lines = taxedLines(p, rules, 'vat');
    expect(sumLines(lines).total).toBe(p.grandTotal);
    expect(sumLines(lines).vat).toBe(p.taxes.find((t) => t.id === 'vat')?.amount ?? 0);
    expect(lines.every((l) => l.net + l.vat === l.total)).toBe(true);
  });
});

describe('cancellationFeeLine', () => {
  it('takes the VAT out of the fee', () => {
    expect(cancellationFeeLine(105_000, price([vat]), 'vat')).toMatchObject({ net: 100_000, vat: 5_000, vatRate: 500, total: 105_000 });
  });
});

describe('creditLine', () => {
  it('credits a line in parts without losing a fils of VAT', () => {
    const first = creditLine(line(), { total: 0, vat: 0 }, 111);
    const second = creditLine(line(), { total: 111, vat: first.vat }, 239);
    expect(first.vat + second.vat).toBe(17);
    expect(first.net + second.net).toBe(333);
  });
});

describe('vatSummary', () => {
  it('groups by rate, highest first', () => {
    expect(vatSummary([line({ vatRate: 0, vat: 0, total: 333 }), line(), line()])).toEqual([{ rate: 500, net: 666, vat: 34 }, { rate: 0, net: 333, vat: 0 }]);
  });
});
