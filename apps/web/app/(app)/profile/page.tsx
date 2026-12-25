import { getTranslations } from 'next-intl/server';
import { PasswordCard, PreferencesCard, ProfileDetails, SessionsCard } from '@/components/auth/profile-forms';
import { PageHeader } from '@/components/kit/page-header';

export default async function ProfilePage() {
  const t = await getTranslations('profile');
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <div className="grid max-w-3xl grid-cols-1 gap-gutter">
        <ProfileDetails />
        <PreferencesCard />
        <PasswordCard />
        <SessionsCard />
      </div>
    </>
  );
}
