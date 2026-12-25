import Link from 'next/link';
import { PRODUCT_NAME } from '@resort/shared';
import { PageHeader } from '@/components/kit/page-header';

export default function HomePage() {
  return (
    <main className="mx-auto max-w-content p-page">
      <PageHeader
        title={PRODUCT_NAME}
        description="Foundation ready. The app shell arrives in step 3."
        actions={
          <Link className="text-primary underline underline-offset-4" href="/dev/kit">
            Open the design kit gallery
          </Link>
        }
      />
    </main>
  );
}
