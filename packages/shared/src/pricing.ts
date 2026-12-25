import { z } from 'zod';
import { assertFils } from './money';
import type { Fils } from './money';
import { daysBetween, eachDay, addDays, extraGuestCharge, nightlyRate } from './rates';
import type { DateString, RateSource } from './rates';
import type { RatePlanFields } from './units';

/**
 * The pricing engine: pure functions, integer fils only, no I/O. The API feeds it rate plans, manual prices and
 * tax settings; the web app can run the same code to preview a price. Every number a guest is charged comes from here.
 */

// ---------------------------------------------------------------------------
// Tax configuration
// ---------------------------------------------------------------------------

export const TAX_KINDS = ['percentage', 'fixed_per_night', 'fixed_per_stay'] as const;
export type TaxKind = (typeof TAX_KINDS)[number];

/** What a tax is charged on: nights and extra-guest charges (after discount), or extras. */
export const TAX_CATEGORIES = ['accommodation', 'extras'] as const;
export type TaxCategory = (typeof TAX_CATEGORIES)[number];

/**
 * One line of the `taxConfigs` collection.
 * - `percentage`: `value` is in basis points (500 = 5%).
 * - `fixed_per_night`: `value` is fils per unit and night. `fixed_per_stay`: fils once per unit.
 * - `inclusive`: the entered prices already contain the tax, so it is shown but not added.
 * - `compound`: the tax is charged on the base plus every exclusive tax with a lower `order` (VAT on a fee).
 */
const taxConfigBase = z.object({
  name: z.string().trim().min(1).max(60),
  kind: z.enum(TAX_KINDS),
  value: z.number().int().min(0).max(100_000_000),
  inclusive: z.boolean(),
  compound: z.boolean(),
  order: z.number().int().min(0).max(1000),
  appliesTo: z.array(z.enum(TAX_CATEGORIES)).min(1).max(2),
  enabled: z.boolean(),
});
export const taxConfigSchema = taxConfigBase
  .refine((v) => v.kind !== 'percentage' || v.value <= 100_000, { message: 'A percentage cannot be above 1000%', path: ['value'] })
  .refine((v) => !(v.compound && v.inclusive), { message: 'An inclusive tax cannot be compound', path: ['compound'] });
export const updateTaxConfigSchema = taxConfigBase.partial();

export type TaxConfigFields = z.infer<typeof taxConfigSchema>;
export interface TaxConfigRecord extends TaxConfigFields {
  id: string;
  propertyId: string;
  /** Stable key for the defaults (vat, municipality_fee, tourism_fee, service_charge); null for custom taxes. */
  code: string | null;
}
export interface TaxRule extends TaxConfigFields {
  id: string;
}

/**
 * Defaults created for every property. Only VAT is switched on (5%, the UAE standard rate). The others are
 * disabled placeholders with a zero value until the client's accountant confirms what applies and at what rate.
 */
export const DEFAULT_TAX_CONFIGS: readonly (TaxConfigFields & { code: string })[] = [
  { code: 'service_charge', name: 'Service charge', kind: 'percentage', value: 0, inclusive: false, compound: false, order: 10, appliesTo: ['accommodation', 'extras'], enabled: false },
  { code: 'municipality_fee', name: 'Municipality fee', kind: 'percentage', value: 0, inclusive: false, compound: false, order: 20, appliesTo: ['accommodation'], enabled: false },
  { code: 'tourism_fee', name: 'Tourism fee', kind: 'fixed_per_night', value: 0, inclusive: false, compound: false, order: 30, appliesTo: ['accommodation'], enabled: false },
  { code: 'vat', name: 'VAT', kind: 'percentage', value: 500, inclusive: false, compound: true, order: 100, appliesTo: ['accommodation', 'extras'], enabled: true },
];

// ---------------------------------------------------------------------------
// Price input and output
// ---------------------------------------------------------------------------

export const EXTRA_MODES = ['per_stay', 'per_night', 'per_person', 'per_person_night'] as const;
export type ExtraMode = (typeof EXTRA_MODES)[number];

export const DISCOUNT_TYPES = ['percent', 'fixed'] as const;
export type DiscountType = (typeof DISCOUNT_TYPES)[number];

export interface PricingPlan extends Pick<RatePlanFields, 'baseRate' | 'weekendRate' | 'weekendDays' | 'seasonalOverrides' | 'extraAdult' | 'extraChild'> {}

export interface PriceUnitInput {
  /** Identifies the line in the result. */
  key: string;
  adults: number;
  children: number;
  /** Guests included in the nightly rate (the unit type's default occupancy). */
  occupancy: number;
  plan: PricingPlan;
  /** Prices set by hand on the rate calendar, by day. They beat the plan. */
  manualRates?: Readonly<Record<DateString, number>>;
  /** A rate agreed for this booking: replaces the plan and manual prices on every night. */
  customRate?: Fils | null;
}

export interface PriceExtraInput {
  name: string;
  quantity: number;
  unitPrice: Fils;
  mode: ExtraMode;
}

