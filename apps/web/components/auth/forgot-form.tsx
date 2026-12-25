'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { forgotPasswordSchema } from '@resort/shared';
import { Button } from '@/components/ui/button';
import { authApi } from '@/lib/api/hooks/auth';
import { useAuthErrors } from '@/lib/auth/use-auth-errors';
import { AuthField } from './auth-field';
import { FormBanner } from './form-banner';

export function ForgotForm() {
  const t = useTranslations('auth.forgot');
  const tf = useTranslations('auth.fieldErrors');
  const explain = useAuthErrors();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [banner, setBanner] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBanner(null);
    const parsed = forgotPasswordSchema.safeParse({ email });
    if (!parsed.success) return setError(tf('email'));
    setError(undefined);
    setBusy(true);
    try {
      await authApi.forgotPassword(parsed.data.email);
      setSentTo(parsed.data.email);
    } catch (e) {
      setBanner(explain(e).banner);
    } finally {
      setBusy(false);
    }
  }

  if (sentTo) {
    return (
      <div className="space-y-6">
        <h2 className="font-display text-display text-ink">{t('sentTitle')}</h2>
        <p className="text-body text-muted">{t('sentBody', { email: sentTo })}</p>
        <Button asChild variant="secondary" size="lg" className="w-full">
          <Link href="/login">{t('backToLogin')}</Link>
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
      <AuthField label={t('email')} type="email" autoComplete="email" inputMode="email" value={email} onValueChange={setEmail} error={error} autoFocus />
      <Button type="submit" size="lg" className="w-full" loading={busy}>
        {t('submit')}
      </Button>
      <Link href="/login" className="block text-center text-small text-accent-text hover:underline">
        {t('backToLogin')}
      </Link>
    </form>
  );
}
