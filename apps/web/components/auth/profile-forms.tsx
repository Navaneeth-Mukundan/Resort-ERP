'use client';

import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { Camera } from 'lucide-react';
import { changePasswordSchema, updateProfileSchema } from '@resort/shared';
import { Avatar } from '@/components/kit/avatar';
import { SegmentedControl } from '@/components/kit/segmented-control';
import { toast } from '@/components/kit/toast';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { authApi } from '@/lib/api/hooks/auth';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';
import { useAuthErrors } from '@/lib/auth/use-auth-errors';
import { LOCALE_COOKIE, localeNames, locales } from '@/lib/i18n/config';
import type { Locale } from '@/lib/i18n/config';
import { useTheme } from '@/lib/theme/theme-provider';
import type { Density, Theme } from '@/lib/theme/tokens';
import { useRoleName } from '@/lib/use-role-name';
import { AuthField } from './auth-field';
import { FormBanner } from './form-banner';

function useSessionOrThrow() {
  const s = useSession();
  if (!s.session) throw new Error('Profile needs a session');
  return { ...s, session: s.session };
}

export function ProfileDetails() {
  const t = useTranslations('profile');
  const roleName = useRoleName();
  const tf = useTranslations('auth.fieldErrors');
  const { session, update } = useSessionOrThrow();
  const explain = useAuthErrors();
  const message = useApiErrorMessage();
  const fileInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(session.user.name);
  const [phone, setPhone] = useState(session.user.phone ?? '');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    const parsed = updateProfileSchema.safeParse({ name, phone: phone.trim() === '' ? null : phone });
    if (!parsed.success) return setFields({ name: tf('name') });
    setFields({});
    setBusy(true);
    try {
      update(await authApi.updateProfile(parsed.data));
      toast({ title: t('saved'), tone: 'success' });
    } catch (e) {
      setFields(explain(e).fields);
      toast({ title: message(e), tone: 'danger' });
    } finally {
      setBusy(false);
    }
  }

  async function upload(file: File) {
    try {
      update(await authApi.uploadAvatar(file));
      toast({ title: t('photoSaved'), tone: 'success' });
    } catch (e) {
      toast({ title: message(e), tone: 'danger' });
    }
  }

  return (
    <Card>
      <CardTitle>{t('details')}</CardTitle>
      <form onSubmit={save} noValidate className="mt-6 space-y-6">
        <div className="flex items-center gap-4">
          <Avatar name={session.user.name} {...(session.user.avatarUrl ? { src: session.user.avatarUrl } : {})} size="lg" />
          <div className="space-y-1">
            <Button type="button" variant="secondary" size="sm" onClick={() => fileInput.current?.click()}>
              <Camera className="size-4" aria-hidden />
              {t('changePhoto')}
            </Button>
            <p className="text-caption text-faint">{t('photoHint')}</p>
            <input
              ref={fileInput}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              aria-label={t('changePhoto')}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void upload(file);
                e.target.value = '';
              }}
            />
          </div>
        </div>
        <div className="grid gap-6 sm:grid-cols-2">
          <AuthField label={t('name')} autoComplete="name" value={name} onValueChange={setName} error={fields.name} />
          <AuthField label={t('phone')} type="tel" autoComplete="tel" value={phone} onValueChange={setPhone} error={fields.phone} />
          <AuthField label={t('email')} value={session.user.email} onValueChange={() => undefined} readOnly hint={t('emailHint')} />
          <AuthField label={t('role')} value={roleName(session.role, session.roleName)} onValueChange={() => undefined} readOnly />
        </div>
        <Button type="submit" loading={busy}>
          {t('save')}
        </Button>
      </form>
    </Card>
  );
}

