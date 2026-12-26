import { stayFeeAmount } from '@resort/shared';
import type { AvailabilityType, AvailabilityUnit, BookingRecord, BookingUnitInput, BookingUnitRecord, StayFee } from '@resort/shared';

/** Front desk rules that need no browser, so they are tested on their own. */

/** The units of a booking as a change request, with a change to one of them. */
export function linesWith(booking: Pick<BookingRecord, 'units'>, lineId: string, patch: Partial<BookingUnitInput>): BookingUnitInput[] {
  return booking.units.map((l) => ({
    unitId: l.unitId,
    ratePlanId: l.ratePlanId,
    adults: l.adults,
    children: l.children,
    customRate: l.customRate,
    arrival: l.arrival,
    departure: l.departure,
    ...(l.lineId === lineId ? patch : {}),
  }));
}

/** The suggested early check-in fee (from the first night) or late check-out fee (from the last night), before tax. */
export function suggestedFee(booking: Pick<BookingRecord, 'pricing'>, unitId: string, fee: StayFee, night: 'first' | 'last'): number {
  const nights = booking.pricing.units.find((u) => u.key === unitId)?.nights ?? [];
  return stayFeeAmount(fee, nights.at(night === 'first' ? 0 : -1)?.rate ?? 0);
}

/** True when nobody else of this booking is in house, so the bill has to be settled now. */
export const isLastInHouse = (booking: Pick<BookingRecord, 'units'>, lineId: string): boolean => !booking.units.some((l) => l.lineId !== lineId && l.stayState === 'in_house');

const READY: Record<AvailabilityUnit['status'], number> = { vacant_clean: 0, vacant_dirty: 1, occupied: 2, out_of_order: 3 };

/** Units a guest can be given: in service, large enough and not held by the same booking. Clean ones come first. */
export function roomChoices(type: AvailabilityType, booking: Pick<BookingRecord, 'units'>, line: Pick<BookingUnitRecord, 'lineId' | 'adults' | 'children'>): AvailabilityUnit[] {
  const held = new Set(booking.units.filter((l) => l.lineId !== line.lineId).map((l) => l.unitId));
  return type.freeUnits
    .filter((u) => u.status !== 'out_of_order' && !held.has(u.id) && u.maxAdults >= line.adults && u.maxChildren >= line.children)
    .sort((a, b) => READY[a.status] - READY[b.status] || a.name.localeCompare(b.name, 'en', { numeric: true }));
}
