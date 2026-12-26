'use client';

import { useState } from 'react';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { ArrowLeft, Camera, CalendarDays, Pencil, Plus, Trash2, UserPlus, Wallet } from 'lucide-react';
import { formatAed, grossPay } from '@resort/shared';
import type { EmployeePay, EmployeeRecord } from '@resort/shared';
import { Avatar } from '@/components/kit/avatar';
import { EmptyState } from '@/components/kit/empty-state';
import { ErrorState } from '@/components/kit/error-state';
import { SegmentedControl } from '@/components/kit/segmented-control';
import { toast } from '@/components/kit/toast';
import { useCountries } from '@/components/guests/country';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { employeesApi, useEmployee, useEmployeeMutation, useLeaveBalance, useLeaves } from '@/lib/api/hooks/employees';
import { isApiError } from '@/lib/api/errors';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';
import { formatDay } from '@/lib/dates';
import { propertyPath } from '@/lib/shell/paths';
import { useShellProperties } from '@/lib/shell/use-shell-properties';
import { AttendanceCalendar } from './attendance-calendar';
import { DocumentsSection } from './documents-section';
import { EmployeeForm } from './employee-form';
import { InviteDialog } from './invite-dialog';
import { BalanceCards, LeaveActions, LeaveDialog, useDays } from './leave-parts';
import { VerifyNotice } from './leave-tab';
import { EmployeeStatusBadge, LeaveStatusBadge, LoadError, useProfilePath } from './parts';
import { BANK_FIELDS, PAY_PARTS, PayDialog } from './pay-dialog';

const TABS = ['overview', 'documents', 'attendance', 'leave'] as const;

export function EmployeeProfilePage({ employeeId }: { employeeId: string }) {
  const t = useTranslations('employees.profile');
  const slug = useCurrentProperty()?.slug ?? '';
  const employee = useEmployee(employeeId);
  const missing = isApiError(employee.error) && employee.error.status === 404;
  return (
    <>
      <Link href={propertyPath(slug, 'employees')} className="mb-4 inline-flex items-center gap-2 text-small text-muted hover:text-ink"><ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />{t('back')}</Link>
      {employee.data ? <Profile employee={employee.data} /> : employee.isError ? (missing ? <ErrorState description={t('notFound')} /> : <LoadError onRetry={() => void employee.refetch()} />) : <><Skeleton className="mb-6 h-20 rounded-card" /><Skeleton className="h-96 rounded-card" /></>}
    </>
  );
}

function Profile({ employee: e }: { employee: EmployeeRecord }) {
  const t = useTranslations('employees.profile');
  const router = useRouter();
  const path = useProfilePath();
  const params = useSearchParams();
  const [editing, setEditing] = useState(false);
  const tabs = TABS.filter((x) => x !== 'documents' || e.access.documents);
  const tab = tabs.find((x) => x === params.get('tab')) ?? 'overview';
  return (
    <>
      <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <Photo employee={e} />
          <div className="min-w-0">
            <h1 className="font-display text-display text-ink">{e.name}</h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2 text-body text-muted">
              <span>{e.designationName ? t('job', { designation: e.designationName, department: e.departmentName }) : e.departmentName}</span>
              <EmployeeStatusBadge employee={e} />
            </p>
          </div>
        </div>
        {e.access.manage ? <Button variant="outline" onClick={() => setEditing(true)}><Pencil className="size-4" aria-hidden />{t('edit')}</Button> : null}
      </header>
      <div className="mb-6 overflow-x-auto">
        <SegmentedControl aria-label={t('tabsLabel')} value={tab} onValueChange={(x) => router.replace(path(e.id, x), { scroll: false })} options={tabs.map((x) => ({ value: x, label: t(`tabs.${x}`) }))} />
      </div>
      {tab === 'overview' ? <Overview employee={e} /> : tab === 'documents' ? <DocumentsSection employee={e} /> : tab === 'attendance' ? <AttendanceCalendar employeeId={e.id} /> : <LeaveSection employee={e} />}
      {editing ? <EmployeeForm employee={e} onClose={() => setEditing(false)} /> : null}
    </>
  );
}

