'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { BASE_PERMISSION, OWNER_ONLY, PERMISSION_GROUPS, customRoleSchema, groupPermissions } from '@resort/shared';
import type { CustomRoleInput, Permission, PermissionGroup, RoleRecord } from '@resort/shared';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { teamApi, useTeamMutation } from '@/lib/api/hooks/team';
import { isApiError } from '@/lib/api/errors';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useRoleName } from '@/lib/use-role-name';

/** Creates or changes a custom role, or shows what a role may do. */
export function RoleDialog({ role, readOnly, onClose }: { role: RoleRecord | null; readOnly: boolean; onClose: () => void }) {
  const t = useTranslations('settings.team.roleDialog');
  const tp = useTranslations('settings.team.permissions');
  const roleName = useRoleName();
  const message = useApiErrorMessage();
  const [name, setName] = useState(role?.name ?? '');
  const [held, setHeld] = useState<Set<Permission>>(new Set(role?.permissions ?? [BASE_PERMISSION]));
  const [problem, setProblem] = useState<'name' | 'taken' | null>(null);
  const save = useTeamMutation((input: CustomRoleInput) => (role ? teamApi.updateRole(role.id, input) : teamApi.createRole(input)));

  const set = (keys: readonly Permission[], on: boolean) => {
    const next = new Set(held);
    for (const k of keys) if (on) next.add(k); else if (k !== BASE_PERMISSION) next.delete(k);
    setHeld(next);
  };
  const submit = () => {
    const parsed = customRoleSchema.safeParse({ name, permissions: [...held] });
    if (!parsed.success) return setProblem('name');
    setProblem(null);
    save.mutate(parsed.data, {
      onSuccess: () => {
        toast({ title: t('saved', { name: parsed.data.name }), tone: 'success' });
        onClose();
      },
      onError: (e) => (isApiError(e) && e.fields && 'name' in e.fields ? setProblem('taken') : toast({ title: message(e), tone: 'danger' })),
    });
  };
  const ownerOnly = OWNER_ONLY.filter((p) => held.has(p));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogTitle>{readOnly && role ? roleName(role.id, role.name) : role ? t('edit') : t('new')}</DialogTitle>
        <DialogDescription>{readOnly ? t('viewText') : role && role.uses > 0 ? t('usedText', { count: role.uses }) : t('text')}</DialogDescription>
        <div className="mt-6 space-y-6">
          {readOnly ? null : (
            <Field label={t('name')} invalid={problem !== null}>{(p) => <Input {...p} value={name} maxLength={60} placeholder={t('namePlaceholder')} onChange={(e) => setName(e.target.value)} />}</Field>
          )}
          {problem === 'taken' ? <p role="alert" className="text-small text-danger">{t('taken')}</p> : null}
          {(Object.keys(PERMISSION_GROUPS) as PermissionGroup[]).map((group) => {
            const keys = groupPermissions(group);
            const count = keys.filter((k) => held.has(k)).length;
            return (
              <fieldset key={group} disabled={readOnly}>
                <legend className="sr-only">{t(`groups.${group}`)}</legend>
                <label className="flex items-center gap-3 rounded-panel bg-surface-2 px-4 py-2.5 text-body-strong text-ink">
                  <Checkbox checked={count === 0 ? false : count === keys.length ? true : 'indeterminate'} onCheckedChange={() => set(keys, count < keys.length)} aria-label={t('all', { group: t(`groups.${group}`) })} />
                  <span className="flex-1">{t(`groups.${group}`)}</span>
                  <span className="text-caption text-muted">{t('count', { count, total: keys.length })}</span>
                </label>
                <ul className="mt-2 grid gap-x-6 px-4 sm:grid-cols-2">
                  {keys.map((k) => (
                    <li key={k}>
                      <label className="flex items-start gap-3 py-1.5 text-small text-ink">
                        <Checkbox checked={held.has(k)} disabled={k === BASE_PERMISSION} onCheckedChange={(v) => set([k], v === true)} />
                        {tp(k as 'bookings.view')}
                      </label>
                    </li>
                  ))}
                </ul>
              </fieldset>
            );
          })}
          {ownerOnly.length > 0 ? <p className="text-small text-muted">{t('ownerOnly')}</p> : null}
        </div>
        <DialogFooter>
          {readOnly ? <Button variant="secondary" onClick={onClose}>{t('close')}</Button> : (
            <>
              <Button variant="ghost" onClick={onClose}>{t('cancel')}</Button>
              <Button loading={save.isPending} onClick={submit}>{t('save')}</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
