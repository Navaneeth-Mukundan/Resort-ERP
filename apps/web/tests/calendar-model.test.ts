import { describe, expect, it } from 'vitest';
import type { CalendarBar, CalendarBlock, CalendarType } from '@resort/shared';
import { applyDrag, barDetail, barSpan, buildRows, clampSelection, clipStay, findConflict, freePerDay, isEditable, roomMove, selectionStay, visibleSlice, weekendColumns } from '@/lib/calendar/model';

const types: CalendarType[] = [
  { id: 't1', name: 'Villa', category: 'villa', units: [{ id: 'u1', name: 'V-1', floor: '', active: true }, { id: 'u2', name: 'V-2', floor: '', active: true }, { id: 'u3', name: 'V-3', floor: '', active: false }] },
  { id: 't2', name: 'Suite', category: 'suite', units: [{ id: 'u4', name: 'S-1', floor: '1', active: true }] },
];
const bar = (over: Partial<CalendarBar>): CalendarBar => ({
  bookingId: 'b1', lineId: 'l1', past: false, confirmationNo: 'X-1', status: 'confirmed', source: 'direct', guestName: 'Guest', unitId: 'u1', arrival: '2026-03-03', departure: '2026-03-06', nights: 3,
  groupName: '', unitCount: 1, adults: 2, children: 0, total: 100, balance: 0, ...over,
});
const block: CalendarBlock = { id: 'k1', unitId: 'u2', from: '2026-03-04', to: '2026-03-05', reason: 'Repaint' };

describe('rows and virtual window', () => {
  it('lists type headers with their units, and hides the units of a collapsed type', () => {
    expect(buildRows(types, new Set()).map((r) => (r.kind === 'type' ? `T:${r.name}` : r.name))).toEqual(['T:Villa', 'V-1', 'V-2', 'V-3', 'T:Suite', 'S-1']);
    expect(buildRows(types, new Set(['t1'])).map((r) => (r.kind === 'type' ? `T:${r.name}` : r.name))).toEqual(['T:Villa', 'T:Suite', 'S-1']);
  });

  it('renders only what is on screen plus the overscan, even with 200+ units', () => {
    expect(visibleSlice(0, 440, 1000, 44, 6)).toEqual({ start: 0, end: 16 });
    expect(visibleSlice(4400, 440, 1000, 44, 6)).toEqual({ start: 94, end: 116 });
    expect(visibleSlice(43_000, 440, 1000, 44, 6)).toEqual({ start: 971, end: 994 });
    expect(visibleSlice(99_999, 440, 1000, 44, 6).end).toBe(1000);
  });
});

describe('stays on the window', () => {
  it('clips a stay to the window and flags what runs past either side', () => {
    expect(clipStay('2026-03-02', 7, '2026-03-03', '2026-03-06')).toEqual({ start: 1, end: 4, clipStart: false, clipEnd: false });
    expect(clipStay('2026-03-02', 7, '2026-02-27', '2026-03-04')).toEqual({ start: 0, end: 2, clipStart: true, clipEnd: false });
    expect(clipStay('2026-03-02', 7, '2026-03-07', '2026-03-12')).toEqual({ start: 5, end: 7, clipStart: false, clipEnd: true });
    expect(clipStay('2026-03-02', 7, '2026-02-20', '2026-03-02')).toBeNull();
    expect(clipStay('2026-03-02', 7, '2026-03-09', '2026-03-10')).toBeNull();
  });

  it('draws a stay from the middle of the arrival day to the middle of the departure day', () => {
    expect(barSpan('2026-03-02', 7, '2026-03-03', '2026-03-06')).toEqual({ start: 1.5, end: 4.5, clipStart: false, clipEnd: false });
    // Back to back: one guest leaves as the next arrives, on the same day.
    expect(barSpan('2026-03-02', 7, '2026-03-06', '2026-03-07')!.start).toBe(4.5);
    expect(barSpan('2026-03-02', 7, '2026-02-27', '2026-03-02')).toEqual({ start: 0, end: 0.5, clipStart: true, clipEnd: false });
    expect(barSpan('2026-03-02', 7, '2026-03-08', '2026-03-09')).toEqual({ start: 6.5, end: 7, clipStart: false, clipEnd: true });
    expect(barSpan('2026-03-02', 7, '2026-02-20', '2026-03-01')).toBeNull();
    expect(barSpan('2026-03-02', 7, '2026-03-09', '2026-03-10')).toBeNull();
  });

  it('shows initials only on narrow bars, with the nights when they fit', () => {
    expect(barDetail(36)).toEqual({ fullName: false, nights: false, dot: false });
    expect(barDetail(66)).toMatchObject({ fullName: false, nights: true });
    expect(barDetail(150)).toEqual({ fullName: true, nights: true, dot: true });
  });

  it("marks the property's weekend nights", () => {
    expect(weekendColumns('2026-03-02', 7, [5, 6])).toEqual([4, 5]);
    expect(weekendColumns('2026-03-02', 7, [6, 0])).toEqual([5, 6]);
  });
});

