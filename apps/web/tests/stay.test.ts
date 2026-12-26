import { describe, expect, it } from 'vitest';
import type { AvailabilityType, AvailabilityUnit, BookingRecord } from '@resort/shared';
import { isLastInHouse, linesWith, roomChoices, suggestedFee } from '@/lib/bookings/stay';

const line = (lineId: string, stayState: 'expected' | 'in_house' | 'checked_out') => ({ lineId, unitId: `u-${lineId}`, ratePlanId: 'p1', adults: 2, children: 1, customRate: null, arrival: '2026-03-03', departure: '2026-03-06', stayState });
const booking = (...units: ReturnType<typeof line>[]) =>
  ({ units, pricing: { units: [{ key: 'u-a', nights: [{ rate: 60000 }, { rate: 60000 }, { rate: 80000 }] }] } }) as unknown as BookingRecord;

describe('front desk rules', () => {
  it('changes one unit of a booking and sends the others as they are', () => {
    const units = linesWith(booking(line('a', 'in_house'), line('b', 'in_house')), 'b', { departure: '2026-03-05' });
    expect(units.map((u) => u.departure)).toEqual(['2026-03-06', '2026-03-05']);
    expect(units[0]).toEqual({ unitId: 'u-a', ratePlanId: 'p1', adults: 2, children: 1, customRate: null, arrival: '2026-03-03', departure: '2026-03-06' });
  });

  it('suggests a share of the first night for early check-in and of the last night for late check-out', () => {
    const b = booking(line('a', 'expected'));
    expect(suggestedFee(b, 'u-a', { mode: 'percent_of_night', value: 5000 }, 'first')).toBe(30000);
    expect(suggestedFee(b, 'u-a', { mode: 'percent_of_night', value: 5000 }, 'last')).toBe(40000);
    expect(suggestedFee(b, 'u-a', { mode: 'fixed', value: 12500 }, 'last')).toBe(12500);
    expect(suggestedFee(b, 'gone', { mode: 'percent_of_night', value: 5000 }, 'last')).toBe(0);
  });

  it('settles the bill when the last unit in house leaves', () => {
    expect(isLastInHouse(booking(line('a', 'in_house'), line('b', 'in_house')), 'a')).toBe(false);
    expect(isLastInHouse(booking(line('a', 'in_house'), line('b', 'checked_out')), 'a')).toBe(true);
  });

  it('offers clean units first, and leaves out those out of order, too small or held by the same booking', () => {
    const unit = (id: string, status: AvailabilityUnit['status'], maxChildren = 1): AvailabilityUnit => ({ id, name: id, status, maxAdults: 2, maxChildren, floor: '' });
    const type = { freeUnits: [unit('R10', 'vacant_clean'), unit('R1', 'vacant_dirty'), unit('R2', 'vacant_clean'), unit('R3', 'out_of_order'), unit('R4', 'vacant_clean', 0), unit('u-b', 'vacant_clean')] } as AvailabilityType;
    expect(roomChoices(type, booking(line('a', 'expected'), line('b', 'expected')), line('a', 'expected')).map((u) => u.id)).toEqual(['R2', 'R10', 'R1']);
  });
});
