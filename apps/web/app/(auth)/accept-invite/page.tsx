import { Suspense } from 'react';
import { AcceptInviteForm } from '@/components/auth/accept-invite-form';

export default function Page() {
  return (
    <Suspense>
      <AcceptInviteForm />
    </Suspense>
  );
}
