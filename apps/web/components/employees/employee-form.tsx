'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { EMPLOYEE_STATUSES, EMPLOYMENT_TYPES, employeeSchema } from '@resort/shared';
import type { EmployeeInput, EmployeeRecord } from '@resort/shared';
import { DatePicker } from '@/components/kit/date-picker';
import { Drawer } from '@/components/kit/drawer';
import { toast } from '@/components/kit/toast';
import { useCountries } from '@/components/guests/country';
import { Field } from '@/components/properties/wizard/field';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Button } from '@/components/ui/button';
import { Input, Select, Textarea } from '@/components/ui/input';
import { employeesApi, useDepartments, useEmployeeAccounts, useEmployeeMutation } from '@/lib/api/hooks/employees';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useShellProperties } from '@/lib/shell/use-shell-properties';
import { problemFields } from './parts';

type TextKey = 'number' | 'firstName' | 'lastName' | 'phone' | 'email' | 'address' | 'emergencyName' | 'emergencyPhone';

const START = {
  number: '', firstName: '', lastName: '', phone: '', email: '', nationality: '', dateOfBirth: '', address: '', emergencyName: '', emergencyPhone: '',
  departmentId: '', designationId: '', employmentType: 'full_time', joiningDate: '', status: 'active', userId: '', leavingDate: '', openingDate: '', openingDays: '', notes: '',
};

