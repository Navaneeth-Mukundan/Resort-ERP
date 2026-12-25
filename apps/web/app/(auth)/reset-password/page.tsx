import { Suspense } from 'react';
import { ResetForm } from '@/components/auth/reset-form';

export default function Page() {
  return (
    <Suspense>
      <ResetForm />
    </Suspense>
  );
}
