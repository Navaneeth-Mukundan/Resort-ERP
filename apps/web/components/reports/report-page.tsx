'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ArrowLeft, Columns3, FileSpreadsheet, FileText } from 'lucide-react';
import { REPORTS, addDays, addMonths, daysBetween } from '@resort/shared';
import type { ReportFile, ReportId, ReportQuery } from '@resort/shared';
import { DateRangePicker } from '@/components/kit/date-range-picker';
import { ErrorState } from '@/components/kit/error-state';
import { PageHeader } from '@/components/kit/page-header';
import { SegmentedControl } from '@/components/kit/segmented-control';
import { StatCard } from '@/components/kit/stat-card';
import { toast } from '@/components/kit/toast';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useToday } from '@/lib/api/hooks/night-audit';
import { useRegistrationTemplate, useReport, useReportFile } from '@/lib/api/hooks/reports';
import { useApiErrorMessage } from '@/lib/api/use-api-error-message';
import { useSession } from '@/lib/auth/session';
import { isDay } from '@/lib/dates';
import { propertyPath } from '@/lib/shell/paths';
import { useShellProperties } from '@/lib/shell/use-shell-properties';
import { cn } from '@/lib/utils';
import { ReportChartCard, ReportTableCard } from './report-parts';
import { TemplateDialog } from './template-dialog';
import { useReportText } from './use-report-text';

const startRange = (kind: (typeof REPORTS)[ReportId]['range'], today: string): { from: string; to: string } => {
  if (kind === 'month') return { from: `${today.slice(0, 7)}-01`, to: today };
  if (kind === 'year') return { from: addDays(addMonths(today, -12), 1), to: today };
  return { from: today, to: kind === 'ahead' ? addDays(today, 60) : today };
};

/** One report: the filters (kept in the address, so a report can be shared or reloaded), figures, chart, tables and files. */
export function ReportPage({ id }: { id: ReportId }) {
  const t = useTranslations('reports');
  const { word, cell } = useReportText();
  const message = useApiErrorMessage();
  const { can } = useSession();
  const today = useToday();
  const property = useCurrentProperty();
  const { open } = useShellProperties();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [editing, setEditing] = useState(false);

  const [from, to] = [params.get('from') ?? '', params.get('to') ?? ''];
  const range = isDay(from) && isDay(to) && from <= to ? { from, to } : startRange(REPORTS[id].range, today);
  const chosen = params.get('property') ?? '';
  const propertyId = chosen === 'all' ? '' : (open.find((p) => p.id === chosen)?.id ?? property?.id ?? '');
  const by = params.get('by') === 'month' || params.get('by') === 'day' ? (params.get('by') as 'day' | 'month') : daysBetween(range.from, range.to) > 92 ? 'month' : 'day';
  const query: ReportQuery = { ...range, propertyId, by };
  const set = (change: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(change)) next.set(k, v);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };

  const report = useReport(id, query);
  const file = useReportFile(id, query);
  const save = (format: ReportFile) => file.mutate(format, { onSuccess: () => toast({ title: t('exported'), tone: 'success' }), onError: (e) => toast({ title: message(e), tone: 'danger' }) });
  const r = report.data;
  return (
    <>
      <Link href={propertyPath(property?.slug ?? '', 'reports')} className="mb-4 inline-flex items-center gap-2 text-small text-muted hover:text-ink"><ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />{t('back')}</Link>
      <PageHeader
        title={word('titles', id)}
        description={t(`about.${id}`)}
        actions={
          <>
            {id === 'guest-registration' && can('settings.manage') ? <Button variant="ghost" onClick={() => setEditing(true)}><Columns3 className="size-4" aria-hidden />{t('columns')}</Button> : null}
            {(['xlsx', 'pdf'] as const).map((format) => (
              <Button key={format} variant="outline" loading={file.isPending && file.variables === format} disabled={!r || file.isPending} onClick={() => save(format)}>
                {format === 'pdf' ? <FileText className="size-4" aria-hidden /> : <FileSpreadsheet className="size-4" aria-hidden />}
                {t(`files.${format}`)}
              </Button>
            ))}
          </>
        }
      />
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <DateRangePicker value={range} onChange={({ from, to }) => set({ from, to })} />
        {open.length > 1 ? (
          <Select aria-label={t('property')} className="w-auto" value={propertyId || 'all'} onChange={(e) => set({ property: e.target.value })}>
            <option value="all">{t('allProperties')}</option>
            {open.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        ) : null}
        {id === 'occupancy' ? <SegmentedControl aria-label={t('by.label')} value={by} onValueChange={(x) => set({ by: x })} options={[{ value: 'day', label: t('by.day') }, { value: 'month', label: t('by.month') }]} /> : null}
      </div>
      {report.isError ? (
        <ErrorState description={message(report.error)} action={<Button variant="secondary" onClick={() => void report.refetch()}>{t('retry')}</Button>} />
      ) : !r ? (
        <div className="space-y-gutter"><div className="grid gap-gutter sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-32 rounded-card" />)}</div><Skeleton className="h-96 rounded-card" /></div>
      ) : (
        <div className={cn('space-y-gutter transition-opacity', report.isPlaceholderData && 'opacity-60')} aria-busy={report.isPlaceholderData}>
          <div className={cn('grid gap-gutter sm:grid-cols-2', r.figures.length === 3 ? 'xl:grid-cols-3' : r.figures.length > 3 && 'xl:grid-cols-4')}>
            {r.figures.map((f) => <StatCard key={f.key} label={word('figures', f.key)} value={f.format === 'money' ? t('money', { amount: cell(f.value, 'money') }) : cell(f.value, f.format)} />)}
          </div>
          <ReportChartCard key={`${r.id}-${r.from}-${r.to}-${r.chart.points.length}`} chart={r.chart} />
          {r.tables.map((table) => <ReportTableCard key={table.key} table={table} />)}
          {r.notes.length > 0 ? <ul className="space-y-1 text-small text-muted">{r.notes.map((n) => <li key={n}>{word('notes', n)}</li>)}</ul> : null}
        </div>
      )}
      {editing ? <Editor onClose={() => setEditing(false)} /> : null}
    </>
  );
}

function Editor({ onClose }: { onClose: () => void }) {
  const template = useRegistrationTemplate().data;
  return template ? <TemplateDialog saved={template.columns} onClose={onClose} /> : null;
}
