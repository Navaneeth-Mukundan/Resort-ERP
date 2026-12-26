'use client';

import { useState } from 'react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { ChevronLeft, ChevronRight, Lock, UsersRound } from 'lucide-react';
import { ATTENDANCE_STATUSES, addDays, canHaveOvertime } from '@resort/shared';
import type { AttendanceRow, AttendanceSheet, AttendanceStatus, SaveAttendanceInput } from '@resort/shared';
import { ConfirmDialog } from '@/components/kit/confirm-dialog';
import { DatePicker } from '@/components/kit/date-picker';
import { EmptyState } from '@/components/kit/empty-state';
import { toast } from '@/components/kit/toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { employeesApi, useAttendanceSheet, useEmployeeMutation } from '@/lib/api/hooks/employees';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';
import { dayToDate, formatDay } from '@/lib/dates';
import { cn } from '@/lib/utils';
import { ATTENDANCE_TONES, EmployeeLink, LoadError, isConflict } from './parts';

interface Mark {
  status: AttendanceStatus | null;
  /** As typed. */
  overtime: string;
}
type Marks = Record<string, Mark>;

const TONES: Record<(typeof ATTENDANCE_TONES)[AttendanceStatus], string> = {
  success: 'aria-pressed:bg-success-soft aria-pressed:text-success', danger: 'aria-pressed:bg-danger-soft aria-pressed:text-danger', warning: 'aria-pressed:bg-warning-soft aria-pressed:text-warning',
  lavender: 'aria-pressed:bg-lavender-soft aria-pressed:text-lavender', neutral: 'aria-pressed:bg-surface-3 aria-pressed:text-ink', accent: '', info: '',
};
const markOf = (r: AttendanceRow): Mark => ({ status: r.status, overtime: r.overtimeHours ? String(r.overtimeHours) : '' });
/** Hours in quarters, up to 16; null when it is not a number of hours. */
function hoursOf(m: Mark): number | null {
  if (!canHaveOvertime(m.status) || m.overtime.trim() === '') return 0;
  const n = Number(m.overtime);
  return Number.isFinite(n) && n >= 0 && n <= 16 && Number.isInteger(n * 4) ? n : null;
}

/** The attendance of one day: marks are typed in and saved together. */
export function AttendanceTab({ propertyId }: { propertyId: string }) {
  const t = useTranslations('employees.attendance');
  const locale = useLocale();
  const format = useFormatter();
  const [date, setDate] = useState('');
  const [dirty, setDirty] = useState(false);
  const [leavingTo, setLeavingTo] = useState('');
  const sheet = useAttendanceSheet(propertyId, date);
  if (sheet.isError) return <LoadError onRetry={() => void sheet.refetch()} />;
  const day = date || sheet.data?.date || '';
  const latest = sheet.data?.latest ?? '';
  const open = (to: string) => {
    if (to === day) return;
    if (dirty) setLeavingTo(to);
    else setDate(to);
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="icon" aria-label={t('previousDay')} disabled={!day} onClick={() => open(addDays(day, -1))}><ChevronLeft className="size-4 rtl:rotate-180" aria-hidden /></Button>
        <DatePicker className="w-44" value={day} {...(latest ? { max: latest } : {})} onChange={open} aria-label={t('date')} />
        <Button variant="secondary" size="icon" aria-label={t('nextDay')} disabled={!day || (Boolean(latest) && day >= latest)} onClick={() => open(addDays(day, 1))}><ChevronRight className="size-4 rtl:rotate-180" aria-hidden /></Button>
        {day ? <p className="ms-2 text-body-strong text-ink">{format.dateTime(dayToDate(day), { weekday: 'long', timeZone: 'UTC' })}</p> : null}
      </div>
      {sheet.data ? <Sheet key={sheet.data.date} propertyId={propertyId} sheet={sheet.data} onDirty={setDirty} /> : <Skeleton className="h-96 w-full rounded-card" />}
      <ConfirmDialog
        open={leavingTo !== ''}
        onOpenChange={(o) => !o && setLeavingTo('')}
        title={t('leaveTitle')}
        description={t('leaveText', { day: day ? formatDay(day, locale) : '' })}
        confirmLabel={t('leaveConfirm')}
        cancelLabel={t('leaveStay')}
        danger
        onConfirm={() => {
          setDirty(false);
          setDate(leavingTo);
          setLeavingTo('');
        }}
      />
    </div>
  );
}

