'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { aedToFils, addDays, formatAed } from '@resort/shared';
import type { RateCalendarRow } from '@resort/shared';
import { DatePicker } from '@/components/kit/date-picker';
import { EmptyState } from '@/components/kit/empty-state';
import { ErrorState } from '@/components/kit/error-state';
import { PageHeader } from '@/components/kit/page-header';
import { SegmentedControl } from '@/components/kit/segmented-control';
import { toast } from '@/components/kit/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { usePropertyMutation } from '@/lib/api/hooks/properties';
import { unitsApi, useRateCalendar } from '@/lib/api/hooks/units';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';
import { dayToDate, todayString } from '@/lib/dates';
import { propertyPath } from '@/lib/shell/paths';
import { cn } from '@/lib/utils';
import { RateNav } from './rate-nav';

type Span = '7' | '14' | '30';
type Source = RateCalendarRow['days'][number]['source'];
interface Cell {
  row: number;
  day: number;
}
interface Selection {
  anchor: Cell;
  end: Cell;
}

const SOURCE_STYLE: Record<Source, string> = {
  manual: 'bg-accent-soft text-accent-text',
  season: 'bg-lavender-soft text-lavender',
  weekend: 'bg-surface-3 text-ink',
  base: 'bg-surface-2 text-ink',
  type: 'bg-hatched text-muted',
};

const bounds = (s: Selection) => ({
  r1: Math.min(s.anchor.row, s.end.row),
  r2: Math.max(s.anchor.row, s.end.row),
  d1: Math.min(s.anchor.day, s.end.day),
  d2: Math.max(s.anchor.day, s.end.day),
});

