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

export type PricingPlan = Pick<RatePlanFields, 'baseRate' | 'weekendRate' | 'weekendDays' | 'seasonalOverrides' | 'extraAdult' | 'extraChild'>;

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
  /** This unit's own stay, when it differs from the booking's (group bookings). */
  arrival?: DateString;
  departure?: DateString;
  /**
   * Nights already priced and agreed (the booking's snapshot). They are reused as they are; only nights that are not
   * in here are priced from the plan. The extra-guest charge is reused too when `extraGuests` is given.
   */
  fixedNights?: Readonly<Record<DateString, FixedNight>>;
}

export interface FixedNight {
  rate: Fils;
  source: RateSource | 'custom';
  extraGuests?: Fils;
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
  /** This unit's own stay. */
  arrival: DateString;
  departure: DateString;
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

export function priceUnit(unit: PriceUnitInput, defaultArrival: DateString, defaultDeparture: DateString): UnitPrice {
  const arrival = unit.arrival ?? defaultArrival;
  const departure = unit.departure ?? defaultDeparture;
  const nights = daysBetween(arrival, departure);
  if (!Number.isInteger(nights) || nights < 1) throw new RangeError('A stay needs at least one night');
  if (nights > MAX_STAY_NIGHTS) throw new RangeError(`A stay cannot be longer than ${MAX_STAY_NIGHTS} nights`);
  const { extraAdults, extraChildren } = extraGuests(unit.occupancy, unit.adults, unit.children);
  const perNightExtra = extraGuestCharge(unit.plan, extraAdults, extraChildren);
  const lines: NightLine[] = eachDay(arrival, addDays(departure, -1)).map((date) => {
    const fixed = unit.customRate != null ? undefined : unit.fixedNights?.[date];
    const priced = fixed
      ? { rate: fixed.rate, source: fixed.source }
      : unit.customRate != null
        ? { rate: unit.customRate, source: 'custom' as const }
        : nightlyRate(unit.plan, date, unit.manualRates?.[date] ?? null);
    assertFils(priced.rate);
    const extra = fixed?.extraGuests ?? perNightExtra;
    return { date, rate: priced.rate, source: priced.source, extraGuests: extra, total: priced.rate + extra };
  });
  const roomTotal = lines.reduce((s, l) => s + l.rate, 0);
  const extraGuestTotal = lines.reduce((s, l) => s + l.extraGuests, 0);
  return { key: unit.key, arrival, departure, nights: lines, roomTotal, extraGuestTotal, total: roomTotal + extraGuestTotal };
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
  /** Nights summed over the units, when they do not all stay the same nights (default: nights × units). */
  unitNights: number = nights * unitCount,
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
      const times = tax.kind === 'fixed_per_night' ? unitNights : unitCount;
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
  const units = input.units.map((u) => priceUnit(u, input.arrival, input.departure));
  // A group's units may stay different nights: the booking runs from the first arrival to the last departure.
  const arrival = units.reduce((m, u) => (u.arrival < m ? u.arrival : m), units[0]!.arrival);
  const departure = units.reduce((m, u) => (u.departure > m ? u.departure : m), units[0]!.departure);
  const nights = daysBetween(arrival, departure);
  const unitNights = units.reduce((s, u) => s + u.nights.length, 0);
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
  const taxes = computeTaxes(input.taxes ?? [], buckets, nights, input.units.length, unitNights);

  const netTotal = buckets.accommodation + buckets.extras;
  const inclusiveTaxTotal = taxes.filter((t) => t.inclusive).reduce((s, t) => s + t.amount, 0);
  const exclusiveTaxTotal = taxes.filter((t) => !t.inclusive).reduce((s, t) => s + t.amount, 0);
  return {
    arrival,
    departure,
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

export interface NetNight {
  /** `UnitPrice.key`: the unit. */
  key: string;
  date: DateString;
  amount: Fils;
}

/**
 * What a stay earns without tax and fees: each night after discount, and the extras. Inclusive taxes are taken out of
 * the entered prices. Rounding is carried from night to night, so the nights always add up to the exact room total.
 */
export function netRevenue(p: PriceBreakdown, taxRules: readonly TaxRule[] = []): { nights: NetNight[]; room: Fils; extras: Fils } {
  const discounted = p.accommodationTotal - (p.discount?.amount ?? 0);
  let roomTax = 0;
  if (p.inclusiveTaxTotal > 0) {
    const unitNights = p.units.reduce((s, u) => s + u.nights.length, 0);
    const own = computeTaxes(taxRules, { accommodation: discounted, extras: 0 }, p.nights, p.units.length, unitNights).reduce((s, t) => s + (t.inclusive ? t.amount : 0), 0);
    // Older bookings did not store their tax rules: the tax is then split by price.
    roomTax = taxRules.length > 0 ? Math.min(own, p.inclusiveTaxTotal) : Math.round((p.inclusiveTaxTotal * discounted) / p.netTotal);
  }
  const room = discounted - roomTax;
  let gross = 0;
  let given = 0;
  const nights = p.units
    .flatMap((u) => u.nights.map((n) => ({ key: u.key, date: n.date, total: n.total })))
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(({ key, date, total }) => {
      gross += total;
      const upTo = p.accommodationTotal > 0 ? Math.round((room * gross) / p.accommodationTotal) : 0;
      const amount = upTo - given;
      given = upTo;
      return { key, date, amount };
    });
  return { nights, room, extras: p.extrasTotal - (p.inclusiveTaxTotal - roomTax) };
}

/** A cancellation or no-show fee without the taxes in it. A fee of the whole stay earns what the stay would have. */
export function netFee(fee: Fils, p: PriceBreakdown, taxRules: readonly TaxRule[] = []): Fils {
  if (fee === p.grandTotal) return p.netTotal - p.inclusiveTaxTotal;
  let net = p.netTotal - p.inclusiveTaxTotal;
  let gross = p.grandTotal;
  if (taxRules.length > 0) {
    // The fee is a number of nights, so only the taxes on nights are in it.
    const nights = p.accommodationTotal - (p.discount?.amount ?? 0);
    const unitNights = p.units.reduce((s, u) => s + u.nights.length, 0);
    const taxes = computeTaxes(taxRules, { accommodation: nights, extras: 0 }, p.nights, p.units.length, unitNights);
    net = nights - taxes.reduce((s, t) => s + (t.inclusive ? t.amount : 0), 0);
    gross = nights + taxes.reduce((s, t) => s + (t.inclusive ? 0 : t.amount), 0);
  }
  return gross > 0 ? Math.round((fee * net) / gross) : fee;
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
 * the first `penaltyNights` nights of each unit are charged: their own price (extra guests included) with the taxes
 * on them, not an average of the stay. Without the stored price breakdown the share of the total is used. A
 * non-refundable plan charges the whole stay; a no-show is never free.
 */
export function cancellationCharge(
  terms: CancellationTerms,
  booking: { arrival: DateString; nights: number; grandTotal: Fils; pricing?: PriceBreakdown; taxRules?: readonly TaxRule[] },
  today: DateString,
  options: { noShow?: boolean } = {},
): CancellationCharge {
  const daysBeforeArrival = daysBetween(today, booking.arrival);
  const nonRefundable = terms.policy === 'non_refundable';
  const free = !nonRefundable && !options.noShow && daysBeforeArrival >= terms.freeUntilDays;
  const chargedNights = free ? 0 : nonRefundable ? booking.nights : Math.min(terms.penaltyNights, booking.nights);
  let charge: Fils;
  if (chargedNights === 0) charge = 0;
  else if (nonRefundable) charge = booking.grandTotal;
  else if (booking.pricing && booking.taxRules) charge = firstNightsCharge(booking.pricing, booking.taxRules, chargedNights);
  else charge = booking.nights > 0 ? Math.round((booking.grandTotal * chargedNights) / booking.nights) : 0;
  return { free: charge === 0, daysBeforeArrival, chargedNights, charge };
}

/** The first `count` nights of every unit, as priced on the booking, with the discount's share and the taxes on those nights. */
export function firstNightsCharge(pricing: PriceBreakdown, taxRules: readonly TaxRule[], count: number): Fils {
  let raw = 0;
  let nights = 0;
  for (const u of pricing.units) {
    const first = u.nights.slice(0, count);
    nights += first.length;
    raw += first.reduce((s, n) => s + n.total, 0);
  }
  const discount = pricing.accommodationTotal > 0 && pricing.discount ? Math.round((raw * pricing.discount.amount) / pricing.accommodationTotal) : 0;
  const accommodation = raw - discount;
  const taxes = computeTaxes(taxRules, { accommodation, extras: 0 }, count, pricing.units.length, nights);
  const exclusive = taxes.filter((t) => !t.inclusive).reduce((s, t) => s + t.amount, 0);
  return accommodation + exclusive;
}

/** `SBV-2026-00042`: property code, year, sequence number padded to five digits. */
export function confirmationNumber(code: string, year: number, sequence: number): string {
  return `${code}-${year}-${String(sequence).padStart(5, '0')}`;
}