function Photo({ employee: e }: { employee: EmployeeRecord }) {
  const t = useTranslations('employees.profile');
  const message = useApiErrorMessage();
  const change = useEmployeeMutation((file: File | null) => (file ? employeesApi.setPhoto(e.id, file) : employeesApi.removePhoto(e.id)));
  const run = (file: File | null) => change.mutate(file, { onSuccess: () => toast({ title: file ? t('photoSaved') : t('photoRemoved'), tone: 'success' }), onError: (err) => toast({ title: message(err), tone: 'danger' }) });
  return (
    <div className="relative shrink-0">
      <Avatar name={e.name} size="lg" className="size-20" {...(e.photoUrl ? { src: e.photoUrl } : {})} />
      {e.access.manage ? (
        <>
          <label className="absolute -bottom-1 -end-1 grid size-8 cursor-pointer place-items-center rounded-full bg-ink text-bg focus-within:ring-2 focus-within:ring-accent">
            <Camera className="size-4" aria-hidden />
            <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" aria-label={t('changePhoto')} disabled={change.isPending} onChange={(ev) => { const file = ev.target.files?.[0]; ev.target.value = ''; if (file) run(file); }} />
          </label>
          {e.photoUrl ? <button type="button" aria-label={t('removePhoto')} disabled={change.isPending} onClick={() => run(null)} className="absolute -end-1 -top-1 grid size-7 place-items-center rounded-full bg-surface-3 text-ink"><Trash2 className="size-3.5" aria-hidden /></button> : null}
        </>
      ) : null}
    </div>
  );
}

function Details({ title, items, action }: { title: string; items: { label: string; value: string; ltr?: boolean }[]; action?: ReactNode }) {
  return (
    <Card className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3"><CardTitle>{title}</CardTitle>{action}</div>
      <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
        {items.map((d) => <div key={d.label} className="min-w-0"><dt className="text-caption text-muted">{d.label}</dt><dd dir={d.ltr ? 'ltr' : undefined} className="break-words text-start text-body text-ink">{d.value || '—'}</dd></div>)}
      </dl>
    </Card>
  );
}

function Overview({ employee: e }: { employee: EmployeeRecord }) {
  const t = useTranslations('employees.profile');
  const te = useTranslations('employees');
  const locale = useLocale();
  const days = useDays();
  const path = useProfilePath();
  const countries = useCountries();
  const { all } = useShellProperties();
  const balance = useLeaveBalance(e.id).data;
  const [paying, setPaying] = useState(false);
  const [inviting, setInviting] = useState(false);
  const { can } = useSession();
  const day = (d: string) => (d ? formatDay(d, locale) : '');
  return (
    <div className="grid items-start gap-gutter xl:grid-cols-3">
      <div className="space-y-gutter xl:col-span-2">
        <Details
          title={t('jobTitle')}
          action={!e.account && e.status !== 'left' && e.access.manage && can('users.manage') ? <Button variant="secondary" size="sm" onClick={() => setInviting(true)}><UserPlus className="size-4" aria-hidden />{t('invite')}</Button> : null}
          items={[
            { label: t('number'), value: e.number },
            { label: t('property'), value: all.find((p) => p.id === e.propertyId)?.name ?? '' },
            { label: t('department'), value: e.departmentName },
            { label: t('designation'), value: e.designationName },
            { label: t('employmentType'), value: te(`employmentTypes.${e.employmentType}`) },
            { label: t('joiningDate'), value: day(e.joiningDate) },
            ...(e.leavingDate ? [{ label: t('leavingDate'), value: day(e.leavingDate) }] : []),
            { label: t('account'), value: e.account?.email ?? t('noAccount'), ltr: Boolean(e.account) },
          ]}
        />
        <Details
          title={t('personal')}
          items={[
            { label: t('phone'), value: e.phone, ltr: true },
            { label: t('email'), value: e.email, ltr: true },
            { label: t('nationality'), value: countries.name(e.nationality) },
            { label: t('dateOfBirth'), value: day(e.dateOfBirth) },
            { label: t('address'), value: e.address },
            { label: t('emergencyName'), value: e.emergencyName },
            { label: t('emergencyPhone'), value: e.emergencyPhone, ltr: true },
          ]}
        />
        {e.notes !== null ? <Card className="space-y-2"><CardTitle>{t('notes')}</CardTitle><p className="whitespace-pre-line text-body text-ink">{e.notes || t('noNotes')}</p></Card> : null}
      </div>
      <div className="space-y-gutter">
        {e.pay ? <PayCard pay={e.pay} onEdit={e.access.manage ? () => setPaying(true) : null} /> : null}
        <Card>
          <p className="text-small text-muted">{t('annualLeft')}</p>
          {balance ? <p className="mt-1 font-display text-kpi tabular-nums text-ink">{te('balance.days', { count: balance.annual.available, days: days(balance.annual.available) })}</p> : <Skeleton className="mt-2 h-10 w-32" />}
          <Link href={path(e.id, 'leave')} className="mt-3 inline-flex items-center gap-2 rounded-xs text-small text-ink hover:underline"><CalendarDays className="size-4" aria-hidden />{t('openLeave')}</Link>
        </Card>
      </div>
      {inviting ? <InviteDialog employee={e} onClose={() => setInviting(false)} /> : null}
      {paying && e.pay ? <PayDialog employeeId={e.id} name={e.name} pay={e.pay} onClose={() => setPaying(false)} /> : null}
    </div>
  );
}

