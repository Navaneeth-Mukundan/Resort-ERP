import { notFound } from 'next/navigation';
import { REPORT_IDS } from '@resort/shared';
import { ReportPage } from '@/components/reports/report-page';

export default async function Page({ params }: { params: Promise<{ reportId: string }> }) {
  const { reportId } = await params;
  const id = REPORT_IDS.find((x) => x === reportId);
  if (!id) notFound();
  return <ReportPage key={id} id={id} />;
}
