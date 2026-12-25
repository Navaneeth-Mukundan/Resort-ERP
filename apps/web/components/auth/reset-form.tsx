'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { passwordSchema } from '@resort/shared';
import { Button } from '@/components/ui/button';
import { authApi } from '@/lib/api/hooks/auth';
import { useAuthErrors } from '@/lib/auth/use-auth-errors';
import { AuthField } from './auth-field';
import { FormBanner } from './form-banner';

export function ResetForm() {
  const t = useTranslations('auth.reset');
  const tf = useTranslations('auth.fieldErrors');
  const token = useSearchParams().get('token') ?? '';
  const explain = useAuthErrors();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBanner(null);
    const next: Record<string, string> = {};
    if (!passwordSchema.safeParse(password).success) next.password = tf('password');
    else if (confirm !== password) next.confirm = tf('mismatch');
    setFields(next);
    if (Object.keys(next).length > 0) return;
    setBusy(true);
    try {
      await authApi.resetPassword({ token, password });
      setDone(true);
    } catch (e) {
      const { fields: f, banner: b } = explain(e);
      setFields(f);
      setBanner(f.token ?? b);
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="space-y-6">
        <h2 className="font-display text-display text-ink">{t('doneTitle')}</h2>
        <p className="text-body text-muted">{t('doneBody')}</p>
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
        <p className="text-body text-muted">{t('subtitle')}</p>
      </header>
      {banner ? <FormBanner>{banner}</FormBanner> : null}
      <AuthField label={t('password')} type="password" autoComplete="new-password" value={password} onValueChange={setPassword} error={fields.password} hint={t('hint')} autoFocus />
      <AuthField label={t('confirm')} type="password" autoComplete="new-password" value={confirm} onValueChange={setConfirm} error={fields.confirm} />
      <Button type="submit" size="lg" className="w-full" loading={busy}>
        {t('submit')}
      </Button>
    </form>
  );
}
