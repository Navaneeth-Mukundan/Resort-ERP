'use client';

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { ChevronDown, ChevronRight, Coins } from 'lucide-react';
import { addDays, formatAed } from '@resort/shared';
import type { BookingStatus, CalendarBar, CalendarBlock, CalendarData } from '@resort/shared';
import { THEME_SOURCE } from '@/components/bookings/badges';
import { initials } from '@/components/kit/avatar';
import { ROW_HEIGHT, applyDrag, barDetail, barKey, barSpan, buildRows, clampSelection, findConflict, freePerDay, sameStay, visibleSlice, weekendColumns } from '@/lib/calendar/model';
import type { ChartRow, DragMode, StayRange } from '@/lib/calendar/model';
import { dayToDate } from '@/lib/dates';
import { sourceMeta } from '@/lib/theme/sources';
import { cn } from '@/lib/utils';
import { BarHoverCard } from './bar-hover-card';

const LABEL_WIDTH = 176;
const HEADER_HEIGHT = 64;
const MIN_CELL = 40;
const EDGE = 8;

/** Bar fills. Yellow is kept for what needs attention now: arrivals of today and the selected bar. Tentative is not a booking status yet. */
export const BAR_TONE: Record<BookingStatus | 'tentative' | 'highlight', string> = {
  highlight: 'bg-accent text-accent-fg',
  confirmed: 'bg-surface-3 text-ink',
  tentative: 'bg-lavender-soft text-lavender',
  checked_in: 'bg-success-soft text-success',
  checked_out: 'bg-surface-2 text-ink opacity-60',
  cancelled: 'bg-danger-soft text-danger',
  no_show: 'bg-warning-soft text-warning',
};

/** A drag in progress: what is being dragged, and the stay it would make. */
export interface DragState {
  kind: 'create' | DragMode;
  unitId: string;
  /** The bar being moved or resized. */
  bar?: CalendarBar;
  /** The stay if dropped now, or null while it is not valid. */
  stay: StayRange | null;
  /** The target is taken. */
  blocked: boolean;
  /** Pixel distance travelled, to tell a click from a drag. */
  moved: boolean;
}

export interface TapeChartProps {
  data: CalendarData;
  collapsed: ReadonlySet<string>;
  onToggleType: (typeId: string) => void;
  /** Called with the empty nights the user dragged over. */
  onCreate: (stay: StayRange) => void;
  /** Called with a bar and where a drag put it. */
  onChange: (bar: CalendarBar, mode: DragMode, stay: StayRange) => void;
  onOpen: (bookingId: string) => void;
  canEdit: boolean;
  canCreate: boolean;
  /** The bar a dialog is open for. */
  selectedKey: string | null;
}

interface RowProps {
  row: Extract<ChartRow, { kind: 'unit' }>;
  bars: CalendarBar[];
  blocks: CalendarBlock[];
  from: string;
  days: number;
  cell: number;
  top: number;
  today: string;
  movingKey: string | null;
  selectedKey: string | null;
  canEdit: boolean;
}

const gridLines = 'repeating-linear-gradient(to right, transparent 0, transparent calc(var(--cell) - 1px), var(--border) calc(var(--cell) - 1px), var(--border) var(--cell))';

