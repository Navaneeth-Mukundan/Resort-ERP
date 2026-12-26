import { addDays, daysBetween } from '@resort/shared';
import type { CalendarBar, CalendarBlock, CalendarType } from '@resort/shared';

/** Geometry and rules of the tape chart. Pure functions, so they are tested without a browser. */

export const ROW_HEIGHT = 44;
export const OVERSCAN_ROWS = 6;

export type ChartRow =
  | { kind: 'type'; typeId: string; name: string; unitCount: number; expanded: boolean }
  | { kind: 'unit'; typeId: string; unitId: string; name: string; floor: string; active: boolean };

/** Type headers with their units underneath (unless the type is collapsed): the rows the chart shows, top to bottom. */
export function buildRows(types: readonly CalendarType[], collapsed: ReadonlySet<string>): ChartRow[] {
  const rows: ChartRow[] = [];
  for (const type of types) {
    const expanded = !collapsed.has(type.id);
    rows.push({ kind: 'type', typeId: type.id, name: type.name, unitCount: type.units.length, expanded });
    if (expanded) for (const u of type.units) rows.push({ kind: 'unit', typeId: type.id, unitId: u.id, name: u.name, floor: u.floor, active: u.active });
  }
  return rows;
}

/** The slice of rows to render for a scroll position: what is on screen plus a few rows either side. */
export function visibleSlice(scrollTop: number, viewportHeight: number, rowCount: number, rowHeight = ROW_HEIGHT, overscan = OVERSCAN_ROWS): { start: number; end: number } {
  const first = Math.floor(scrollTop / rowHeight);
  const last = Math.ceil((scrollTop + viewportHeight) / rowHeight);
  return { start: Math.max(0, first - overscan), end: Math.min(rowCount, last + overscan) };
}

/** Column of a day in the window (can be negative or beyond the end). */
export const dayIndex = (from: string, day: string): number => daysBetween(from, day);

/** A stay as columns of the window: `start` to `end` (exclusive), clipped to the window, and whether it continues past either side. */
export function clipStay(from: string, days: number, arrival: string, departure: string): { start: number; end: number; clipStart: boolean; clipEnd: boolean } | null {
  const a = dayIndex(from, arrival);
  const d = dayIndex(from, departure);
  if (d <= 0 || a >= days) return null;
  return { start: Math.max(0, a), end: Math.min(days, d), clipStart: a < 0, clipEnd: d > days };
}

/**
 * Where a stay is drawn, in columns: from the middle of the arrival day to the middle of the departure day, so a guest
 * leaving and one arriving share a day. Clipped to the window; a stay leaving on the first day keeps its last half day.
 */
export function barSpan(from: string, days: number, arrival: string, departure: string): { start: number; end: number; clipStart: boolean; clipEnd: boolean } | null {
  const a = dayIndex(from, arrival);
  const d = dayIndex(from, departure);
  if (d < 0 || a >= days) return null;
  return { start: a < 0 ? 0 : a + 0.5, end: d >= days ? days : d + 0.5, clipStart: a < 0, clipEnd: d >= days };
}

/** What fits in a bar of this many pixels: the whole name, or initials, with the nights and the source dot when there is room. */
export function barDetail(width: number): { fullName: boolean; nights: boolean; dot: boolean } {
  return { fullName: width >= 112, nights: width >= 64, dot: width >= 84 };
}

export const barKey = (bar: Pick<CalendarBar, 'bookingId' | 'unitId' | 'arrival'>): string => `${bar.bookingId}:${bar.unitId}:${bar.arrival}`;

export const weekendColumns = (from: string, days: number, weekendDays: readonly number[]): number[] =>
  Array.from({ length: days }, (_, i) => i).filter((i) => weekendDays.includes(new Date(`${addDays(from, i)}T00:00:00Z`).getUTCDay()));

/** Free units of a type for each day of the window: active units without a stay or an out-of-order block that night. */
export function freePerDay(type: CalendarType, bars: readonly CalendarBar[], blocks: readonly CalendarBlock[], from: string, days: number): number[] {
  const units = type.units.filter((u) => u.active);
  const busy = new Map<string, boolean[]>(units.map((u) => [u.id, new Array<boolean>(days).fill(false)]));
  for (const bar of bars) {
    const mark = busy.get(bar.unitId);
    const clip = clipStay(from, days, bar.arrival, bar.departure);
    if (mark && clip) for (let i = clip.start; i < clip.end; i += 1) mark[i] = true;
  }
  for (const block of blocks) {
    const mark = busy.get(block.unitId);
    const clip = clipStay(from, days, block.from, addDays(block.to, 1));
    if (mark && clip) for (let i = clip.start; i < clip.end; i += 1) mark[i] = true;
  }
  return Array.from({ length: days }, (_, i) => units.filter((u) => !busy.get(u.id)![i]).length);
}