/** Adds an employee, or changes personal details, job and property. Pay has its own dialog, because fewer people may see it. */
export function EmployeeForm({ employee, onSaved, onClose }: { employee?: EmployeeRecord; onSaved?: (employee: EmployeeRecord) => void; onClose: () => void }) {
  const t = useTranslations('employees.form');
  const te = useTranslations('employees');
  const message = useApiErrorMessage();
  const countries = useCountries();
  const current = useCurrentProperty();
  const { open: properties } = useShellProperties();
  const departments = useDepartments().data ?? [];
  const accounts = useEmployeeAccounts().data ?? [];
  const linked = employee?.account;
  const [v, setV] = useState(() => {
    if (!employee) return { ...START, propertyId: current?.id ?? '' };
    const { number, firstName, lastName, phone, email, nationality, dateOfBirth, address, emergencyName, emergencyPhone, departmentId, employmentType, joiningDate, status, leavingDate, propertyId } = employee;
    return {
      number, firstName, lastName, phone, email, nationality, dateOfBirth, address, emergencyName, emergencyPhone, departmentId, joiningDate, leavingDate, propertyId,
      employmentType: employmentType as string,
      status: status as string,
      designationId: employee.designationId ?? '',
      userId: employee.account?.userId ?? '',
      openingDate: employee.leaveOpening?.date ?? '',
      openingDays: employee.leaveOpening ? String(employee.leaveOpening.days) : '',
      notes: employee.notes ?? '',
    };
  });
  const [bad, setBad] = useState<Set<string>>(new Set());
  const set = (change: Partial<typeof v>) => setV({ ...v, ...change });
  const save = useEmployeeMutation((input: EmployeeInput) => (employee ? employeesApi.update(employee.id, input) : employeesApi.create(input)));
  const department = departments.find((d) => d.id === v.departmentId);

  const submit = () => {
    const { openingDate, openingDays, designationId, userId, ...rest } = v;
    const input = {
      ...rest,
      designationId: designationId || null,
      userId: userId || null,
      leaveOpening: openingDate || openingDays.trim() ? { date: openingDate, days: openingDays.trim() === '' ? NaN : Number(openingDays) } : null,
    } as EmployeeInput;
    const parsed = employeeSchema.safeParse(input);
    if (!parsed.success) return setBad(new Set(parsed.error.issues.map((i) => String(i.path[0]))));
    setBad(new Set());
    save.mutate(input, {
      onSuccess: (saved) => {
        toast({ title: t('saved', { name: saved.name }), tone: 'success' });
        onClose();
        onSaved?.(saved);
      },
      onError: (e) => {
        const fields = problemFields(e);
        setBad(fields);
        toast({ title: fields.has('number') ? t('numberTaken') : message(e), tone: 'danger' });
      },
    });
  };

  const text = (key: TextKey, opts: { max: number; ltr?: boolean; type?: string; hint?: string; className?: string }) => (
    <Field label={t(key)} invalid={bad.has(key)} {...(opts.hint ? { hint: opts.hint } : {})} {...(opts.className ? { className: opts.className } : {})}>
      {(p) => <Input {...p} type={opts.type ?? 'text'} {...(opts.ltr ? { dir: 'ltr' as const } : {})} maxLength={opts.max} value={v[key]} onChange={(e) => set({ [key]: e.target.value })} />}
    </Field>
  );
  return (
    <Drawer
      open
      onOpenChange={(o) => !o && onClose()}
      title={employee ? t('editTitle', { name: employee.name }) : t('title')}
      description={employee ? t('editText') : t('text')}
      className="max-w-2xl"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{t('cancel')}</Button>
          <Button loading={save.isPending} onClick={submit}>{employee ? t('save') : t('create')}</Button>
        </>
      }
    >
      <div className="space-y-8">
        <section className="space-y-4">
          <h3 className="text-h2 text-ink">{t('personal')}</h3>
          <div className="grid gap-5 sm:grid-cols-2">
            {text('firstName', { max: 60 })}
            {text('lastName', { max: 60 })}
            {text('phone', { max: 20, ltr: true, type: 'tel', hint: t('phoneHint') })}
            {text('email', { max: 160, ltr: true, type: 'email' })}
            <Field label={t('nationality')} invalid={bad.has('nationality')}>
              {(p) => (
                <Select {...p} value={v.nationality} onChange={(e) => set({ nationality: e.target.value })}>
                  <option value="">{t('notSet')}</option>
                  {countries.all.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                </Select>
              )}
            </Field>
            <Field label={t('dateOfBirth')} invalid={bad.has('dateOfBirth')}>{(p) => <DatePicker {...p} clearable value={v.dateOfBirth} onChange={(dateOfBirth) => set({ dateOfBirth })} />}</Field>
            {text('address', { max: 300, className: 'sm:col-span-2' })}
            {text('emergencyName', { max: 120 })}
            {text('emergencyPhone', { max: 20, ltr: true, type: 'tel' })}
          </div>
        </section>
        <section className="space-y-4">
          <h3 className="text-h2 text-ink">{t('job')}</h3>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label={t('property')} invalid={bad.has('propertyId')} {...(employee && v.propertyId !== employee.propertyId ? { hint: t('transferHint') } : {})}>
              {(p) => <Select {...p} value={v.propertyId} onChange={(e) => set({ propertyId: e.target.value })}>{properties.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>}
            </Field>
            {text('number', { max: 20, ltr: true, hint: t('numberHint') })}
            <Field label={t('department')} invalid={bad.has('departmentId')}>
              {(p) => (
                <Select {...p} value={v.departmentId} onChange={(e) => set({ departmentId: e.target.value, designationId: '' })}>
                  <option value="">{t('choose')}</option>
                  {departments.filter((d) => d.active || d.id === employee?.departmentId).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </Select>
              )}
            </Field>
            <Field label={t('designation')} invalid={bad.has('designationId')}>
              {(p) => (
                <Select {...p} disabled={!department} value={v.designationId} onChange={(e) => set({ designationId: e.target.value })}>
                  <option value="">{t('notSet')}</option>
                  {department?.designations.filter((d) => d.active || d.id === employee?.designationId).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </Select>
              )}
            </Field>
            <Field label={t('employmentType')}>{(p) => <Select {...p} value={v.employmentType} onChange={(e) => set({ employmentType: e.target.value })}>{EMPLOYMENT_TYPES.map((x) => <option key={x} value={x}>{te(`employmentTypes.${x}`)}</option>)}</Select>}</Field>
            <Field label={t('joiningDate')} invalid={bad.has('joiningDate')}>{(p) => <DatePicker {...p} value={v.joiningDate} onChange={(joiningDate) => set({ joiningDate })} />}</Field>
            <Field label={t('status')}>{(p) => <Select {...p} value={v.status} onChange={(e) => set({ status: e.target.value })}>{EMPLOYEE_STATUSES.map((x) => <option key={x} value={x}>{te(`status.${x}`)}</option>)}</Select>}</Field>
            <Field label={t('leavingDate')} invalid={bad.has('leavingDate')} hint={t('leavingHint')}>{(p) => <DatePicker {...p} clearable value={v.leavingDate} onChange={(leavingDate) => set({ leavingDate })} />}</Field>
            <Field label={t('account')} hint={t('accountHint')} invalid={bad.has('userId')} className="sm:col-span-2">
              {(p) => (
                <Select {...p} value={v.userId} onChange={(e) => set({ userId: e.target.value })}>
                  <option value="">{t('noAccount')}</option>
                  {linked && !accounts.some((a) => a.userId === linked.userId) ? <option value={linked.userId}>{t('accountOption', { name: linked.name, email: linked.email })}</option> : null}
                  {accounts.filter((a) => !a.linked || a.userId === linked?.userId).map((a) => <option key={a.userId} value={a.userId}>{t('accountOption', { name: a.name, email: a.email })}</option>)}
                </Select>
              )}
            </Field>
          </div>
        </section>
        <section className="space-y-4">
          <div>
            <h3 className="text-h2 text-ink">{t('opening')}</h3>
            <p className="mt-1 text-small text-muted">{t('openingText')}</p>
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label={t('openingDays')} invalid={bad.has('leaveOpening')}>{(p) => <Input {...p} dir="ltr" inputMode="decimal" value={v.openingDays} onChange={(e) => set({ openingDays: e.target.value })} />}</Field>
            <Field label={t('openingDate')} invalid={bad.has('leaveOpening')}>{(p) => <DatePicker {...p} clearable value={v.openingDate} onChange={(openingDate) => set({ openingDate })} />}</Field>
          </div>
        </section>
        <Field label={t('notes')} hint={t('notesHint')}>{(p) => <Textarea {...p} rows={4} maxLength={2000} value={v.notes} onChange={(e) => set({ notes: e.target.value })} />}</Field>
      </div>
    </Drawer>
  );
}