export function RateCalendarPage() {
  const t = useTranslations('rates.calendar');
  const format = useFormatter();
  const message = useApiErrorMessage();
  const { can } = useSession();
  const property = useCurrentProperty();
  const propertyId = property?.id ?? '';
  const slug = property?.slug ?? '';
  const canManage = can('rates.manage');
  const [from, setFrom] = useState(() => todayString());
  const [span, setSpan] = useState<Span>('14');
  const days = Number(span);
  const calendar = useRateCalendar(propertyId, from, days);
  const rows = calendar.data?.rows ?? [];
  const today = todayString();

  const [sel, setSel] = useState<Selection | null>(null);
  const [picking, setPicking] = useState(false);
  const dragging = useRef(false);
  const moved = useRef(false);
  const [price, setPrice] = useState('');
  const [priceBad, setPriceBad] = useState(false);

  const apply = usePropertyMutation(async (input: { rate: number | null }) => {
    if (!sel) return;
    const b = bounds(sel);
    const dates = calendar.data ? rows[0]?.days.map((d) => d.date) ?? [] : [];
    const start = dates[b.d1];
    const end = dates[b.d2];
    if (!start || !end) return;
    await Promise.all(rows.slice(b.r1, b.r2 + 1).map((r) => unitsApi.setRates(propertyId, { unitTypeId: r.unitTypeId, from: start, to: end, rate: input.rate })));
  });

  // The dragging flag must be cleared wherever the pointer is released.
  const finish = useCallback(() => {
    if (!dragging.current) return;
    dragging.current = false;
    setPicking(!moved.current);
  }, []);
  useEffect(() => {
    window.addEventListener('pointerup', finish);
    return () => window.removeEventListener('pointerup', finish);
  }, [finish]);

  function begin(cell: Cell, shift: boolean) {
    if (!canManage) return;
    moved.current = false;
    if (sel && (shift || picking)) {
      setSel({ anchor: sel.anchor, end: cell });
      setPicking(false);
      return;
    }
    setSel({ anchor: cell, end: cell });
    dragging.current = true;
  }
  function extend(cell: Cell) {
    if (!dragging.current) return;
    if (sel && (sel.end.row !== cell.row || sel.end.day !== cell.day)) {
      moved.current = true;
      setSel({ anchor: sel.anchor, end: cell });
    }
  }
  const clear = () => {
    setSel(null);
    setPicking(false);
    setPrice('');
    setPriceBad(false);
  };
  const shift = (by: number) => {
    setFrom((f) => addDays(f, by));
    clear();
  };

  function submit(rate: number | null) {
    apply.mutate(
      { rate },
      {
        onSuccess: () => {
          toast({ title: rate === null ? t('cleared') : t('applied'), tone: 'success' });
          clear();
        },
        onError: (e) => toast({ title: message(e), tone: 'danger' }),
      },
    );
  }
  function setPriceNow() {
    try {
      if (price.trim() === '') throw new Error('empty');
      setPriceBad(false);
      submit(aedToFils(price));
    } catch {
      setPriceBad(true);
    }
  }

  const range = sel ? bounds(sel) : null;
  const dates = rows[0]?.days.map((d) => d.date) ?? [];
  const dateText = (d: string | undefined) => (d ? format.dateTime(dayToDate(d), { dateStyle: 'medium', timeZone: 'UTC' }) : '');
  const inSel = (r: number, d: number) => range !== null && r >= range.r1 && r <= range.r2 && d >= range.d1 && d <= range.d2;

  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <RateNav slug={slug} />

      <div className="mb-5 flex flex-wrap items-center gap-3">
        <SegmentedControl<Span>
          aria-label={t('range')}
          value={span}
          onValueChange={(v) => {
            setSpan(v);
            clear();
          }}
          options={[
            { value: '7', label: t('days7') },
            { value: '14', label: t('days14') },
            { value: '30', label: t('days30') },
          ]}
        />
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" aria-label={t('previous')} onClick={() => shift(-days)}>
            <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
          </Button>
          <Button variant="outline" onClick={() => { setFrom(todayString()); clear(); }}>{t('today')}</Button>
          <Button variant="outline" size="icon" aria-label={t('next')} onClick={() => shift(days)}>
            <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
          </Button>
        </div>
        <DatePicker aria-label={t('startDate')} className="w-48" value={from} onChange={(v) => { if (v) { setFrom(v); clear(); } }} />
        <p className="ms-auto text-small text-muted">{t('currency')}</p>
      </div>

      {calendar.isError ? (
        <ErrorState description={t('loadError')} action={<Button variant="secondary" onClick={() => void calendar.refetch()}>{t('retry')}</Button>} />
      ) : calendar.isPending ? (
        <Skeleton className="h-72 rounded-card" />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title={t('noTypes')}
          action={<Button asChild variant="outline"><Link href={propertyPath(slug, 'units/types')}>{t('goToTypes')}</Link></Button>}
        />
      ) : (
        <div className="space-y-4">
          <div className="overflow-x-auto rounded-card bg-surface shadow-card">
            <table className="w-full border-separate border-spacing-0 text-small select-none">
              <thead>
                <tr>
                  <th scope="col" className="sticky start-0 z-sticky bg-surface p-3 text-start text-caption font-normal text-muted">{t('unitType')}</th>
                  {dates.map((d) => {
                    const dt = dayToDate(d);
                    const first = d === dates[0] || d.endsWith('-01');
                    return (
                      <th key={d} scope="col" className={cn('min-w-16 p-2 text-center font-normal', d === today ? 'text-accent-text' : 'text-muted')}>
                        <span className="block text-caption">{format.dateTime(dt, { weekday: 'short', timeZone: 'UTC' })}</span>
                        <span className={cn('block text-body-strong', d === today ? 'text-accent-text' : 'text-ink')}>{format.dateTime(dt, { day: 'numeric', timeZone: 'UTC' })}</span>
                        <span className="block h-4 text-caption">{first ? format.dateTime(dt, { month: 'short', timeZone: 'UTC' }) : ''}</span>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, ri) => (
                  <tr key={r.unitTypeId}>
                    <th scope="row" className="sticky start-0 z-sticky bg-surface p-3 text-start text-body-strong text-ink">
                      {r.unitTypeName}
                      {!r.hasPlan ? <span className="block text-caption font-normal text-faint">{t('noPlan')}</span> : null}
                    </th>
                    {r.days.map((day, di) => {
                      const selected = inSel(ri, di);
                      const text = `${r.unitTypeName}, ${dateText(day.date)}: ${formatAed(day.rate)}`;
                      return (
                        <td key={day.date} className="p-0.5">
                          <button
                            type="button"
                            disabled={!canManage}
                            aria-pressed={canManage ? selected : undefined}
                            aria-label={text}
                            title={text}
                            onPointerDown={(e) => {
                              if (e.button === 0) begin({ row: ri, day: di }, e.shiftKey);
                            }}
                            onPointerEnter={() => extend({ row: ri, day: di })}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                begin({ row: ri, day: di }, e.shiftKey);
                                finish();
                              }
                            }}
                            className={cn(
                              'block h-12 w-full touch-none rounded-md px-1 text-center tabular-nums transition-colors duration-fast ease-standard disabled:cursor-default',
                              SOURCE_STYLE[day.source],
                              selected && 'ring-2 ring-ink ring-inset',
                            )}
                          >
                            {format.number(Math.round(day.rate / 100))}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul aria-label={t('legend.title')} className="flex flex-wrap gap-x-5 gap-y-2 text-caption text-muted">
            {(['manual', 'season', 'weekend', 'base', 'type'] as const).map((s) => (
              <li key={s} className="flex items-center gap-2">
                <span aria-hidden className={cn('size-4 rounded-md', SOURCE_STYLE[s])} />
                {t(`legend.${s}`)}
              </li>
            ))}
          </ul>

          {canManage && !range ? <p className="text-small text-muted">{t('hint')}</p> : null}

          {canManage && range ? (
            <form
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                setPriceNow();
              }}
              className="flex flex-wrap items-end gap-3 rounded-card bg-surface p-4 shadow-card"
            >
              <p role="status" className="w-full text-body-strong text-ink">
                {t('selection', { rows: range.r2 - range.r1 + 1, days: range.d2 - range.d1 + 1, from: dateText(dates[range.d1]), to: dateText(dates[range.d2]) })}
              </p>
              <div className="space-y-2">
                <label htmlFor="rate-price" className="block text-small text-ink">{t('setPrice')}</label>
                <Input id="rate-price" inputMode="decimal" dir="ltr" className="w-40" aria-invalid={priceBad || undefined} value={price} onChange={(e) => setPrice(e.target.value)} />
                {priceBad ? <p role="alert" className="text-caption text-danger">{t('invalid')}</p> : null}
              </div>
              <Button type="submit" loading={apply.isPending}>{apply.isPending ? t('applying') : t('apply')}</Button>
              <Button type="button" variant="outline" onClick={() => submit(null)} disabled={apply.isPending}>{t('clear')}</Button>
              <Button type="button" variant="ghost" onClick={clear}>{t('cancel')}</Button>
            </form>
          ) : null}
        </div>
      )}
    </>
  );
}