function PayCard({ pay, onEdit }: { pay: EmployeePay; onEdit: (() => void) | null }) {
  const t = useTranslations('employees.pay');
  return (
    <Card className="space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-small text-muted">{t('title')}</p>
          <p className="mt-1 font-display text-kpi-sm tabular-nums text-ink">{formatAed(grossPay(pay))}</p>
        </div>
        {onEdit ? <Button variant="secondary" size="sm" onClick={onEdit}><Wallet className="size-4" aria-hidden />{t('edit')}</Button> : null}
      </div>
      <dl className="space-y-2 border-t border-default pt-4">
        {PAY_PARTS.map((k) => <div key={k} className="flex justify-between gap-4 text-small"><dt className="text-muted">{t(k)}</dt><dd className="tabular-nums text-ink">{formatAed(pay[k])}</dd></div>)}
      </dl>
      <dl className="space-y-3 border-t border-default pt-4">
        {BANK_FIELDS.map((k) => <div key={k}><dt className="text-caption text-muted">{t(k)}</dt><dd dir={k === 'bankName' ? undefined : 'ltr'} className="break-all text-start text-small tabular-nums text-ink">{pay[k] || '—'}</dd></div>)}
      </dl>
    </Card>
  );
}

function LeaveSection({ employee: e }: { employee: EmployeeRecord }) {
  const t = useTranslations('employees.leave');
  const locale = useLocale();
  const balance = useLeaveBalance(e.id);
  const list = useLeaves({ employeeId: e.id, page: 1, pageSize: 100, sort: 'from:desc' });
  const [adding, setAdding] = useState(false);
  if (balance.isError || list.isError) return <LoadError onRetry={() => { void balance.refetch(); void list.refetch(); }} />;
  return (
    <div className="space-y-gutter">
      <VerifyNotice />
      {balance.data ? <BalanceCards balance={balance.data} /> : <Skeleton className="h-56 w-full rounded-card" />}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle>{t('history')}</CardTitle>
          {e.access.manage ? <Button variant="secondary" size="sm" onClick={() => setAdding(true)}><Plus className="size-4" aria-hidden />{t('request')}</Button> : null}
        </div>
        {!list.data ? <Skeleton className="mt-4 h-24 w-full" /> : list.data.data.length === 0 ? <EmptyState icon={CalendarDays} title={t('noneYet')} className="py-6" /> : (
          <ul className="mt-2 divide-y divide-default">
            {list.data.data.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center gap-x-6 gap-y-3 py-4">
                <div className="min-w-56 flex-1 text-small">
                  <p className="text-body-strong text-ink">{t('summary', { type: t(`types.${l.type}`), count: l.days })}</p>
                  <p className="tabular-nums text-muted">{t('range', { from: formatDay(l.from, locale), to: formatDay(l.to, locale) })}</p>
                  {l.reason ? <p className="text-muted">{l.reason}</p> : null}
                  {l.decisionReason ? <p className="text-muted">{t('decisionReason', { reason: l.decisionReason })}</p> : null}
                </div>
                <LeaveStatusBadge status={l.status} />
                <LeaveActions leave={l} canManage={e.access.manage} />
              </li>
            ))}
          </ul>
        )}
      </Card>
      {adding ? <LeaveDialog propertyId={e.propertyId} employee={{ id: e.id, name: e.name }} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}
