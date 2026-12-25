import { Suspense } from 'react';
import { ForgotForm } from '@/components/auth/forgot-form';

export default function Page() {
  return (
    <Suspense>
      <ForgotForm />
    </Suspense>
  );
}
