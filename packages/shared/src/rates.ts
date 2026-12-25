import type { RatePlanFields } from './units';

/** Calendar days are plain `YYYY-MM-DD` strings: no time zones, no off-by-one at midnight. */
export type DateString = string;

const MS_PER_DAY = 86_400_000;
const toUtc = (d: DateString): number => Date.parse(`${d}T00:00:00Z`);

export const addDays = (d: DateString, days: number): DateString => new Date(toUtc(d) + days * MS_PER_DAY).toISOString().slice(0, 10);
export const daysBetween = (from: DateString, to: DateString): number => Math.round((toUtc(to) - toUtc(from)) / MS_PER_DAY);

/** 0 Sunday … 6 Saturday. */
export const weekdayOf = (d: DateString): number => new Date(toUtc(d)).getUTCDay();

export function eachDay(from: DateString, to: DateString): DateString[] {
  const out: DateString[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

export type RateSource = 'manual' | 'season' | 'weekend' | 'base';

type PricingPlan = Pick<RatePlanFields, 'baseRate' | 'weekendRate' | 'weekendDays' | 'seasonalOverrides'>;

/**
 * Price (fils) of one night. A manual price from the rate calendar wins; then a seasonal override
 * (its own weekend rate on weekend nights, if it has one); then the plan's weekend rate; then the base rate.
 * When several seasons cover the date, the one listed last wins.
 */
export function nightlyRate(plan: PricingPlan, date: DateString, manual?: number | null): { rate: number; source: RateSource } {
  if (manual != null) return { rate: manual, source: 'manual' };
  const weekend = plan.weekendDays.includes(weekdayOf(date));
  const season = [...plan.seasonalOverrides].reverse().find((s) => s.from <= date && date <= s.to);
  if (season) return { rate: weekend && season.weekendRate != null ? season.weekendRate : season.rate, source: 'season' };
  if (weekend && plan.weekendRate != null) return { rate: plan.weekendRate, source: 'weekend' };
  return { rate: plan.baseRate, source: 'base' };
}

/** Extra charge per night for guests beyond the plan's included adults/children (guests over `included` adults). */
export function extraGuestCharge(plan: Pick<RatePlanFields, 'extraAdult' | 'extraChild'>, extraAdults: number, extraChildren: number): number {
  return Math.max(0, extraAdults) * plan.extraAdult + Math.max(0, extraChildren) * plan.extraChild;
}

export const DEFAULT_WEEKEND_DAYS: readonly number[] = [5, 6];
