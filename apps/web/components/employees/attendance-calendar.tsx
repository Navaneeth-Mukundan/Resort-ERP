'use client';

import { useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { ATTENDANCE_STATUSES, monthOf } from '@resort/shared';
import { MonthStepper } from '@/components/expenses/parts';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useAttendanceMonth } from '@/lib/api/hooks/employees';
import { dayToDate, todayString } from '@/lib/dates';
import { cn } from '@/lib/utils';
import { ATTENDANCE_TONES, LoadError } from './parts';

/** Every day of a month with its mark and overtime. Approved leave to come is shown as well. */
export function AttendanceCalendar({ employeeId }: { employeeId: string }) {
  const t = useTranslations('employees.attendance');
  const tl = useTranslations('employees.leave.types');
  const format = useFormatter();
  const today = todayString();
  const [month, setMonth] = useState(monthOf(today));
  const data = useAttendanceMonth(employeeId, month);
  if (data.isError) return <LoadError onRetry={() => void data.refetch()} />;
  if (!data.data) return <Skeleton className="h-96 w-full rounded-card" />;
  const { days, totals } = data.data;
  const lead = (dayToDate(days[0]!.date).getUTCDay() + 6) % 7; // Monday first
  return (
    <Card className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <MonthStepper month={month} onChange={setMonth} />
        <ul className="flex flex-wrap gap-2" aria-label={t('totals')}>
          {ATTENDANCE_STATUSES.filter((s) => totals[s] > 0).map((s) => <li key={s}><Badge tone={ATTENDANCE_TONES[s]}>{t(`count.${s}`, { count: totals[s] })}</Badge></li>)}
          <li><Badge>{t('overtimeTotal', { hours: totals.overtimeHours })}</Badge></li>
        </ul>
      </div>
      <div className={cn('transition-opacity duration-fast', data.isPlaceholderData && 'opacity-50')}>
        <div className="mb-2 hidden grid-cols-7 gap-2 md:grid" aria-hidden>
          {['2024-01-01', '2024-01-02', '2024-01-03', '2024-01-04', '2024-01-05', '2024-01-06', '2024-01-07'].map((d) => <span key={d} className="px-2 text-caption text-faint">{format.dateTime(dayToDate(d), { weekday: 'short', timeZone: 'UTC' })}</span>)}
        </div>
        <ol className="grid gap-2 md:grid-cols-7">
          {Array.from({ length: lead }, (_, i) => <li key={i} aria-hidden className="hidden md:block" />)}
          {days.map((d) => (
            <li key={d.date} className={cn('flex items-center gap-3 rounded-panel bg-surface-2 p-3 md:min-h-24 md:flex-col md:items-start md:gap-2', d.outside && 'opacity-40', d.date === today && 'ring-2 ring-accent')}>
              <span className="w-16 text-small tabular-nums text-ink md:w-auto">
                <span className="md:hidden">{format.dateTime(dayToDate(d.date), { weekday: 'short', day: 'numeric', timeZone: 'UTC' })}</span>
                <span className="hidden md:inline">{Number(d.date.slice(8))}</span>
              </span>
              {d.status ? <Badge tone={ATTENDANCE_TONES[d.status]} className="max-w-full px-2"><span className="truncate">{d.leaveType ? tl(d.leaveType) : t(`status.${d.status}`)}</span></Badge> : d.outside || d.date > today ? null : <span className="text-caption text-faint">{t('notMarked')}</span>}
              {d.overtimeHours > 0 ? <span className="ms-auto text-caption tabular-nums text-muted md:ms-0">{t('overtimeHours', { hours: d.overtimeHours })}</span> : null}
            </li>
          ))}
        </ol>
      </div>
    </Card>
  );
}