const UnitRow = memo(function UnitRow({ row, bars, blocks, from, days, cell, top, today, movingKey, selectedKey, canEdit }: RowProps) {
  const t = useTranslations('reservations');
  const ts = useTranslations('bookings.statuses');
  return (
    <div className="absolute start-0 flex border-b border-default" style={{ top, height: ROW_HEIGHT, width: LABEL_WIDTH + days * cell }} role="row" aria-label={row.name}>
      <div role="rowheader" className={cn('sticky start-0 z-10 flex shrink-0 items-center gap-2 border-e border-default bg-surface ps-8 pe-3 text-small', row.active ? 'text-ink' : 'text-faint line-through')} style={{ width: LABEL_WIDTH }}>
        <span className="truncate">{row.name}</span>
        {row.floor ? <span className="truncate text-caption text-faint">{row.floor}</span> : null}
      </div>
      <div data-track={row.unitId} className="relative" style={{ width: days * cell, backgroundImage: gridLines }}>
        {blocks.map((k) => {
          const clip = barSpan(from, days, k.from, addDays(k.to, 1));
          if (!clip) return null;
          return (
            <div
              key={k.id}
              className="absolute inset-y-1 flex items-center overflow-hidden rounded-full bg-hatched px-3 text-caption text-muted"
              style={{ left: clip.start * cell + 2, width: (clip.end - clip.start) * cell - 4 }}
              title={k.reason}
            >
              <span className="truncate">{k.reason || t('outOfOrder')}</span>
            </div>
          );
        })}
        {bars.map((b) => {
          const clip = barSpan(from, days, b.arrival, b.departure);
          if (!clip) return null;
          const editable = canEdit && (b.status === 'confirmed' || b.status === 'checked_in');
          const key = barKey(b);
          const width = (clip.end - clip.start) * cell - 4;
          const fits = barDetail(width);
          const highlight = key === selectedKey || key === movingKey || (b.status === 'confirmed' && b.arrival === today);
          const label = { guest: b.guestName, number: b.confirmationNo, status: ts(b.status), arrival: b.arrival, departure: b.departure };
          return (
            <div
              key={key}
              data-bar={key}
              role="button"
              tabIndex={0}
              aria-label={b.balance > 0 ? t('barLabelDue', { ...label, balance: formatAed(b.balance) }) : t('barLabel', label)}
              className={cn(
                'absolute inset-y-1 flex select-none items-center overflow-hidden rounded-full text-caption outline-offset-2 transition-opacity duration-fast focus-visible:outline-2 focus-visible:outline-accent',
                fits.fullName ? 'gap-1.5 px-3' : 'justify-center gap-1',
                BAR_TONE[highlight ? 'highlight' : b.status],
                editable ? 'cursor-grab' : 'cursor-pointer',
                clip.clipStart && 'rounded-s-none',
                clip.clipEnd && 'rounded-e-none',
                movingKey === key && 'opacity-30',
              )}
              style={{ left: clip.start * cell + 2, width }}
            >
              {editable && !clip.clipStart && b.status === 'confirmed' ? <span data-edge="start" className="absolute inset-y-0 start-0 cursor-ew-resize" style={{ width: EDGE }} aria-hidden /> : null}
              {fits.dot ? <span className={cn('size-2 shrink-0 rounded-full', sourceMeta[THEME_SOURCE[b.source]].dotClass, highlight && 'ring-1 ring-accent-fg')} aria-hidden /> : null}
              <span className={fits.fullName ? 'truncate text-body-strong' : 'shrink-0 text-caption'}>{fits.fullName ? b.guestName : initials(b.guestName)}</span>
              {b.balance > 0 ? <Coins className={cn('size-3 shrink-0', fits.fullName && 'ms-auto', !highlight && 'text-warning')} aria-hidden /> : null}
              {fits.nights ? <span className={cn('shrink-0 tabular-nums', fits.fullName && b.balance <= 0 && 'ms-auto')}>{t('nightsShort', { count: b.nights })}</span> : null}
              {editable && !clip.clipEnd ? <span data-edge="end" className="absolute inset-y-0 end-0 cursor-ew-resize" style={{ width: EDGE }} aria-hidden /> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
});

/**
 * The tape chart: units as rows grouped by type, days as columns. Only the rows on screen are in the page, so a
 * property with hundreds of units stays smooth. Dragging empty cells creates a booking, dragging a bar moves it,
 * dragging its edges extends or shortens it; every drop is checked and confirmed by the parent.
 */
export function TapeChart({ data, collapsed, onToggleType, onCreate, onChange, onOpen, canEdit, canCreate, selectedKey }: TapeChartProps) {
  const t = useTranslations('reservations');
  const locale = useLocale();
  const scroller = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1100);
  const [viewport, setViewport] = useState({ top: 0, height: 600 });
  const [drag, setDrag] = useState<DragState | null>(null);
  const [hover, setHover] = useState<{ bar: CalendarBar; x: number; y: number } | null>(null);
  const dragRef = useRef<{ kind: DragState['kind']; bar?: CalendarBar; unitId: string; startCol: number; startX: number; startY: number; moved: boolean; pointerId: number } | null>(null);

  const { from, days } = data;
  const cell = Math.max(MIN_CELL, Math.floor((width - LABEL_WIDTH) / days));
  const rows = useMemo(() => buildRows(data.types, collapsed), [data.types, collapsed]);
  const barsByUnit = useMemo(() => {
    const map = new Map<string, CalendarBar[]>();
    for (const b of data.bars) map.set(b.unitId, [...(map.get(b.unitId) ?? []), b]);
    return map;
  }, [data.bars]);
  const blocksByUnit = useMemo(() => {
    const map = new Map<string, CalendarBlock[]>();
    for (const k of data.blocks) map.set(k.unitId, [...(map.get(k.unitId) ?? []), k]);
    return map;
  }, [data.blocks]);
  const free = useMemo(() => new Map(data.types.map((type) => [type.id, freePerDay(type, data.bars, data.blocks, from, days)])), [data, from, days]);
  const dayList = useMemo(() => Array.from({ length: days }, (_, i) => addDays(from, i)), [from, days]);
  const weekend = useMemo(() => weekendColumns(from, days, data.weekendDays), [from, days, data.weekendDays]);
  const todayCol = dayList.indexOf(data.today);
  const slice = visibleSlice(viewport.top, viewport.height, rows.length);
  const emptyBars: CalendarBar[] = useMemo(() => [], []);
  const emptyBlocks: CalendarBlock[] = useMemo(() => [], []);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => {
      setWidth(el.clientWidth);
      setViewport((v) => ({ ...v, height: el.clientHeight }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (el) setViewport({ top: Math.max(0, el.scrollTop - HEADER_HEIGHT), height: el.clientHeight });
  }, []);

  /** Column and row under the pointer, in chart coordinates. */
  const locate = useCallback(
    (clientX: number, clientY: number) => {
      const el = scroller.current!;
      const rect = el.getBoundingClientRect();
      const x = clientX - rect.left + el.scrollLeft - LABEL_WIDTH;
      const y = clientY - rect.top + el.scrollTop - HEADER_HEIGHT;
      return { col: Math.floor(x / cell), row: Math.floor(y / ROW_HEIGHT) };
    },
    [cell],
  );

  const unitRowAt = useCallback((index: number, fallback: string): string => {
    const row = rows[Math.min(rows.length - 1, Math.max(0, index))];
    return row && row.kind === 'unit' ? row.unitId : fallback;
  }, [rows]);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    const { col, row } = locate(e.clientX, e.clientY);
    const barEl = target.closest<HTMLElement>('[data-bar]');
    const trackEl = target.closest<HTMLElement>('[data-track]');
    if (barEl) {
      const bar = data.bars.find((b) => barKey(b) === barEl.dataset.bar);
      if (!bar) return;
      const editable = canEdit && (bar.status === 'confirmed' || bar.status === 'checked_in');
      const edge = (target.closest<HTMLElement>('[data-edge]')?.dataset.edge ?? null) as 'start' | 'end' | null;
      dragRef.current = { kind: editable ? (edge ?? 'move') : 'move', bar, unitId: bar.unitId, startCol: col, startX: e.clientX, startY: e.clientY, moved: false, pointerId: e.pointerId };
      if (editable) scroller.current?.setPointerCapture(e.pointerId);
      setHover(null);
    } else if (trackEl && canCreate && col >= 0 && col < days) {
      const unitId = trackEl.dataset.track!;
      dragRef.current = { kind: 'create', unitId, startCol: col, startX: e.clientX, startY: e.clientY, moved: false, pointerId: e.pointerId };
      const stay = clampSelection(data.bars, data.blocks, unitId, from, col, col);
      setDrag({ kind: 'create', unitId, stay: stay ? { unitId, ...stay } : null, blocked: !stay, moved: false });
      scroller.current?.setPointerCapture(e.pointerId);
    }
    void row;
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) {
      // Hover card on bars.
      const barEl = (e.target as HTMLElement).closest<HTMLElement>('[data-bar]');
      const bar = barEl ? data.bars.find((b) => barKey(b) === barEl.dataset.bar) : undefined;
      setHover((prev) => (bar ? { bar, x: e.clientX, y: e.clientY } : prev ? null : prev));
      return;
    }
    const travelled = Math.abs(e.clientX - d.startX) + Math.abs(e.clientY - d.startY);
    if (!d.moved && travelled < 5) return;
    d.moved = true;
    const { col, row } = locate(e.clientX, e.clientY);
    if (d.kind === 'create') {
      const stay = clampSelection(data.bars, data.blocks, d.unitId, from, d.startCol, Math.min(days - 1, Math.max(0, col)));
      setDrag({ kind: 'create', unitId: d.unitId, stay: stay ? { unitId: d.unitId, ...stay } : null, blocked: !stay, moved: true });
      return;
    }
    const bar = d.bar!;
    let delta = col - d.startCol;
    let target = d.kind === 'move' ? unitRowAt(row, bar.unitId) : bar.unitId;
    // A guest who is in the house keeps the arrival day: only the unit and the departure can change.
    if (bar.status === 'checked_in' && d.kind === 'move') delta = 0;
    if (bar.status === 'checked_in' && d.kind === 'start') delta = 0;
    const stay = applyDrag(bar, d.kind, delta, target);
    if (!stay) {
      setDrag({ kind: d.kind, unitId: bar.unitId, bar, stay: null, blocked: true, moved: true });
      return;
    }
    target = stay.unitId;
    const taken = findConflict(data.bars, data.blocks, stay, { bookingId: bar.bookingId, unitId: bar.unitId });
    setDrag({ kind: d.kind, unitId: target, bar, stay, blocked: Boolean(taken), moved: true });
  };

  const finish = (cancelled: boolean) => {
    const d = dragRef.current;
    dragRef.current = null;
    const state = drag;
    setDrag(null);
    if (!d) return;
    scroller.current?.releasePointerCapture?.(d.pointerId);
    if (cancelled) return;
    if (d.kind === 'create') {
      if (state?.stay && !state.blocked) onCreate(state.stay);
      return;
    }
    const bar = d.bar!;
    if (!d.moved || !state?.stay) {
      if (!d.moved) onOpen(bar.bookingId);
      return;
    }
    if (state.blocked || sameStay(state.stay, bar)) return;
    onChange(bar, d.kind as DragMode, state.stay);
  };

  const rowIndexOfUnit = useMemo(() => new Map(rows.map((r, i) => [r.kind === 'unit' ? r.unitId : '', i])), [rows]);
  const movingKey = drag?.bar && drag.moved ? barKey(drag.bar) : null;
  const ghost = drag && (drag.moved || drag.kind === 'create') ? drag.stay : null;
  const ghostRow = ghost ? rowIndexOfUnit.get(ghost.unitId) : undefined;
  const ghostClip = ghost ? barSpan(from, days, ghost.arrival, ghost.departure) : null;
  const contentHeight = HEADER_HEIGHT + rows.length * ROW_HEIGHT;
  const dayFormat = useMemo(() => new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }), [locale]);
  const monthFormat = useMemo(() => new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' }), [locale]);

  return (
    <div className="relative overflow-hidden rounded-card border border-default bg-surface">
      <div
        ref={scroller}
        role="grid"
        aria-label={t('chartLabel')}
        aria-rowcount={rows.length}
        className="relative overflow-auto overscroll-contain"
        style={{ height: 'calc(100dvh - 21rem)', minHeight: '24rem', touchAction: drag ? 'none' : 'auto', ['--cell' as string]: `${cell}px` }}
        onScroll={onScroll}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => finish(false)}
        onPointerCancel={() => finish(true)}
        onPointerLeave={() => setHover(null)}
        onKeyDown={(e) => {
          const barEl = (e.target as HTMLElement).closest<HTMLElement>('[data-bar]');
          if (barEl && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            const bar = data.bars.find((b) => barKey(b) === barEl.dataset.bar);
            if (bar) onOpen(bar.bookingId);
          }
        }}
      >
        <div className="relative" style={{ width: LABEL_WIDTH + days * cell, height: contentHeight }}>
          {/* Header: day names and numbers, sticky to the top. */}
          <div className="sticky top-0 z-20 flex border-b border-strong bg-surface" style={{ height: HEADER_HEIGHT, width: LABEL_WIDTH + days * cell }} role="row">
            <div className="sticky start-0 z-30 flex shrink-0 items-end border-e border-default bg-surface px-3 pb-2 text-caption text-faint" style={{ width: LABEL_WIDTH }} role="columnheader">
              {t('unitsHeader')}
            </div>
            {dayList.map((d, i) => {
              const date = dayToDate(d);
              const isToday = i === todayCol;
              const first = date.getUTCDate() === 1 || i === 0;
              return (
                <div key={d} role="columnheader" aria-current={isToday ? 'date' : undefined} className="relative flex shrink-0 flex-col items-center justify-end gap-0.5 pb-1.5" style={{ width: cell }}>
                  {first ? <span className="absolute start-1 top-1 text-caption text-faint">{monthFormat.format(date)}</span> : null}
                  <span className="text-caption text-muted">{dayFormat.format(date)}</span>
                  <span className={cn('grid size-6 place-items-center rounded-full text-small tabular-nums', isToday ? 'bg-accent text-accent-fg text-body-strong' : 'text-ink')}>{date.getUTCDate()}</span>
                </div>
              );
            })}
          </div>

          {/* Column shading: weekends and today, behind the rows. */}
          <div className="pointer-events-none absolute inset-y-0 start-0" style={{ top: HEADER_HEIGHT, left: LABEL_WIDTH, width: days * cell }} aria-hidden>
            {weekend.map((i) => (
              <div key={i} className="absolute inset-y-0 bg-surface-2" style={{ left: i * cell, width: cell, opacity: 0.55 }} />
            ))}
            {todayCol >= 0 ? <div className="absolute inset-y-0 bg-accent-soft" style={{ left: todayCol * cell, width: cell, opacity: 0.6 }} /> : null}
          </div>

          {/* The visible rows only. */}
          {rows.slice(slice.start, slice.end).map((row, k) => {
            const index = slice.start + k;
            const top = HEADER_HEIGHT + index * ROW_HEIGHT;
            if (row.kind === 'type') {
              const counts = free.get(row.typeId) ?? [];
              return (
                <div key={`t-${row.typeId}`} role="row" className="absolute start-0 flex border-b border-default bg-surface-2" style={{ top, height: ROW_HEIGHT, width: LABEL_WIDTH + days * cell }}>
                  <button
                    type="button"
                    aria-expanded={row.expanded}
                    onClick={() => onToggleType(row.typeId)}
                    className="sticky start-0 z-10 flex shrink-0 items-center gap-1.5 border-e border-default bg-surface-2 px-2 text-start text-body-strong text-ink"
                    style={{ width: LABEL_WIDTH }}
                  >
                    {row.expanded ? <ChevronDown className="size-4 shrink-0 text-muted rtl:rotate-90" aria-hidden /> : <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden />}
                    <span className="truncate">{row.name}</span>
                    <span className="ms-auto text-caption text-faint">{row.unitCount}</span>
                  </button>
                  <div className="flex" style={{ width: days * cell }}>
                    {counts.map((n, i) => (
                      <div key={dayList[i]} className="flex shrink-0 items-center justify-center border-e border-default text-caption tabular-nums" style={{ width: cell }} title={t('freeTitle', { count: n })}>
                        <span className={cn(n === 0 ? 'text-danger' : n <= 1 ? 'text-warning' : 'text-muted')}>{n}</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            }
            return (
              <UnitRow
                key={`u-${row.unitId}`}
                row={row}
                bars={barsByUnit.get(row.unitId) ?? emptyBars}
                blocks={blocksByUnit.get(row.unitId) ?? emptyBlocks}
                from={from}
                days={days}
                cell={cell}
                top={top}
                today={data.today}
                movingKey={movingKey}
                selectedKey={selectedKey}
                canEdit={canEdit}
              />
            );
          })}

          {/* What a drag would make. */}
          {ghost && ghostRow !== undefined && ghostClip ? (
            <div
              className={cn('pointer-events-none absolute z-10 rounded-full border-2 border-dashed', drag?.blocked ? 'border-danger bg-danger-soft' : 'border-accent bg-accent-soft')}
              style={{ top: HEADER_HEIGHT + ghostRow * ROW_HEIGHT + 4, height: ROW_HEIGHT - 8, left: LABEL_WIDTH + ghostClip.start * cell + 2, width: (ghostClip.end - ghostClip.start) * cell - 4, opacity: 0.85 }}
              aria-hidden
            />
          ) : null}
        </div>
      </div>
      {hover && !drag ? <BarHoverCard bar={hover.bar} x={hover.x} y={hover.y} /> : null}
    </div>
  );
}