describe('availability summary', () => {
  it('counts free active units per day, with bookings and out-of-order blocks taking units away', () => {
    // 2026-03-02 Monday. V-3 is inactive and never counts.
    const free = freePerDay(types[0]!, [bar({})], [block], '2026-03-02', 7);
    expect(free).toEqual([2, 1, 0, 0, 2, 2, 2]);
  });
});

describe('conflicts and drags', () => {
  const bars = [bar({})];
  it('finds a booked or blocked unit and lets a booking pass over its own nights', () => {
    expect(findConflict(bars, [block], { unitId: 'u1', arrival: '2026-03-05', departure: '2026-03-08' })).toEqual({ kind: 'booked', bookingId: 'b1' });
    expect(findConflict(bars, [block], { unitId: 'u1', arrival: '2026-03-06', departure: '2026-03-08' })).toBeNull();
    expect(findConflict(bars, [block], { unitId: 'u2', arrival: '2026-03-05', departure: '2026-03-06' })).toEqual({ kind: 'blocked' });
    expect(findConflict(bars, [block], { unitId: 'u2', arrival: '2026-03-06', departure: '2026-03-07' })).toBeNull();
    expect(findConflict(bars, [], { unitId: 'u1', arrival: '2026-03-04', departure: '2026-03-07' }, { bookingId: 'b1', unitId: 'u1' })).toBeNull();
  });

  it('moves a stay, or pulls one edge, and refuses to remove the last night', () => {
    const b = bar({});
    expect(applyDrag(b, 'move', 2, 'u2')).toEqual({ unitId: 'u2', arrival: '2026-03-05', departure: '2026-03-08' });
    expect(applyDrag(b, 'end', 2, 'u1')).toEqual({ unitId: 'u1', arrival: '2026-03-03', departure: '2026-03-08' });
    expect(applyDrag(b, 'start', -1, 'u1')).toEqual({ unitId: 'u1', arrival: '2026-03-02', departure: '2026-03-06' });
    expect(applyDrag(b, 'start', 3, 'u1')).toBeNull();
    expect(applyDrag(b, 'end', -3, 'u1')).toBeNull();
    expect(applyDrag(b, 'end', -2, 'u1')).toEqual({ unitId: 'u1', arrival: '2026-03-03', departure: '2026-03-04' });
  });
});

describe('drag to create', () => {
  it('turns columns into nights in either direction', () => {
    expect(selectionStay('2026-03-02', 1, 3)).toEqual({ arrival: '2026-03-03', departure: '2026-03-06' });
    expect(selectionStay('2026-03-02', 3, 1)).toEqual({ arrival: '2026-03-03', departure: '2026-03-06' });
  });

  it('stops the selection before the first taken night', () => {
    const bars = [bar({ arrival: '2026-03-05', departure: '2026-03-07' })];
    expect(clampSelection(bars, [], 'u1', '2026-03-02', 0, 6)).toEqual({ arrival: '2026-03-02', departure: '2026-03-05' });
    expect(clampSelection(bars, [], 'u1', '2026-03-02', 6, 0)).toEqual({ arrival: '2026-03-07', departure: '2026-03-09' });
    // Starting on a taken night selects nothing.
    expect(clampSelection(bars, [], 'u1', '2026-03-02', 3, 5)).toBeNull();
  });
});

describe('a guest who is in house', () => {
  const stay = { unitId: 'u1', arrival: '2026-03-03', departure: '2026-03-06' };
  it('moves to another unit from today on, and keeps the stay on its own unit', () => {
    expect(roomMove(stay, 'u2', '2026-03-05')).toEqual({ unitId: 'u2', arrival: '2026-03-05', departure: '2026-03-06' });
    expect(roomMove(stay, 'u1', '2026-03-05')).toEqual(stay);
    expect(roomMove(stay, 'u2', '2026-03-06')).toBeNull();
  });
  it('cannot be dragged in a room they have left', () => {
    expect(isEditable({ status: 'checked_in', past: false })).toBe(true);
    expect(isEditable({ status: 'checked_in', past: true })).toBe(false);
    expect(isEditable({ status: 'checked_out', past: false })).toBe(false);
  });
});
