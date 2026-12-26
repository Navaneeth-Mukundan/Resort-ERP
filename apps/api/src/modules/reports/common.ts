import type { Types } from 'mongoose';
import type { BusinessDay, DateString, ReportCell, ReportChart, ReportColumn, ReportData, ReportFormat, ReportTable } from '@resort/shared';

export interface ReportProperty {
  propertyId: Types.ObjectId;
  orgId: Types.ObjectId;
  name: string;
  timezone: string;
  trn: string;
  day: BusinessDay;
}
export interface ReportRequest {
  properties: ReportProperty[];
  from: DateString;
  to: DateString;
  by: 'day' | 'month';
  /** The caller may see money at all of these properties. */
  money: boolean;
  /** The caller may see the documents of the staff at all of them. */
  documents: boolean;
}
export type ReportBody = Pick<ReportData, 'figures' | 'chart' | 'tables' | 'notes'>;

/** Columns written as `key:format`, with `+` when the total row adds them up. */
export const columns = (...list: string[]): ReportColumn[] => list.map((c) => { const [key, format] = c.replace('+', '').split(':') as [string, ReportFormat | undefined]; return { key, format: format ?? 'text' }; });

/** A table whose last line adds up the columns marked with `+` in `spec`. */
export function table(key: string, spec: string[], rows: ReportCell[][]): ReportTable {
  const summed = spec.map((c) => c.endsWith('+'));
  if (!summed.some(Boolean) || rows.length === 0) return { key, columns: columns(...spec), rows };
  return { key, columns: columns(...spec), rows, total: spec.map((_, i) => (i === 0 ? '#total' : summed[i] ? rows.reduce((s, r) => s + (typeof r[i] === 'number' ? (r[i] as number) : 0), 0) : null)) };
}

export const add = <K>(map: Map<K, number>, key: K, n: number): void => void map.set(key, (map.get(key) ?? 0) + n);
export const sum = <T>(rows: readonly T[], of: (row: T) => number): number => rows.reduce((s, r) => s + of(r), 0);
export const share = (n: number, all: number): number | null => (all > 0 ? n / all : null);
export const byLargest = (map: Map<string, number>): [string, number][] => [...map].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

/** Shares of a whole: the largest five and the rest together, one colour each. Nothing below zero can be a share. */
export function parts(key: string, format: ReportFormat, labels: ReportFormat, values: Map<string, number>): ReportChart {
  const all = byLargest(values).filter(([, n]) => n > 0);
  const [first, rest] = [all.slice(0, 5), all.slice(5)];
  return { key, kind: 'parts', format, labels, points: [...first, ...(rest.length > 0 ? [['#others', sum(rest, ([, n]) => n)] as [string, number]] : [])].map(([label, value]) => ({ label, value })) };
}
/** Whole months are easier to read than more than about three months of days. */
export const MANY_DAYS = 93;
