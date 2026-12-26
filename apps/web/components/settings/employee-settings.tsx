'use client';

import { useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { CircleCheck, Pencil, Plus, ShieldQuestion, Trash2 } from 'lucide-react';
import { leaveRulesSchema } from '@resort/shared';
import type { DepartmentInput, DepartmentRecord, LeaveRules, LeaveRulesInput, LeaveRulesRecord } from '@resort/shared';
import { LoadError, isConflict, problemFields } from '@/components/employees/parts';
import { ConfirmDialog } from '@/components/kit/confirm-dialog';
import { PageHeader } from '@/components/kit/page-header';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { employeesApi, useDepartments, useEmployeeMutation, useLeaveRules } from '@/lib/api/hooks/employees';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';

/** Departments with their designations, and the leave rules. Both count for the whole organization. */
export function EmployeeSettings() {
  const t = useTranslations('settings.employees');
  const departments = useDepartments();
  const rules = useLeaveRules();
  const canEdit = useSession().can('employees.manage');
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      {departments.isError || rules.isError ? <LoadError onRetry={() => { void departments.refetch(); void rules.refetch(); }} /> : !departments.data || !rules.data ? <Skeleton className="h-96 w-full rounded-card" /> : (
        <div className="grid items-start gap-gutter xl:grid-cols-2">
          <Departments rows={departments.data} canEdit={canEdit} />
          <Rules key={JSON.stringify(rules.data)} rules={rules.data} canEdit={canEdit} />
        </div>
      )}
    </>
  );
}

function Departments({ rows, canEdit }: { rows: DepartmentRecord[]; canEdit: boolean }) {
  const t = useTranslations('settings.employees');
  const format = useFormatter();
  const message = useApiErrorMessage();
  const [editing, setEditing] = useState<DepartmentRecord | 'new' | null>(null);
  const [removing, setRemoving] = useState<DepartmentRecord | null>(null);
  const remove = useEmployeeMutation((id: string) => employeesApi.removeDepartment(id));
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle>{t('departments')}</CardTitle>
        {canEdit ? <Button variant="secondary" size="sm" onClick={() => setEditing('new')}><Plus className="size-4" aria-hidden />{t('add')}</Button> : null}
      </div>
      <ul className="mt-2 divide-y divide-default">
        {rows.map((d) => {
          const names = d.designations.filter((x) => x.active).map((x) => x.name);
          return (
            <li key={d.id} className="flex items-center gap-3 py-4">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-body-strong text-ink">{d.name}{d.active ? null : <Badge>{t('off')}</Badge>}</p>
                <p className="text-small text-muted">{names.length > 0 ? format.list(names, { type: 'unit' }) : t('noDesignations')}</p>
                <p className="text-caption text-faint">{t('people', { count: d.employees })}</p>
              </div>
              {canEdit ? (
                <>
                  <Button variant="ghost" size="icon" aria-label={t('edit', { name: d.name })} onClick={() => setEditing(d)}><Pencil className="size-4" aria-hidden /></Button>
                  {d.employees === 0 ? <Button variant="ghost" size="icon" aria-label={t('delete', { name: d.name })} onClick={() => setRemoving(d)}><Trash2 className="size-4" aria-hidden /></Button> : null}
                </>
              ) : null}
            </li>
          );
        })}
      </ul>
      {editing ? <DepartmentDialog {...(editing === 'new' ? {} : { department: editing })} onClose={() => setEditing(null)} /> : null}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={t('deleteTitle', { name: removing?.name ?? '' })}
        description={t('deleteText')}
        confirmLabel={t('deleteConfirm')}
        danger
        loading={remove.isPending}
        onConfirm={() =>
          removing &&
          remove.mutate(removing.id, {
            onSuccess: () => {
              toast({ title: t('deleted'), tone: 'success' });
              setRemoving(null);
            },
            onError: (e) => toast({ title: isConflict(e) ? t('inUse') : message(e), tone: 'danger' }),
          })
        }
      />
    </Card>
  );
}

