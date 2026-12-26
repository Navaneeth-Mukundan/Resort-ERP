'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Eye, Pencil, Plus, Trash2, UserPlus } from 'lucide-react';
import { createInviteSchema } from '@resort/shared';
import type { InviteRecord, MemberRecord, RoleRecord, RoleRef } from '@resort/shared';
import { useStamp } from '@/components/bookings/use-stamp';
import { Avatar } from '@/components/kit/avatar';
import { ConfirmDialog } from '@/components/kit/confirm-dialog';
import { ErrorState } from '@/components/kit/error-state';
import { PageHeader } from '@/components/kit/page-header';
import { toast } from '@/components/kit/toast';
import { Field } from '@/components/properties/wizard/field';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useCreateInvite, useRevokeInvite } from '@/lib/api/hooks/auth';
import { teamApi, useRoles, useTeam, useTeamMutation } from '@/lib/api/hooks/team';
import { isApiError } from '@/lib/api/errors';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';
import { useRoleName } from '@/lib/use-role-name';
import { RoleDialog } from './role-dialog';
import { RoleSelect } from './role-select';

/** Settings, Users and roles: who may open this property and as what, open invitations, and the roles of the organization. */
export function TeamSettings() {
  const t = useTranslations('settings.team');
  const { can } = useSession();
  const property = useCurrentProperty();
  const team = useTeam(property?.id ?? '');
  const roles = useRoles();
  const [inviting, setInviting] = useState(false);
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} actions={can('users.manage') ? <Button onClick={() => setInviting(true)}><UserPlus className="size-4" aria-hidden />{t('invite')}</Button> : null} />
      {team.isError || roles.isError ? (
        <ErrorState description={t('loadError')} action={<Button variant="secondary" onClick={() => { void team.refetch(); void roles.refetch(); }}>{t('retry')}</Button>} />
      ) : !team.data || !roles.data || !property ? <Skeleton className="h-96 w-full rounded-card" /> : (
        <div className="space-y-gutter">
          <Members propertyId={property.id} propertyName={property.name} rows={team.data.members} />
          {team.data.invites.length > 0 ? <Invites rows={team.data.invites} /> : null}
          <Roles rows={roles.data} />
        </div>
      )}
      {inviting && property ? <InviteDialog propertyId={property.id} propertyName={property.name} onClose={() => setInviting(false)} /> : null}
    </>
  );
}