export interface PriceDiscountInput {
  type: DiscountType;
  /** Basis points for `percent` (1000 = 10%), fils for `fixed`. */
  value: number;
}

export interface PriceInput {
  arrival: DateString;
  departure: DateString;
  units: PriceUnitInput[];
  extras?: PriceExtraInput[];
  discount?: PriceDiscountInput | null;
  taxes?: readonly TaxRule[];
}

export interface NightLine {
  date: DateString;
  rate: Fils;
  source: RateSource | 'custom';
  extraGuests: Fils;
  total: Fils;
}

export interface UnitPrice {
  key: string;
  nights: NightLine[];
  roomTotal: Fils;
  extraGuestTotal: Fils;
  total: Fils;
}

export interface ExtraLine extends PriceExtraInput {
  amount: Fils;
}

export interface TaxLine {
  id: string;
  name: string;
  kind: TaxKind;
  /** Rate in basis points, or fils, as configured. */
  value: number;
  inclusive: boolean;
  /** The amount the tax was worked out from. */
  base: Fils;
  amount: Fils;
}

export interface PriceBreakdown {
  arrival: DateString;
  departure: DateString;
  nights: number;
  units: UnitPrice[];
  extras: ExtraLine[];
  /** Nights plus extra-guest charges, before discount. */
  accommodationTotal: Fils;
  extrasTotal: Fils;
  discount: { type: DiscountType; value: number; amount: Fils } | null;
  taxes: TaxLine[];
  /** Everything before the added (exclusive) taxes: accommodation after discount, plus extras. Inclusive taxes are inside it. */
  netTotal: Fils;
  inclusiveTaxTotal: Fils;
  exclusiveTaxTotal: Fils;
  /** What the guest pays. */
  grandTotal: Fils;
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

/** How many guests pay the extra-adult and extra-child charge: adults fill the included places first, children take what is left. */
export function extraGuests(occupancy: number, adults: number, children: number): { extraAdults: number; extraChildren: number } {
  const extraAdults = Math.max(0, adults - occupancy);
  const freePlaces = Math.max(0, occupancy - adults);
  return { extraAdults, extraChildren: Math.max(0, children - freePlaces) };
}

export const MAX_STAY_NIGHTS = 365;

export function priceUnit(unit: PriceUnitInput, arrival: DateString, departure: DateString): UnitPrice {
  const nights = daysBetween(arrival, departure);
  if (!Number.isInteger(nights) || nights < 1) throw new RangeError('A stay needs at least one night');
  if (nights > MAX_STAY_NIGHTS) throw new RangeError(`A stay cannot be longer than ${MAX_STAY_NIGHTS} nights`);
  const { extraAdults, extraChildren } = extraGuests(unit.occupancy, unit.adults, unit.children);
  const perNightExtra = extraGuestCharge(unit.plan, extraAdults, extraChildren);
  const lines: NightLine[] = eachDay(arrival, addDays(departure, -1)).map((date) => {
    const priced =
      unit.customRate != null ? { rate: unit.customRate, source: 'custom' as const } : nightlyRate(unit.plan, date, unit.manualRates?.[date] ?? null);
    assertFils(priced.rate);
    return { date, rate: priced.rate, source: priced.source, extraGuests: perNightExtra, total: priced.rate + perNightExtra };
  });
  const roomTotal = lines.reduce((s, l) => s + l.rate, 0);
  const extraGuestTotal = lines.reduce((s, l) => s + l.extraGuests, 0);
  return { key: unit.key, nights: lines, roomTotal, extraGuestTotal, total: roomTotal + extraGuestTotal };
}

export function extraAmount(extra: PriceExtraInput, nights: number, persons: number): Fils {
  const multiplier = { per_stay: 1, per_night: nights, per_person: persons, per_person_night: persons * nights }[extra.mode];
  return extra.unitPrice * extra.quantity * multiplier;
}

export function discountAmount(discount: PriceDiscountInput | null | undefined, accommodation: Fils): Fils {
  if (!discount || accommodation <= 0) return 0;
  const raw = discount.type === 'percent' ? Math.round((accommodation * discount.value) / 10_000) : discount.value;
  return Math.min(Math.max(0, raw), accommodation);
}

/**
 * Taxes in `order`. A percentage is worked out from the matching categories (after discount); a compound one
 * also from the exclusive taxes before it. An inclusive percentage is taken out of the entered price:
 * base × rate ÷ (100% + the inclusive rates on the same categories). Fixed amounts count once per unit.
 */
export function computeTaxes(
  taxes: readonly TaxRule[],
  buckets: Readonly<Record<TaxCategory, Fils>>,
  nights: number,
  unitCount: number,
): TaxLine[] {
  const active = taxes.filter((t) => t.enabled).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  const lines: TaxLine[] = [];
  let exclusiveSoFar = 0;
  const overlaps = (a: TaxRule, b: TaxRule): boolean => a.appliesTo.some((c) => b.appliesTo.includes(c));
  for (const tax of active) {
    const categoryBase = tax.appliesTo.reduce((s, c) => s + buckets[c], 0);
    let base: Fils;
    let amount: Fils;
    if (tax.kind === 'percentage') {
      base = categoryBase + (tax.compound ? exclusiveSoFar : 0);
      if (tax.inclusive) {
        const divisor =
          10_000 + active.filter((t) => t.kind === 'percentage' && t.inclusive && overlaps(t, tax)).reduce((s, t) => s + t.value, 0);
        amount = Math.round((base * tax.value) / divisor);
      } else {
        amount = Math.round((base * tax.value) / 10_000);
      }
    } else {
      const applies = tax.appliesTo.includes('accommodation');
      base = applies ? buckets.accommodation : 0;
      const times = tax.kind === 'fixed_per_night' ? nights * unitCount : unitCount;
      amount = applies ? tax.value * times : 0;
    }
    if (!tax.inclusive) exclusiveSoFar += amount;
    lines.push({ id: tax.id, name: tax.name, kind: tax.kind, value: tax.value, inclusive: tax.inclusive, base, amount });
  }
  return lines;
}

/** The whole price of a booking: nightly prices, extra guests, extras, discount and taxes. */
export function priceBooking(input: PriceInput): PriceBreakdown {
  if (input.units.length === 0) throw new RangeError('A booking needs at least one unit');
  const nights = daysBetween(input.arrival, input.departure);
  const units = input.units.map((u) => priceUnit(u, input.arrival, input.departure));
  const persons = input.units.reduce((s, u) => s + u.adults + u.children, 0);
  const extras: ExtraLine[] = (input.extras ?? []).map((e) => {
    assertFils(e.unitPrice);
    if (!Number.isInteger(e.quantity) || e.quantity < 1) throw new RangeError('An extra needs a whole quantity of at least 1');
    return { ...e, amount: extraAmount(e, nights, persons) };
  });

  const accommodationTotal = units.reduce((s, u) => s + u.total, 0);
  const extrasTotal = extras.reduce((s, e) => s + e.amount, 0);
  const off = discountAmount(input.discount, accommodationTotal);
  const buckets = { accommodation: accommodationTotal - off, extras: extrasTotal };
  const taxes = computeTaxes(input.taxes ?? [], buckets, nights, input.units.length);

  const netTotal = buckets.accommodation + buckets.extras;
  const inclusiveTaxTotal = taxes.filter((t) => t.inclusive).reduce((s, t) => s + t.amount, 0);
  const exclusiveTaxTotal = taxes.filter((t) => !t.inclusive).reduce((s, t) => s + t.amount, 0);
  return {
    arrival: input.arrival,
    departure: input.departure,
    nights,
    units,
    extras,
    accommodationTotal,
    extrasTotal,
    discount: input.discount && off > 0 ? { type: input.discount.type, value: input.discount.value, amount: off } : null,
    taxes,
    netTotal,
    inclusiveTaxTotal,
    exclusiveTaxTotal,
    grandTotal: netTotal + exclusiveTaxTotal,
  };
}

/** Change in what the guest pays when a booking is re-priced: positive means the guest owes more. */
export const priceDifference = (before: Pick<PriceBreakdown, 'grandTotal'>, after: Pick<PriceBreakdown, 'grandTotal'>): Fils =>
  after.grandTotal - before.grandTotal;

// ---------------------------------------------------------------------------
// Cancellation
// ---------------------------------------------------------------------------

export interface CancellationTerms {
  policy: RatePlanFields['cancellation']['policy'];
  freeUntilDays: number;
  penaltyNights: number;
}

export interface CancellationCharge {
  /** True when nothing is charged. */
  free: boolean;
  daysBeforeArrival: number;
  chargedNights: number;
  charge: Fils;
}

/**
 * What a cancellation (or a no-show) costs. Cancelling at least `freeUntilDays` before arrival is free; later,
 * `penaltyNights` nights are charged (the share of the total they represent, taxes included). A non-refundable
 * plan charges the whole stay; a no-show is never free.
 */
export function cancellationCharge(
  terms: CancellationTerms,
  booking: { arrival: DateString; nights: number; grandTotal: Fils },
  today: DateString,
  options: { noShow?: boolean } = {},
): CancellationCharge {
  const daysBeforeArrival = daysBetween(today, booking.arrival);
  const nonRefundable = terms.policy === 'non_refundable';
  const free = !nonRefundable && !options.noShow && daysBeforeArrival >= terms.freeUntilDays;
  const chargedNights = free ? 0 : nonRefundable ? booking.nights : Math.min(terms.penaltyNights, booking.nights);
  const charge = booking.nights > 0 ? Math.round((booking.grandTotal * chargedNights) / booking.nights) : 0;
  return { free: charge === 0, daysBeforeArrival, chargedNights, charge };
}

/** `SBV-2026-00042`: property code, year, sequence number padded to five digits. */
export function confirmationNumber(code: string, year: number, sequence: number): string {
  return `${code}-${year}-${String(sequence).padStart(5, '0')}`;
}
