'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { ROLES, canGrantRole, createInviteSchema } from '@resort/shared';
import type { PropertyRecord, Role } from '@resort/shared';
import { toast } from '@/components/kit/toast';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { useCreateInvite } from '@/lib/api/hooks/auth';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';
import { Field } from './field';

export function StaffStep({ property }: { property: PropertyRecord }) {
  const t = useTranslations('properties.wizard.staff');
  const tr = useTranslations('roles');
  const message = useApiErrorMessage();
  const { session } = useSession();
  const invite = useCreateInvite();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('front-office');
  const [bad, setBad] = useState(false);
  const [sent, setSent] = useState<{ email: string; role: Role }[]>([]);

  // Only offer roles the signed-in user may hand out, and never owner: owners are created by the organization.
  const roles = ROLES.filter((r) => r !== 'owner' && session && canGrantRole([session.role], r));

  function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = createInviteSchema.safeParse({ email, role, propertyId: property.id });
    if (!parsed.success) return setBad(true);
    setBad(false);
    invite.mutate(parsed.data, {
      onSuccess: () => {
        setSent((list) => [...list, { email: parsed.data.email, role: parsed.data.role }]);
        setEmail('');
        toast({ title: t('sent', { email: parsed.data.email }), tone: 'success' });
      },
      onError: (e) => {
        setBad(true);
        toast({ title: message(e), tone: 'danger' });
      },
    });
  }

  return (
    <div className="space-y-8">
      <p className="text-body text-muted">{t('text')}</p>
      <form onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
        <Field label={t('email')} invalid={bad}>
          {(p) => <Input {...p} type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />}
        </Field>
        <Field label={t('role')} hint={t('scope')}>
          {(p) => (
            <Select {...p} value={role} onChange={(e) => setRole(e.target.value as Role)}>
              {roles.map((r) => (
                <option key={r} value={r}>{tr(r)}</option>
              ))}
            </Select>
          )}
        </Field>
        <div className="sm:col-span-2">
          <Button type="submit" variant="outline" loading={invite.isPending}>
            {invite.isPending ? t('sending') : t('send')}
          </Button>
        </div>
      </form>
      <section aria-label={t('listTitle')}>
        <h3 className="mb-3 text-h2 text-ink">{t('listTitle')}</h3>
        {sent.length === 0 ? (
          <p className="text-small text-muted">{t('emptyList')}</p>
        ) : (
          <ul className="space-y-2">
            {sent.map((s) => (
              <li key={s.email} className="flex items-center justify-between gap-4 rounded-panel bg-surface-2 px-4 py-3 text-small">
                <span dir="ltr" className="truncate text-ink">{s.email}</span>
                <span className="text-muted">{tr(s.role)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
