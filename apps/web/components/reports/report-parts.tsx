'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { ChartColumn } from 'lucide-react';
import type { ReportCell, ReportChart, ReportTable } from '@resort/shared';
import { HatchedBarChart } from '@/components/kit/bar-chart-hatched';
import { ChartCard } from '@/components/kit/chart-card';
import { DonutChart } from '@/components/kit/donut-chart';
import { EmptyState } from '@/components/kit/empty-state';
import { TrendChart } from '@/components/kit/trend-chart';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { isNumeric, useReportText } from './use-report-text';

export function ReportChartCard({ chart }: { chart: ReportChart }) {
  const t = useTranslations('reports');
  const { word, cell, label, short } = useReportText();
  const { format, points } = chart;
  const title = word('charts', chart.key);
  const total = points.reduce((n, p) => n + p.value, 0);
  const empty = points.every((p) => p.value === 0 && !p.second);
  const data = points.map((p) => ({ label: label(p.label, chart.labels), value: p.value, ...(chart.names ? { second: p.second ?? 0 } : {}) }));
  return (
    <ChartCard title={title} chartClassName={empty ? '' : 'h-72'}>
      {empty ? (
        <EmptyState icon={ChartColumn} title={t('empty')} className="py-6" />
      ) : chart.kind === 'line' ? (
        <TrendChart data={data} formatValue={(v) => short(v, format)} max={format === 'percent' ? 1 : 0} label={t('chartLabel', { title, total: cell(format === 'percent' ? total / points.length : total, format), first: data[0]!.label, last: data.at(-1)!.label, kind: format })} />
      ) : chart.kind === 'parts' ? (
        <DonutChart data={data.map(({ label: name, value }) => ({ name, value }))} center={<span className="font-display text-kpi-sm tabular-nums text-ink">{short(total, format)}</span>} />
      ) : (
        <HatchedBarChart data={data} formatValue={(v) => short(v, format)} {...(chart.names ? { names: { value: cell(chart.names[0], 'text'), second: cell(chart.names[1], 'text') } } : { defaultActive: points.reduce((best, p, i) => (p.value > points[best]!.value ? i : best), 0) })} />
      )}
    </ChartCard>
  );
}

/** The page shows this many lines until asked for the rest. The files always have all of them. */
const FIRST_ROWS = 100;

export function ReportTableCard({ table }: { table: ReportTable }) {
  const t = useTranslations('reports');
  const { word, cell, header } = useReportText();
  const [all, setAll] = useState(false);
  const { columns, rows, total, strong } = table;
  const shown = all ? rows : rows.slice(0, FIRST_ROWS);
  const line = (cells: ReportCell[], key: string, bold: boolean) => (
    <tr key={key} className={cn('border-t border-default', bold && 'text-body-strong')}>
      {cells.map((value, i) => {
        const { format } = columns[i]!;
        const words = typeof value === 'string' && value.startsWith('#') && isNumeric(format);
        return <td key={columns[i]!.key} className={cn('py-3 pe-6 align-top last:pe-0', isNumeric(format) ? 'text-end tabular-nums' : 'min-w-28', format === 'day' && 'whitespace-nowrap tabular-nums', words ? 'text-muted' : 'text-ink')}><bdi>{cell(value, format)}</bdi></td>;
      })}
    </tr>
  );
  return (
    <Card>
      <CardTitle>{word('tables', table.key)}</CardTitle>
      {rows.length === 0 ? (
        <p className="mt-3 text-small text-muted">{t('empty')}</p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-small">
            <thead>
              <tr>{columns.map((c) => <th key={c.key} scope="col" className={cn('whitespace-nowrap pb-3 pe-6 text-caption font-normal text-muted last:pe-0', isNumeric(c.format) ? 'text-end' : 'text-start')}>{header(c)}</th>)}</tr>
            </thead>
            <tbody>
              {shown.map((cells, i) => line(cells, String(i), strong?.includes(i) ?? false))}
              {total ? line(total, 'total', true) : null}
            </tbody>
          </table>
        </div>
      )}
      {shown.length < rows.length ? (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button variant="secondary" size="sm" onClick={() => setAll(true)}>{t('showAll', { count: rows.length })}</Button>
          <p className="text-caption text-muted">{t('firstRows', { count: FIRST_ROWS })}</p>
        </div>
      ) : null}
    </Card>
  );
}
