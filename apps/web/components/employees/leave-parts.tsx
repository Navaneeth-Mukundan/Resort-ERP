'use client';

import { useState } from 'react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { Ban, Check } from 'lucide-react';
import { LEAVE_TYPES, leaveDays } from '@resort/shared';
import type { DecideLeaveInput, LeaveBalance, LeaveRecord, LeaveRequestInput, LeaveType } from '@resort/shared';
import { DatePicker } from '@/components/kit/date-picker';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Input, Select, Textarea } from '@/components/ui/input';
import { employeesApi, useEmployeeMutation, useEmployees, useLeaveBalance } from '@/lib/api/hooks/employees';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { formatDay } from '@/lib/dates';
import { isConflict, problemFields } from './parts';

export function useDays() {
  const format = useFormatter();
  return (n: number): string => format.number(n, { maximumFractionDigits: 2 });
}

/** Asks for leave for an employee: a fixed one on the profile, or one of the property's staff. */
export function LeaveDialog({ propertyId, employee, onClose }: { propertyId: string; employee?: { id: string; name: string }; onClose: () => void }) {
  const t = useTranslations('employees.leave');
  const message = useApiErrorMessage();
  const days = useDays();
  const staff = useEmployees({ propertyId, status: 'current', page: 1, pageSize: 100, sort: 'firstName:asc' }, !employee).data?.data ?? [];
  const [v, setV] = useState({ employeeId: employee?.id ?? '', type: 'annual' as LeaveType, from: '', to: '', reason: '' });
  const [bad, setBad] = useState<Set<string>>(new Set());
  const balance = useLeaveBalance(v.employeeId).data;
  const save = useEmployeeMutation((input: LeaveRequestInput) => employeesApi.requestLeave(input));
  const length = v.from && v.to && v.from <= v.to ? leaveDays(v.from, v.to) : 0;
  const over = Boolean(balance) && v.type === 'annual' && length > balance!.annual.available;
  const submit = () => {
    const wrong = new Set([...(['employeeId', 'from', 'to'] as const).filter((k) => !v[k]), ...(v.to && v.to < v.from ? ['to'] : [])]);
    setBad(wrong);
    if (wrong.size > 0) return;
    save.mutate(v, {
      onSuccess: (saved) => {
        toast({ title: t('requested', { name: saved.employee.name }), tone: 'success' });
        onClose();
      },
      onError: (e) => {
        setBad(problemFields(e));
        toast({ title: isConflict(e) ? t('overlap') : problemFields(e).size > 0 ? t('outsideJob') : message(e), tone: 'danger' });
      },
    });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>{employee ? t('requestTitleFor', { name: employee.name }) : t('requestTitle')}</DialogTitle>
        <DialogDescription>{t('requestText')}</DialogDescription>
        <div className="mt-6 grid gap-5 sm:grid-cols-2">
          {employee ? null : (
            <Field label={t('employee')} invalid={bad.has('employeeId')} className="sm:col-span-2">
              {(p) => (
                <Select {...p} value={v.employeeId} onChange={(e) => setV({ ...v, employeeId: e.target.value })}>
                  <option value="">{t('choose')}</option>
                  {staff.map((e) => <option key={e.id} value={e.id}>{t('employeeOption', { name: e.name, number: e.number })}</option>)}
                </Select>
              )}
            </Field>
          )}
          <Field label={t('type')} className="sm:col-span-2">{(p) => <Select {...p} value={v.type} onChange={(e) => setV({ ...v, type: e.target.value as LeaveType })}>{LEAVE_TYPES.map((x) => <option key={x} value={x}>{t(`types.${x}`)}</option>)}</Select>}</Field>
          <Field label={t('from')} invalid={bad.has('from')}>{(p) => <DatePicker {...p} value={v.from} onChange={(from) => setV({ ...v, from, to: v.to && v.to < from ? from : v.to })} />}</Field>
          <Field label={t('to')} invalid={bad.has('to')}>{(p) => <DatePicker {...p} {...(v.from ? { min: v.from } : {})} value={v.to} onChange={(to) => setV({ ...v, to })} />}</Field>
          {length > 0 || (balance && v.type === 'annual') ? (
            <div className="space-y-1 text-small sm:col-span-2" aria-live="polite">
              {length > 0 ? <p className="text-ink">{t('length', { count: length })}</p> : null}
              {balance && v.type === 'annual' ? <p className={over ? 'text-warning' : 'text-muted'}>{over ? t('overBalance', { days: days(balance.annual.available) }) : t('hasBalance', { days: days(balance.annual.available) })}</p> : null}
            </div>
          ) : null}
          <Field label={t('reason')} className="sm:col-span-2">{(p) => <Textarea {...p} rows={2} maxLength={500} value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} />}</Field>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t('cancel')}</Button>
          <Button loading={save.isPending} onClick={submit}>{t('send')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Approve or reject a request that is waiting; cancel one that was approved. */
export function LeaveActions({ leave, canManage }: { leave: LeaveRecord; canManage: boolean }) {
  const t = useTranslations('employees.leave');
  const locale = useLocale();
  const message = useApiErrorMessage();
  const [asking, setAsking] = useState<'reject' | 'cancel' | null>(null);
  const [reason, setReason] = useState('');
  const [bad, setBad] = useState(false);
  const decide = useEmployeeMutation((input: DecideLeaveInput) => employeesApi.decideLeave(leave.id, input));
  const run = (input: DecideLeaveInput) =>
    decide.mutate(input, {
      onSuccess: () => {
        toast({ title: t(`done.${input.decision}`, { name: leave.employee.name }), tone: 'success' });
        setAsking(null);
      },
      onError: (e) => toast({ title: isConflict(e) ? t('decided') : message(e), tone: 'danger' }),
    });
  if (!canManage || leave.status === 'rejected' || leave.status === 'cancelled') return null;
  return (
    <>
      <span className="flex flex-wrap items-center justify-end gap-2">
        {leave.status === 'pending' ? (
          <>
            {leave.approvable ? <Button size="sm" loading={decide.isPending && !asking} onClick={() => run({ decision: 'approve' })}><Check className="size-4" aria-hidden />{t('approve')}</Button> : <span className="max-w-56 text-small text-warning">{t('ownLeave')}</span>}
            <Button size="sm" variant="secondary" onClick={() => setAsking('reject')}><Ban className="size-4" aria-hidden />{t('reject')}</Button>
          </>
        ) : <Button size="sm" variant="ghost" onClick={() => setAsking('cancel')}>{t('cancelLeave')}</Button>}
      </span>
      {asking ? (
        <Dialog open onOpenChange={(o) => !o && setAsking(null)}>
          <DialogContent>
            <DialogTitle>{t(`${asking}Title`, { name: leave.employee.name })}</DialogTitle>
            <DialogDescription>{t(`${asking}Text`, { from: formatDay(leave.from, locale), to: formatDay(leave.to, locale) })}</DialogDescription>
            <Field label={t('why')} invalid={bad} className="mt-6">{(p) => <Input {...p} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setAsking(null)}>{t('back')}</Button>
              <Button variant="danger" loading={decide.isPending} onClick={() => (reason.trim().length < 3 ? setBad(true) : run({ decision: asking, reason: reason.trim() }))}>{t(asking === 'reject' ? 'reject' : 'cancelLeave')}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

/** What someone has left, and how the number comes about. */
export function BalanceCards({ balance: { annual, sick, unpaid, other, yearFrom, yearTo } }: { balance: LeaveBalance }) {
  const t = useTranslations('employees.balance');
  const locale = useLocale();
  const days = useDays();
  const block = (title: string, big: string, rows: [string, number][]) => (
    <Card>
      <p className="text-small text-muted">{title}</p>
      <p className="mt-1 font-display text-kpi tabular-nums text-ink">{big}</p>
      <dl className="mt-4 space-y-1.5">
        {rows.map(([label, n]) => <div key={label} className="flex justify-between gap-4 text-small"><dt className="text-muted">{label}</dt><dd className="tabular-nums text-ink">{days(n)}</dd></div>)}
      </dl>
    </Card>
  );
  return (
    <div className="space-y-3">
      <div className="grid gap-4 md:grid-cols-3">
        {block(t('annual'), t('days', { count: annual.available, days: days(annual.available) }), [[t('carried'), annual.carried], [t('earned'), annual.earned], [t('taken'), annual.taken], [t('booked'), annual.booked], [t('pending'), annual.pending]])}
        {block(t('sick'), t('days', { count: sick.available, days: days(sick.available) }), [[t('sickTaken'), sick.taken], [t('fullPay'), sick.fullPay], [t('halfPay'), sick.halfPay], [t('noPay'), sick.noPay]])}
        {block(t('otherLeave'), t('days', { count: unpaid + other, days: days(unpaid + other) }), [[t('unpaid'), unpaid], [t('other'), other]])}
      </div>
      <p className="text-caption text-faint">{t('year', { from: formatDay(yearFrom, locale), to: formatDay(yearTo, locale) })}</p>
    </div>
  );
}