function Members({ propertyId, propertyName, rows }: { propertyId: string; propertyName: string; rows: MemberRecord[] }) {
  const t = useTranslations('settings.team');
  const roleName = useRoleName();
  const stamp = useStamp();
  const message = useApiErrorMessage();
  const change = useTeamMutation(({ id, role }: { id: string; role: RoleRef }) => teamApi.changeMember(propertyId, id, role));
  const remove = useTeamMutation((id: string) => teamApi.removeMember(propertyId, id));
  const [removing, setRemoving] = useState<MemberRecord | null>(null);
  const failed = (e: unknown) => toast({ title: isApiError(e) && e.code === 'conflict' ? t('lastOwner') : message(e), tone: 'danger' });
  return (
    <Card>
      <CardTitle>{t('people', { count: rows.length })}</CardTitle>
      <ul className="mt-2 divide-y divide-default">
        {rows.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4">
            <Avatar name={m.name} {...(m.avatarUrl ? { src: m.avatarUrl } : {})} />
            <div className="min-w-48 flex-1">
              <p className="flex flex-wrap items-center gap-2 text-body-strong text-ink">
                {m.name}
                {m.isYou ? <Badge tone="accent">{t('you')}</Badge> : null}
                {m.propertyId === null ? <Badge>{t('allProperties')}</Badge> : null}
              </p>
              <p className="truncate text-small text-muted">{m.email}</p>
              <p className="text-caption text-faint">{m.lastLoginAt ? t('lastSeen', { at: stamp(m.lastLoginAt) }) : t('neverSeen')}</p>
            </div>
            {m.editable ? (
              <div className="flex w-full items-center gap-1 sm:w-auto">
                <RoleSelect
                  owner
                  aria-label={t('roleOf', { name: m.name })}
                  className="sm:w-52"
                  value={m.role}
                  disabled={change.isPending}
                  onChange={(role) => change.mutate({ id: m.id, role }, { onSuccess: () => toast({ title: t('changed', { name: m.name }), tone: 'success' }), onError: failed })}
                />
                <Button variant="ghost" size="icon" aria-label={t('remove', { name: m.name })} onClick={() => setRemoving(m)}><Trash2 className="size-4" aria-hidden /></Button>
              </div>
            ) : (
              <span className="text-small text-muted">{roleName(m.role, m.roleName)}</span>
            )}
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={t('removeTitle', { name: removing?.name ?? '' })}
        description={removing?.propertyId === null ? t('removeTextAll') : t('removeText', { property: propertyName })}
        confirmLabel={t('removeConfirm')}
        danger
        loading={remove.isPending}
        onConfirm={() =>
          removing &&
          remove.mutate(removing.id, {
            onSuccess: () => {
              toast({ title: t('removed', { name: removing.name }), tone: 'success' });
              setRemoving(null);
            },
            onError: failed,
          })
        }
      />
    </Card>
  );
}

function Invites({ rows }: { rows: InviteRecord[] }) {
  const t = useTranslations('settings.team');
  const roleName = useRoleName();
  const stamp = useStamp();
  const message = useApiErrorMessage();
  const canManage = useSession().can('users.manage');
  const revoke = useRevokeInvite();
  return (
    <Card>
      <CardTitle>{t('invitations')}</CardTitle>
      <ul className="mt-2 divide-y divide-default">
        {rows.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-4">
            <div className="min-w-48 flex-1">
              <p className="flex flex-wrap items-center gap-2 text-body-strong text-ink">
                <span className="min-w-0 break-words">{i.email}</span>
                {i.propertyId === null ? <Badge>{t('allProperties')}</Badge> : null}
              </p>
              <p className="text-caption text-faint">{t('expires', { at: stamp(i.expiresAt) })}</p>
            </div>
            <span className="text-small text-muted">{roleName(i.role, i.roleName)}</span>
            {canManage ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={revoke.isPending}
                aria-label={t('revokeFor', { email: i.email })}
                onClick={() => revoke.mutate(i.id, { onSuccess: () => toast({ title: t('revoked', { email: i.email }), tone: 'success' }), onError: (e) => toast({ title: message(e), tone: 'danger' }) })}
              >
                {t('revoke')}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function InviteDialog({ propertyId, propertyName, onClose }: { propertyId: string; propertyName: string; onClose: () => void }) {
  const t = useTranslations('settings.team.inviteDialog');
  const message = useApiErrorMessage();
  const canAll = useSession().can('org.manage');
  const invite = useCreateInvite();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<RoleRef>('front-office');
  const [everywhere, setEverywhere] = useState(false);
  const [bad, setBad] = useState(false);
  const submit = () => {
    const parsed = createInviteSchema.safeParse({ email, role, ...(everywhere ? {} : { propertyId }) });
    if (!parsed.success) return setBad(true);
    setBad(false);
    invite.mutate(parsed.data, {
      onSuccess: () => {
        toast({ title: t('sent', { email: parsed.data.email }), tone: 'success' });
        onClose();
      },
      onError: (e) => toast({ title: isApiError(e) && e.code === 'conflict' ? t('conflict') : message(e), tone: 'danger' }),
    });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>{t('title')}</DialogTitle>
        <DialogDescription>{t('text')}</DialogDescription>
        <form id="invite-form" noValidate className="mt-6 space-y-5" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <Field label={t('email')} invalid={bad}>{(p) => <Input {...p} type="email" dir="ltr" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
          <Field label={t('role')}>{(p) => <RoleSelect {...p} owner value={role} onChange={setRole} />}</Field>
          {canAll ? (
            <Field label={t('where')}>
              {(p) => (
                <Select {...p} value={everywhere ? 'all' : 'one'} onChange={(e) => setEverywhere(e.target.value === 'all')}>
                  <option value="one">{propertyName}</option>
                  <option value="all">{t('everywhere')}</option>
                </Select>
              )}
            </Field>
          ) : null}
        </form>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t('cancel')}</Button>
          <Button type="submit" form="invite-form" loading={invite.isPending}>{t('send')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Roles({ rows }: { rows: RoleRecord[] }) {
  const t = useTranslations('settings.team');
  const roleName = useRoleName();
  const message = useApiErrorMessage();
  const canEdit = useSession().can('org.manage');
  const [open, setOpen] = useState<RoleRecord | 'new' | null>(null);
  const [deleting, setDeleting] = useState<RoleRecord | null>(null);
  const remove = useTeamMutation((id: string) => teamApi.removeRole(id));
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <CardTitle>{t('roles')}</CardTitle>
          <p className="mt-1 text-small text-muted">{t('rolesText')}</p>
        </div>
        {canEdit ? <Button variant="secondary" size="sm" onClick={() => setOpen('new')}><Plus className="size-4" aria-hidden />{t('newRole')}</Button> : null}
      </div>
      <ul className="mt-3 divide-y divide-default">
        {rows.map((r) => {
          const name = roleName(r.id, r.name);
          const own = r.name !== null;
          return (
            <li key={r.id} className="flex items-center gap-2 py-3">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-body-strong text-ink">{name}{own ? <Badge tone="lavender">{t('custom')}</Badge> : null}</p>
                <p className="text-small text-muted">{t('roleUses', { permissions: r.permissions.length, uses: r.uses })}</p>
              </div>
              {own && canEdit ? (
                <>
                  <Button variant="ghost" size="icon" aria-label={t('editRole', { name })} onClick={() => setOpen(r)}><Pencil className="size-4" aria-hidden /></Button>
                  {r.uses === 0 ? <Button variant="ghost" size="icon" aria-label={t('deleteRole', { name })} onClick={() => setDeleting(r)}><Trash2 className="size-4" aria-hidden /></Button> : null}
                </>
              ) : (
                <Button variant="ghost" size="icon" aria-label={t('viewRole', { name })} onClick={() => setOpen(r)}><Eye className="size-4" aria-hidden /></Button>
              )}
            </li>
          );
        })}
      </ul>
      {open ? <RoleDialog role={open === 'new' ? null : open} readOnly={!canEdit || (open !== 'new' && open.name === null)} onClose={() => setOpen(null)} /> : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={t('deleteRoleTitle', { name: deleting?.name ?? '' })}
        description={t('deleteRoleText')}
        confirmLabel={t('deleteRoleConfirm')}
        danger
        loading={remove.isPending}
        onConfirm={() =>
          deleting &&
          remove.mutate(deleting.id, {
            onSuccess: () => {
              toast({ title: t('roleDeleted', { name: deleting.name ?? '' }), tone: 'success' });
              setDeleting(null);
            },
            onError: (e) => toast({ title: isApiError(e) && e.code === 'conflict' ? t('roleInUse') : message(e), tone: 'danger' }),
          })
        }
      />
    </Card>
  );
}