function DepartmentDialog({ department, onClose }: { department?: DepartmentRecord; onClose: () => void }) {
  const t = useTranslations('settings.employees');
  const message = useApiErrorMessage();
  const [name, setName] = useState(department?.name ?? '');
  const [active, setActive] = useState(department?.active ?? true);
  const [rows, setRows] = useState<{ key: string; id?: string; name: string; active: boolean }[]>(() => department?.designations.map((d) => ({ ...d, key: d.id })) ?? []);
  const [touched, setTouched] = useState(false);
  const save = useEmployeeMutation((input: DepartmentInput) => (department ? employeesApi.updateDepartment(department.id, input) : employeesApi.createDepartment(input)));
  const names = rows.map((r) => r.name.trim().toLowerCase());
  const wrong = (i: number) => !names[i] || names.indexOf(names[i]) !== i;
  const change = (key: string, to: Partial<(typeof rows)[number]>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...to } : r)));
  const submit = () => {
    setTouched(true);
    if (!name.trim() || rows.some((_, i) => wrong(i))) return;
    save.mutate(
      { name, active, designations: rows.map((r) => ({ ...(r.id ? { id: r.id } : {}), name: r.name, active: r.active })) },
      {
        onSuccess: () => {
          toast({ title: t('saved', { name: name.trim() }), tone: 'success' });
          onClose();
        },
        onError: (e) => toast({ title: isConflict(e) ? t('designationInUse') : problemFields(e).has('name') ? t('taken') : message(e), tone: 'danger' }),
      },
    );
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogTitle>{department ? t('editTitle', { name: department.name }) : t('addTitle')}</DialogTitle>
        <DialogDescription>{t('dialogText')}</DialogDescription>
        <div className="mt-6 space-y-5">
          <Field label={t('name')} invalid={touched && !name.trim()}>{(p) => <Input {...p} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
          <fieldset className="space-y-3">
            <legend className="text-small text-muted">{t('designations')}</legend>
            {rows.map((r, i) => (
              <div key={r.key} className="flex items-center gap-3">
                <Input aria-label={t('designation', { number: i + 1 })} aria-invalid={(touched && wrong(i)) || undefined} maxLength={80} value={r.name} onChange={(e) => change(r.key, { name: e.target.value })} />
                <Switch aria-label={t('designationOn', { name: r.name })} checked={r.active} onCheckedChange={(v) => change(r.key, { active: v })} />
                <Button variant="ghost" size="icon" aria-label={t('delete', { name: r.name })} onClick={() => setRows(rows.filter((x) => x.key !== r.key))}><Trash2 className="size-4" aria-hidden /></Button>
              </div>
            ))}
            {touched && rows.some((_, i) => wrong(i)) ? <p role="alert" className="text-caption text-danger">{t('checkNames')}</p> : null}
            <Button variant="secondary" size="sm" onClick={() => setRows([...rows, { key: String(Date.now()), name: '', active: true }])}><Plus className="size-4" aria-hidden />{t('addDesignation')}</Button>
          </fieldset>
          {department ? <label className="flex items-center gap-3 text-small text-ink"><Switch checked={active} onCheckedChange={setActive} />{t('active')}</label> : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t('cancel')}</Button>
          <Button loading={save.isPending} onClick={submit}>{t('save')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const ANNUAL = ['annualDays', 'firstYearAfterMonths', 'firstYearDaysPerMonth', 'carryOverDays'] as const;
const SICK = ['sickDays', 'sickFullPayDays', 'sickHalfPayDays', 'sickAfterMonths'] as const;

function Rules({ rules, canEdit }: { rules: LeaveRulesRecord; canEdit: boolean }) {
  const t = useTranslations('settings.employees.rules');
  const format = useFormatter();
  const message = useApiErrorMessage();
  const [v, setV] = useState(() => Object.fromEntries([...ANNUAL, ...SICK].map((k) => [k, String(rules[k])])) as Record<keyof LeaveRules, string>);
  const [verified, setVerified] = useState(Boolean(rules.verified));
  const [bad, setBad] = useState<Set<string>>(new Set());
  const save = useEmployeeMutation(async (input: LeaveRulesInput) => {
    await employeesApi.saveLeaveRules(input);
    // Said here: the refreshed rules draw this form anew, and a callback of the old one would not run.
    toast({ title: t('saved'), tone: 'success' });
  });
  const submit = () => {
    const input = { ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x.trim() === '' ? NaN : Number(x)])), verified } as LeaveRulesInput;
    const parsed = leaveRulesSchema.safeParse(input);
    if (!parsed.success) return setBad(new Set(parsed.error.issues.map((i) => String(i.path[0]))));
    setBad(new Set());
    save.mutate(input, { onError: (e) => toast({ title: message(e), tone: 'danger' }) });
  };
  const box = (k: keyof LeaveRules) => (
    <Field key={k} label={t(k)} invalid={bad.has(k)}>
      {/* Other numbers have to be confirmed again. */}
      {(p) => <Input {...p} dir="ltr" inputMode="decimal" disabled={!canEdit} value={v[k]} onChange={(e) => { setV({ ...v, [k]: e.target.value }); setVerified(false); }} />}
    </Field>
  );
  return (
    <Card className="space-y-6">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle>{t('title')}</CardTitle>
          {rules.verified ? <Badge tone="success"><CircleCheck className="size-3.5" aria-hidden />{t('verified')}</Badge> : <Badge tone="warning"><ShieldQuestion className="size-3.5" aria-hidden />{t('verify')}</Badge>}
        </div>
        <p className="text-small text-muted">{rules.verified ? t('verifiedBy', { by: rules.verified.by, at: format.dateTime(new Date(rules.verified.at), { dateStyle: 'medium' }) }) : t('verifyText')}</p>
      </div>
      <fieldset className="space-y-4">
        <legend className="text-h2 text-ink">{t('annual')}</legend>
        <div className="grid gap-5 sm:grid-cols-2">{ANNUAL.map(box)}</div>
      </fieldset>
      <fieldset className="space-y-4">
        <legend className="text-h2 text-ink">{t('sick')}</legend>
        <div className="grid gap-5 sm:grid-cols-2">{SICK.map(box)}</div>
      </fieldset>
      <p className="text-caption text-faint">{t('note')}</p>
      {canEdit ? (
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-default pt-5">
          <label className="flex items-center gap-3 text-small text-ink"><Switch checked={verified} onCheckedChange={setVerified} />{t('confirm')}</label>
          <Button loading={save.isPending} onClick={submit}>{t('save')}</Button>
        </div>
      ) : null}
    </Card>
  );
}
