'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { employeePaySchema, formatAed, grossPay } from '@resort/shared';
import type { EmployeePay, EmployeePayInput } from '@resort/shared';
import { parseAed } from '@/components/bookings/aed';
import { toBox } from '@/components/expenses/expense-dialog';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { employeesApi, useEmployeeMutation } from '@/lib/api/hooks/employees';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { problemFields } from './parts';

export const PAY_PARTS = ['basic', 'housing', 'transport', 'other'] as const;
export const BANK_FIELDS = ['bankName', 'iban', 'routingCode', 'wpsPersonId'] as const;

export function PayDialog({ employeeId, name, pay, onClose }: { employeeId: string; name: string; pay: EmployeePay; onClose: () => void }) {
  const t = useTranslations('employees.pay');
  const message = useApiErrorMessage();
  const [boxes, setBoxes] = useState({ basic: toBox(pay.basic), housing: toBox(pay.housing), transport: toBox(pay.transport), other: toBox(pay.other) });
  const [bank, setBank] = useState({ bankName: pay.bankName, iban: pay.iban, routingCode: pay.routingCode, wpsPersonId: pay.wpsPersonId });
  const [bad, setBad] = useState<Set<string>>(new Set());
  const save = useEmployeeMutation((input: EmployeePayInput) => employeesApi.setPay(employeeId, input));
  const amounts = Object.fromEntries(PAY_PARTS.map((k) => [k, parseAed(boxes[k])])) as Record<(typeof PAY_PARTS)[number], number | null>;
  const complete = PAY_PARTS.every((k) => amounts[k] !== null);
  const submit = () => {
    const input = { ...amounts, ...bank } as EmployeePayInput;
    const parsed = employeePaySchema.safeParse(input);
    if (!parsed.success) return setBad(new Set(parsed.error.issues.map((i) => String(i.path[0]))));
    save.mutate(input, {
      onSuccess: () => {
        toast({ title: t('saved'), tone: 'success' });
        onClose();
      },
      onError: (e) => {
        setBad(problemFields(e));
        toast({ title: message(e), tone: 'danger' });
      },
    });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogTitle>{t('editTitle', { name })}</DialogTitle>
        <DialogDescription>{t('editText')}</DialogDescription>
        <div className="mt-6 grid gap-5 sm:grid-cols-2">
          {PAY_PARTS.map((k) => (
            <Field key={k} label={t(k)} invalid={amounts[k] === null || bad.has(k)}>{(p) => <Input {...p} dir="ltr" inputMode="decimal" value={boxes[k]} onChange={(e) => setBoxes({ ...boxes, [k]: e.target.value })} />}</Field>
          ))}
          <p className="text-small text-muted sm:col-span-2" aria-live="polite">{complete ? t('gross', { amount: formatAed(grossPay(amounts as Record<(typeof PAY_PARTS)[number], number>)) }) : t('checkAmounts')}</p>
          {BANK_FIELDS.map((k) => (
            <Field key={k} label={t(k)} invalid={bad.has(k)} {...(k === 'routingCode' || k === 'wpsPersonId' ? { hint: t(`${k}Hint`) } : {})}>
              {(p) => <Input {...p} {...(k === 'bankName' ? {} : { dir: 'ltr' as const })} maxLength={k === 'bankName' ? 80 : 42} autoComplete="off" value={bank[k]} onChange={(e) => setBank({ ...bank, [k]: e.target.value })} />}
            </Field>
          ))}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t('cancel')}</Button>
          <Button loading={save.isPending} onClick={submit}>{t('save')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
