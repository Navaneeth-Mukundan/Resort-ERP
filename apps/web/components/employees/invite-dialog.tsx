'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { ROLES, canGrantRole, createInviteSchema } from '@resort/shared';
import type { EmployeeRecord, Role } from '@resort/shared';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { useCreateInvite } from '@/lib/api/hooks/auth';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';

/** Invites an employee to sign in. The account is linked to them when they accept. */
export function InviteDialog({ employee, onClose }: { employee: EmployeeRecord; onClose: () => void }) {
  const t = useTranslations('employees.invite');
  const tr = useTranslations('roles');
  const message = useApiErrorMessage();
  const { session } = useSession();
  const invite = useCreateInvite();
  const [email, setEmail] = useState(employee.email);
  const [role, setRole] = useState<Role>('front-office');
  const [bad, setBad] = useState(false);
  const roles = ROLES.filter((r) => r !== 'owner' && session && canGrantRole([session.role], r));

  const submit = () => {
    const parsed = createInviteSchema.safeParse({ email, role, propertyId: employee.propertyId, employeeId: employee.id });
    if (!parsed.success) return setBad(true);
    setBad(false);
    invite.mutate(parsed.data, {
      onSuccess: () => {
        toast({ title: t('sent', { email: parsed.data.email }), tone: 'success' });
        onClose();
      },
      onError: (e) => toast({ title: message(e), tone: 'danger' }),
    });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>{t('title', { name: employee.name })}</DialogTitle>
        <DialogDescription>{t('text')}</DialogDescription>
        <div className="mt-6 space-y-5">
          <Field label={t('email')} invalid={bad}>{(p) => <Input {...p} type="email" dir="ltr" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
          <Field label={t('role')} hint={t('scope')}>{(p) => <Select {...p} value={role} onChange={(e) => setRole(e.target.value as Role)}>{roles.map((r) => <option key={r} value={r}>{tr(r)}</option>)}</Select>}</Field>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t('cancel')}</Button>
          <Button loading={invite.isPending} onClick={submit}>{t('send')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