function Sheet({ propertyId, sheet, onDirty }: { propertyId: string; sheet: AttendanceSheet; onDirty: (dirty: boolean) => void }) {
  const t = useTranslations('employees.attendance');
  const tl = useTranslations('employees.leave.types');
  const locale = useLocale();
  const message = useApiErrorMessage();
  const canManage = useSession().can('employees.manage');
  const [changes, setChanges] = useState<Marks>({});
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const save = useEmployeeMutation((input: SaveAttendanceInput) => employeesApi.saveAttendance(propertyId, input));

  const free = sheet.rows.filter((r) => !r.leave);
  const now = (r: AttendanceRow): Mark => (r.leave ? markOf(r) : (changes[r.employee.id] ?? markOf(r)));
  const changed = free.filter((r) => {
    const m = now(r);
    return m.status !== r.status || hoursOf(m) !== r.overtimeHours;
  });
  const wrong = changed.some((r) => hoursOf(now(r)) === null);
  const unmarked = free.filter((r) => now(r).status === null);
  const totals = ATTENDANCE_STATUSES.map((s) => [s, sheet.rows.filter((r) => now(r).status === s).length] as const);

  const apply = (next: Marks) => {
    const all = { ...changes, ...next };
    setChanges(all);
    onDirty(free.some((r) => { const m = all[r.employee.id] ?? markOf(r); return m.status !== r.status || hoursOf(m) !== r.overtimeHours; }));
  };
  const mark = (rows: AttendanceRow[], status: AttendanceStatus | null) => apply(Object.fromEntries(rows.map((r) => [r.employee.id, { status, overtime: canHaveOvertime(status) ? now(r).overtime : '' }])));

  if (sheet.rows.length === 0) return <Card><EmptyState icon={UsersRound} title={t('empty')} /></Card>;
  return (
    <div className="space-y-4">
      <ul className="flex flex-wrap gap-2" aria-label={t('totals')}>
        {totals.map(([s, n]) => <li key={s}><Badge tone={ATTENDANCE_TONES[s]}>{t(`count.${s}`, { count: n })}</Badge></li>)}
        {unmarked.length > 0 ? <li><Badge>{t('count.unmarked', { count: unmarked.length })}</Badge></li> : null}
      </ul>
      <Card className="py-2">
        {canManage ? (
          <div className="flex flex-wrap items-center gap-3 border-b border-default py-4">
            <label className="flex items-center gap-3 text-small text-ink">
              <Checkbox checked={picked.size === 0 ? false : picked.size === free.length ? true : 'indeterminate'} disabled={free.length === 0} onCheckedChange={(v) => setPicked(v ? new Set(free.map((r) => r.employee.id)) : new Set())} />
              {picked.size > 0 ? t('selected', { count: picked.size }) : t('selectAll')}
            </label>
            {picked.size > 0 ? (
              <div role="group" aria-label={t('markSelected')} className="flex flex-wrap gap-2">
                {ATTENDANCE_STATUSES.map((s) => <Button key={s} size="sm" variant="secondary" onClick={() => { mark(free.filter((r) => picked.has(r.employee.id)), s); setPicked(new Set()); }}>{t(`status.${s}`)}</Button>)}
              </div>
            ) : unmarked.length > 0 ? <Button size="sm" variant="secondary" onClick={() => mark(unmarked, 'present')}>{t('restPresent', { count: unmarked.length })}</Button> : null}
          </div>
        ) : null}
        <ul className="divide-y divide-default">
          {sheet.rows.map((r) => {
            const m = now(r);
            const id = r.employee.id;
            return (
              <li key={id} className="flex flex-wrap items-center gap-x-6 gap-y-3 py-3">
                <div className="flex min-w-56 flex-1 items-center gap-4">
                  {canManage ? <Checkbox aria-label={t('select', { name: r.employee.name })} disabled={Boolean(r.leave)} checked={picked.has(id)} onCheckedChange={(v) => { const next = new Set(picked); if (v) next.add(id); else next.delete(id); setPicked(next); }} /> : null}
                  <EmployeeLink employee={r.employee} tab="attendance" />
                </div>
                {r.leave ? (
                  <p className="flex items-center gap-2 text-small text-lavender"><Lock className="size-4 shrink-0" aria-hidden />{t('onLeave', { type: tl(r.leave.type), until: formatDay(r.leave.to, locale) })}</p>
                ) : canManage ? (
                  <>
                    <div role="group" aria-label={t('statusOf', { name: r.employee.name })} className="flex flex-wrap gap-1 rounded-panel bg-surface-2 p-1">
                      {ATTENDANCE_STATUSES.map((s) => (
                        <button key={s} type="button" aria-pressed={m.status === s} onClick={() => mark([r], m.status === s ? null : s)} className={cn('whitespace-nowrap rounded-full px-3 py-1.5 text-small text-muted transition-colors duration-fast hover:text-ink', TONES[ATTENDANCE_TONES[s]])}>{t(`status.${s}`)}</button>
                      ))}
                    </div>
                    <label className="flex items-center gap-2 text-caption text-muted">
                      {t('overtime')}
                      <Input dir="ltr" inputMode="decimal" className="h-9 w-16 text-end" disabled={!canHaveOvertime(m.status)} aria-label={t('overtimeOf', { name: r.employee.name })} aria-invalid={hoursOf(m) === null || undefined} value={m.overtime} onChange={(e) => apply({ [id]: { ...m, overtime: e.target.value } })} />
                    </label>
                  </>
                ) : (
                  <span className="flex items-center gap-3 text-small text-muted">
                    {r.overtimeHours > 0 ? t('overtimeHours', { hours: r.overtimeHours }) : null}
                    {r.status ? <Badge tone={ATTENDANCE_TONES[r.status]}>{t(`status.${r.status}`)}</Badge> : t('notMarked')}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </Card>
      {canManage && changed.length > 0 ? (
        <div className="sticky bottom-4 z-sticky flex flex-wrap items-center justify-between gap-3 rounded-card bg-surface p-4 shadow-overlay">
          <p className={cn('text-small', wrong ? 'text-danger' : 'text-ink')} aria-live="polite">{wrong ? t('badHours') : t('unsaved', { count: changed.length })}</p>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => { setChanges({}); onDirty(false); }}>{t('discard')}</Button>
            <Button
              disabled={wrong}
              loading={save.isPending}
              onClick={() =>
                save.mutate(
                  { date: sheet.date, entries: changed.map((r) => ({ employeeId: r.employee.id, status: now(r).status, overtimeHours: hoursOf(now(r))! })) },
                  {
                    onSuccess: () => {
                      toast({ title: t('saved', { day: formatDay(sheet.date, locale) }), tone: 'success' });
                      setChanges({});
                      onDirty(false);
                    },
                    onError: (e) => toast({ title: isConflict(e) ? t('conflict') : message(e), tone: 'danger' }),
                  },
                )
              }
            >
              {t('save')}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
