import { FolioPage } from '@/components/billing/folio-page';

export default async function Page({ params }: { params: Promise<{ folioId: string }> }) {
  const { folioId } = await params;
  return <FolioPage folioId={folioId} />;
}