export function PreferencesCard() {
  const t = useTranslations('userMenu');
  const tp = useTranslations('profile');
  const router = useRouter();
  const locale = useLocale() as Locale;
  const { theme, setTheme, density, setDensity } = useTheme();
  const { update } = useSessionOrThrow();
  const message = useApiErrorMessage();

  /** Apply instantly, then remember it on the account so every device follows. */
  async function persist(change: { theme?: Theme; density?: Density; locale?: Locale }) {
    try {
      update(await authApi.updateProfile(change));
    } catch (e) {
      toast({ title: message(e), tone: 'danger' });
    }
  }

  return (
    <Card>
      <CardTitle>{tp('preferences')}</CardTitle>
      <div className="mt-6 grid gap-6 sm:grid-cols-3">
        <div className="space-y-2">
          <p className="text-caption text-muted">{t('language')}</p>
          <SegmentedControl<Locale>
            aria-label={t('language')}
            value={locale}
            onValueChange={(next) => {
              document.cookie = `${LOCALE_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
              void persist({ locale: next }).then(() => router.refresh());
            }}
            options={locales.map((l) => ({ value: l, label: localeNames[l] }))}
          />
        </div>
        <div className="space-y-2">
          <p className="text-caption text-muted">{t('theme')}</p>
          <SegmentedControl<Theme>
            aria-label={t('theme')}
            value={theme}
            onValueChange={(next) => {
              setTheme(next);
              void persist({ theme: next });
            }}
            options={[
              { value: 'light', label: t('themeLight') },
              { value: 'dark', label: t('themeDark') },
            ]}
          />
        </div>
        <div className="space-y-2">
          <p className="text-caption text-muted">{t('density')}</p>
          <SegmentedControl<Density>
            aria-label={t('density')}
            value={density}
            onValueChange={(next) => {
              setDensity(next);
              void persist({ density: next });
            }}
            options={[
              { value: 'comfortable', label: t('densityComfortable') },
              { value: 'compact', label: t('densityCompact') },
            ]}
          />
        </div>
      </div>
    </Card>
  );
}

export function PasswordCard() {
  const t = useTranslations('profile');
  const tf = useTranslations('auth.fieldErrors');
  const { start } = useSessionOrThrow();
  const explain = useAuthErrors();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBanner(null);
    const problems: Record<string, string> = {};
    if (!current) problems.currentPassword = tf('currentPassword');
    if (!changePasswordSchema.shape.newPassword.safeParse(next).success) problems.newPassword = tf('newPassword');
    else if (confirm !== next) problems.confirm = tf('mismatch');
    setFields(problems);
    if (Object.keys(problems).length > 0) return;
    setBusy(true);
    try {
      start(await authApi.changePassword({ currentPassword: current, newPassword: next }));
      setCurrent('');
      setNext('');
      setConfirm('');
      toast({ title: t('passwordChanged'), tone: 'success' });
    } catch (e) {
      const { fields: f, banner: b } = explain(e);
      setFields(f);
      setBanner(b);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardTitle>{t('password')}</CardTitle>
      <form onSubmit={submit} noValidate className="mt-6 max-w-md space-y-6">
        {banner ? <FormBanner>{banner}</FormBanner> : null}
        <AuthField label={t('currentPassword')} type="password" autoComplete="current-password" value={current} onValueChange={setCurrent} error={fields.currentPassword} />
        <AuthField label={t('newPassword')} type="password" autoComplete="new-password" value={next} onValueChange={setNext} error={fields.newPassword} hint={t('passwordHint')} />
        <AuthField label={t('confirmPassword')} type="password" autoComplete="new-password" value={confirm} onValueChange={setConfirm} error={fields.confirm} />
        <Button type="submit" loading={busy}>
          {t('changePassword')}
        </Button>
      </form>
    </Card>
  );
}

export function SessionsCard() {
  const t = useTranslations('profile');
  const { signOut } = useSession();
  return (
    <Card>
      <CardTitle>{t('sessions')}</CardTitle>
      <p className="mt-2 max-w-xl text-small text-muted">{t('sessionsBody')}</p>
      <div className="mt-6 flex flex-wrap gap-3">
        <Button variant="secondary" onClick={() => void signOut()}>
          {t('signOutHere')}
        </Button>
        <Button variant="danger" onClick={() => void signOut({ everywhere: true })}>
          {t('signOutEverywhere')}
        </Button>
      </div>
    </Card>
  );
}