export interface StayRange {
  unitId: string;
  arrival: string;
  departure: string;
}

/** The stay that is in the way on that unit, or null when the nights are free. `ignore` is the bar being moved. */
export function findConflict(
  bars: readonly CalendarBar[],
  blocks: readonly CalendarBlock[],
  range: StayRange,
  ignore?: { bookingId: string; unitId: string },
): { kind: 'booked' | 'blocked'; bookingId?: string } | null {
  for (const b of bars) {
    if (b.unitId !== range.unitId) continue;
    if (ignore && b.bookingId === ignore.bookingId && b.unitId === ignore.unitId) continue;
    if (b.arrival < range.departure && b.departure > range.arrival) return { kind: 'booked', bookingId: b.bookingId };
  }
  for (const k of blocks) {
    if (k.unitId === range.unitId && k.from < range.departure && addDays(k.to, 1) > range.arrival) return { kind: 'blocked' };
  }
  return null;
}

export type DragMode = 'move' | 'start' | 'end';

/** What a drag does to a stay: move it (any unit, any day), or pull its first or last night. Null when it would leave no night. */
export function applyDrag(bar: Pick<CalendarBar, 'unitId' | 'arrival' | 'departure'>, mode: DragMode, deltaDays: number, targetUnitId: string): StayRange | null {
  if (mode === 'move') return { unitId: targetUnitId, arrival: addDays(bar.arrival, deltaDays), departure: addDays(bar.departure, deltaDays) };
  if (mode === 'start') {
    const arrival = addDays(bar.arrival, deltaDays);
    return arrival < bar.departure ? { unitId: bar.unitId, arrival, departure: bar.departure } : null;
  }
  const departure = addDays(bar.departure, deltaDays);
  return departure > bar.arrival ? { unitId: bar.unitId, arrival: bar.arrival, departure } : null;
}

/** Can this bar be dragged? Not a stay that is over, nor the nights in a room the guest has moved out of. */
export const isEditable = (bar: Pick<CalendarBar, 'status' | 'past'>): boolean => !bar.past && (bar.status === 'confirmed' || bar.status === 'checked_in');

/** Dragging a guest who is in house to another unit moves the nights from today on; the nights behind them stay. Null when none are left. */
export function roomMove(bar: Pick<CalendarBar, 'unitId' | 'arrival' | 'departure'>, targetUnitId: string, today: string): StayRange | null {
  if (targetUnitId === bar.unitId) return { unitId: bar.unitId, arrival: bar.arrival, departure: bar.departure };
  const arrival = bar.arrival > today ? bar.arrival : today;
  return arrival < bar.departure ? { unitId: targetUnitId, arrival, departure: bar.departure } : null;
}

export const sameStay = (a: StayRange, b: StayRange): boolean => a.unitId === b.unitId && a.arrival === b.arrival && a.departure === b.departure;

/** Nights picked by dragging over empty cells from one column to another, in either direction. */
export function selectionStay(from: string, a: number, b: number): { arrival: string; departure: string } {
  const first = Math.min(a, b);
  const last = Math.max(a, b);
  return { arrival: addDays(from, first), departure: addDays(from, last + 1) };
}

/** The free stretch around a drag start: the selection stops before the first night that is taken. Null when the start cell is taken. */
export function clampSelection(
  bars: readonly CalendarBar[],
  blocks: readonly CalendarBlock[],
  unitId: string,
  from: string,
  startCol: number,
  endCol: number,
): { arrival: string; departure: string } | null {
  if (findConflict(bars, blocks, { unitId, ...selectionStay(from, startCol, startCol) })) return null;
  const step = endCol >= startCol ? 1 : -1;
  let reach = startCol;
  for (let c = startCol + step; step > 0 ? c <= endCol : c >= endCol; c += step) {
    if (findConflict(bars, blocks, { unitId, ...selectionStay(from, c, c) })) break;
    reach = c;
  }
  return selectionStay(from, startCol, reach);
}
