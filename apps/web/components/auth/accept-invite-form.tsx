'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { passwordSchema } from '@resort/shared';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { authApi } from '@/lib/api/hooks/auth';
import { landingPath, useSession } from '@/lib/auth/session';
import { useAuthErrors } from '@/lib/auth/use-auth-errors';
import { useRoleName } from '@/lib/use-role-name';
import { AuthField } from './auth-field';
import { FormBanner } from './form-banner';

export function AcceptInviteForm() {
  const t = useTranslations('auth.invite');
  const tf = useTranslations('auth.fieldErrors');
  const roleName = useRoleName();
  const token = useSearchParams().get('token') ?? '';
  const router = useRouter();
  const { start } = useSession();
  const explain = useAuthErrors();

  const preview = useQuery({
    queryKey: ['invite-preview', token],
    queryFn: () => authApi.invitePreview(token),
    enabled: token.length > 0,
    retry: false,
  });

  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!token || preview.isError) {
    return (
      <div className="space-y-6">
        <h2 className="font-display text-display text-ink">{t('invalidTitle')}</h2>
        <p className="text-body text-muted">{t('invalidBody')}</p>
        <Button asChild variant="secondary" size="lg" className="w-full">
          <Link href="/login">{t('toLogin')}</Link>
        </Button>
      </div>
    );
  }
  if (!preview.data) return <Skeleton className="h-64 w-full" />;
  const invite = preview.data;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBanner(null);
    const next: Record<string, string> = {};
    if (!invite.existingUser) {
      if (!name.trim()) next.name = tf('name');
      if (!passwordSchema.safeParse(password).success) next.password = tf('password');
    }
    setFields(next);
    if (Object.keys(next).length > 0) return;
    setBusy(true);
    try {
      const result = await authApi.acceptInvite({ token, ...(invite.existingUser ? {} : { name: name.trim(), password }) });
      if (result.session) {
        start(result.session);
        router.replace(landingPath(result.session));
      } else {
        setAccepted(true);
        setBusy(false);
      }
    } catch (e) {
      const { fields: f, banner: b } = explain(e);
      setFields(f);
      setBanner(b);
      setBusy(false);
    }
  }

  if (accepted) {
    return (
      <div className="space-y-6">
        <h2 className="font-display text-display text-ink">{t('acceptedTitle')}</h2>
        <p className="text-body text-muted">{t('acceptedBody', { org: invite.orgName })}</p>
        <Button asChild size="lg" className="w-full">
          <Link href="/login">{t('toLogin')}</Link>
        </Button>
      </div>
    );
  }
  return (
    <form onSubmit={submit} noValidate className="space-y-6">
      <header className="space-y-2">
        <h2 className="font-display text-display text-ink">{t('title')}</h2>
        <p className="text-body text-muted">{t('subtitle', { org: invite.orgName, role: roleName(invite.role, invite.roleName) })}</p>
        <p className="text-small text-faint">{invite.email}</p>
      </header>
      {banner ? <FormBanner>{banner}</FormBanner> : null}
      {invite.existingUser ? (
        <p className="text-body text-muted">{t('existing')}</p>
      ) : (
        <>
          <AuthField label={t('name')} autoComplete="name" value={name} onValueChange={setName} error={fields.name} autoFocus />
          <AuthField label={t('password')} type="password" autoComplete="new-password" value={password} onValueChange={setPassword} error={fields.password} hint={t('hint')} />
        </>
      )}
      <Button type="submit" size="lg" className="w-full" loading={busy}>
        {invite.existingUser ? t('accept') : t('create')}
      </Button>
    </form>
  );
}
