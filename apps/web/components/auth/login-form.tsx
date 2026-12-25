'use client';

import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { loginSchema } from '@resort/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { authApi } from '@/lib/api/hooks/auth';
import { landingPath, safeNext, useSession } from '@/lib/auth/session';
import { useAuthErrors } from '@/lib/auth/use-auth-errors';
import { AuthField } from './auth-field';
import { FormBanner } from './form-banner';

export function LoginForm() {
  const t = useTranslations('auth.login');
  const tf = useTranslations('auth.fieldErrors');
  const router = useRouter();
  const next = safeNext(useSearchParams().get('next'));
  const { start, restore } = useSession();
  const explain = useAuthErrors();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Already signed in (valid refresh cookie)? Skip the form.
  useEffect(() => {
    void restore().then(async (ok) => {
      if (!ok) return;
      const me = await authApi.me().catch(() => null);
      router.replace(next ?? (me ? landingPath(me) : '/properties'));
    });
  }, [restore, router, next]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBanner(null);
    const parsed = loginSchema.safeParse({ email, password, remember });
    if (!parsed.success) {
      setFields(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), tf(String(i.path[0]) === 'email' ? 'email' : 'passwordRequired')])));
      return;
    }
    setFields({});
    setBusy(true);
    try {
      const result = await authApi.login(parsed.data);
      start(result);
      router.replace(next ?? landingPath(result));
    } catch (error) {
      const { fields: f, banner: b } = explain(error);
      setFields(f);
      setBanner(b);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-6">
      <header className="space-y-2">
        <h2 className="font-display text-display text-ink">{t('title')}</h2>
        <p className="text-body text-muted">{t('subtitle')}</p>
      </header>
      {banner ? <FormBanner>{banner}</FormBanner> : null}
      <AuthField label={t('email')} type="email" autoComplete="username" inputMode="email" value={email} onValueChange={setEmail} error={fields.email} autoFocus />
      <AuthField label={t('password')} type="password" autoComplete="current-password" value={password} onValueChange={setPassword} error={fields.password} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div className="flex items-center gap-2">
          <Checkbox id="remember" checked={remember} onCheckedChange={(v) => setRemember(v === true)} />
          <Label htmlFor="remember">{t('remember')}</Label>
        </div>
        <Link href="/forgot-password" className="text-small text-accent-text hover:underline">
          {t('forgot')}
        </Link>
      </div>
      <Button type="submit" size="lg" className="w-full" loading={busy}>
        {t('submit')}
      </Button>
    </form>
  );
}
