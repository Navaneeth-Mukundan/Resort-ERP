'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ChevronLeft, ChevronRight, ChevronsDownUp, ChevronsUpDown, Wallet } from 'lucide-react';
import { addDays } from '@resort/shared';
import type { CalendarBar } from '@resort/shared';
import { DatePicker } from '@/components/kit/date-picker';
import { ErrorState } from '@/components/kit/error-state';
import { PageHeader } from '@/components/kit/page-header';
import { SegmentedControl } from '@/components/kit/segmented-control';
import { toast } from '@/components/kit/toast';
import { StayDialogs } from '@/components/front-desk/stay-dialogs';
import type { StayTarget } from '@/components/front-desk/stay-dialogs';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useCalendar } from '@/lib/api/hooks/bookings';
import { useToday } from '@/lib/api/hooks/night-audit';
import { useSession } from '@/lib/auth/session';
import { barKey, findConflict } from '@/lib/calendar/model';
import type { DragMode, StayRange } from '@/lib/calendar/model';
import { propertyPath } from '@/lib/shell/paths';
import { cn } from '@/lib/utils';
import { MoveDialog } from './move-dialog';
import type { MoveRequest } from './move-dialog';
import { BAR_TONE, TapeChart } from './tape-chart';

const RANGES = ['7', '14', '30'] as const;
type Range = (typeof RANGES)[number];

/** Reservations calendar: the tape chart with its toolbar (range, jump to date, today, collapse) and the drop confirmation. */
export function CalendarPage() {
  const t = useTranslations('reservations');
  const ts = useTranslations('kit.status');
  const router = useRouter();
  const { can } = useSession();
  const property = useCurrentProperty();
  const propertyId = property?.id ?? '';
  const slug = property?.slug ?? '';
  const today = useToday();
  const [range, setRange] = useState<Range>('14');
  const [from, setFrom] = useState(today);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [move, setMove] = useState<MoveRequest | null>(null);
  const [roomMove, setRoomMove] = useState<{ target: StayTarget; key: string } | null>(null);
  const days = Number(range);
  const calendar = useCalendar(propertyId, from, days);
  const data = calendar.data;

  const typeOfUnit = useMemo(() => new Map((data?.types ?? []).flatMap((type) => type.units.map((u) => [u.id, type.id] as const))), [data]);
  const unitNames = useMemo(() => Object.fromEntries((data?.types ?? []).flatMap((type) => type.units.map((u) => [u.id, u.name] as const))), [data]);
  const step = Math.max(1, days - (days > 7 ? 1 : 0));

  const onCreate = (stay: StayRange) => {
    const q = new URLSearchParams({ arrival: stay.arrival, departure: stay.departure, unitId: stay.unitId });
    router.push(`${propertyPath(slug, 'bookings/new')}?${q.toString()}`);
  };
  const onChange = (bar: CalendarBar, mode: DragMode, stay: StayRange) => {
    if (!data) return;
    // The server decides, but a drop on a taken unit is refused here without a round trip.
    if (findConflict(data.bars, data.blocks, stay, { bookingId: bar.bookingId, unitId: bar.unitId })) {
      toast({ title: t('notFree'), tone: 'danger' });
      return;
    }
    if (bar.status === 'checked_in' && mode === 'move') {
      setRoomMove({ target: { kind: 'move', bookingId: bar.bookingId, lineId: bar.lineId, unitId: stay.unitId }, key: barKey(bar) });
      return;
    }
    setMove({ bar, mode, stay, fromTypeId: typeOfUnit.get(bar.unitId) ?? '', toTypeId: typeOfUnit.get(stay.unitId) ?? '', unitNames });
  };

  const allCollapsed = data ? data.types.every((x) => collapsed.has(x.id)) : false;
  const legend: { status: keyof typeof BAR_TONE; label: string }[] = [
    { status: 'highlight', label: t('arrivingToday') },
    { status: 'confirmed', label: ts('confirmed') },
    { status: 'checked_in', label: ts('checked-in') },
    { status: 'checked_out', label: ts('checked-out') },
  ];

  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SegmentedControl
          aria-label={t('rangeLabel')}
          value={range}
          onValueChange={setRange}
          options={RANGES.map((r) => ({ value: r, label: t('rangeOption', { days: Number(r) }) }))}
        />
        <div className="flex items-center gap-1">
          <Button variant="secondary" size="icon" aria-label={t('previous')} onClick={() => setFrom(addDays(from, -step))}>
            <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
          </Button>
          <Button variant="secondary" onClick={() => setFrom(today)}>{t('today')}</Button>
          <Button variant="secondary" size="icon" aria-label={t('next')} onClick={() => setFrom(addDays(from, step))}>
            <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
          </Button>
        </div>
        <DatePicker value={from} onChange={(v) => v && setFrom(v)} aria-label={t('jump')} className="w-48" />
        {data ? (
          <Button variant="ghost" onClick={() => setCollapsed(allCollapsed ? new Set() : new Set(data.types.map((x) => x.id)))}>
            {allCollapsed ? <ChevronsUpDown className="size-4" aria-hidden /> : <ChevronsDownUp className="size-4" aria-hidden />}
            {allCollapsed ? t('expandAll') : t('collapseAll')}
          </Button>
        ) : null}
        <ul className="ms-auto flex flex-wrap items-center gap-4 text-caption text-muted" aria-label={t('legend')}>
          {legend.map((l) => (
            <li key={l.status} className="flex items-center gap-2">
              <span className={cn('h-3 w-5 rounded-full outline outline-strong', BAR_TONE[l.status])} aria-hidden />
              {l.label}
            </li>
          ))}
          <li className="flex items-center gap-2"><span className="h-3 w-5 rounded-full bg-hatched outline outline-strong" aria-hidden />{t('outOfOrder')}</li>
          <li className="flex items-center gap-2"><Wallet className="size-3 text-danger" aria-hidden />{t('balanceDue')}</li>
        </ul>
      </div>

      {calendar.isPending ? (
        <Skeleton className="h-96 w-full" />
      ) : calendar.isError || !data ? (
        <ErrorState description={t('loadError')} action={<Button variant="secondary" onClick={() => calendar.refetch()}>{t('retry')}</Button>} />
      ) : data.types.length === 0 ? (
        <p className="rounded-card border border-default bg-surface p-8 text-center text-muted">{t('noUnits')}</p>
      ) : (
        <>
          <TapeChart
            data={data}
            collapsed={collapsed}
            onToggleType={(id) =>
              setCollapsed((prev) => {
                const next = new Set(prev);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
              })
            }
            onCreate={onCreate}
            onChange={onChange}
            onOpen={(id) => router.push(propertyPath(slug, `bookings/${id}`))}
            canEdit={can('bookings.update')}
            canCreate={can('bookings.create')}
            selectedKey={move ? barKey(move.bar) : (roomMove?.key ?? null)}
          />
          <p className="mt-3 text-caption text-faint">{t('howTo')}</p>
        </>
      )}

      {move ? <MoveDialog propertyId={propertyId} request={move} onClose={() => setMove(null)} /> : null}
      <StayDialogs target={roomMove?.target ?? null} propertyId={propertyId} slug={slug} onClose={() => setRoomMove(null)} />
    </>
  );
}
