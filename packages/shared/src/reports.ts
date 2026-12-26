import { z } from 'zod';
import type { Permission } from './permissions';
import type { DateString } from './rates';

/**
 * Every report has the same shape: headline figures, one chart and tables. The API builds it once, the page and the Excel
 * and PDF files show it, so they can never disagree. The words are in report-text.ts.
 */
export const REPORT_GROUPS = ['operations', 'finance', 'people'] as const;
export type ReportGroup = (typeof REPORT_GROUPS)[number];
export const REPORT_IDS = ['occupancy', 'front-desk', 'guests', 'guest-registration', 'profit-loss', 'revenue', 'tax', 'payments', 'outstanding', 'expenses', 'staff'] as const;
export type ReportId = (typeof REPORT_IDS)[number];

/** `range`: what the page starts with. `month`: this month so far. `year`: the last twelve months. `ahead`: today and the next 60 days. */
export const REPORTS: Record<ReportId, { group: ReportGroup; permission: Permission; range: 'today' | 'month' | 'year' | 'ahead' }> = {
  occupancy: { group: 'operations', permission: 'reports.operational.view', range: 'month' },
  'front-desk': { group: 'operations', permission: 'reports.operational.view', range: 'today' },
  guests: { group: 'operations', permission: 'reports.operational.view', range: 'month' },
  'guest-registration': { group: 'operations', permission: 'guests.idDocuments.view', range: 'today' },
  'profit-loss': { group: 'finance', permission: 'reports.financial.view', range: 'month' },
  revenue: { group: 'finance', permission: 'reports.financial.view', range: 'month' },
  tax: { group: 'finance', permission: 'reports.financial.view', range: 'month' },
  payments: { group: 'finance', permission: 'reports.financial.view', range: 'month' },
  outstanding: { group: 'finance', permission: 'reports.financial.view', range: 'year' },
  expenses: { group: 'finance', permission: 'reports.financial.view', range: 'month' },
  staff: { group: 'people', permission: 'employees.view', range: 'ahead' },
};
export const MAX_REPORT_DAYS = 731;

/** Text, a number in the column's format, or a word from the word list written as `#code`. */
export type ReportCell = string | number | null;
export type ReportFormat = 'text' | 'day' | 'month' | 'money' | 'number' | 'percent' | 'country';

export interface ReportColumn {
  key: string;
  format: ReportFormat;
  /** A name instead of the word for `key`: a property. */
  label?: string;
}
export interface ReportTable {
  key: string;
  columns: ReportColumn[];
  rows: ReportCell[][];
  total?: ReportCell[];
  /** Rows that are a sum of the ones above. */
  strong?: number[];
}
export interface ReportFigure {
  key: string;
  format: ReportFormat;
  value: number;
}
export interface ReportChart {
  key: string;
  /** `line`: over time. `bars`: a few amounts, maybe next to a second one. `parts`: shares of a whole. */
  kind: 'line' | 'bars' | 'parts';
  format: ReportFormat;
  /** How the labels of the points are written. */
  labels: ReportFormat;
  points: { label: string; value: number; second?: number }[];
  /** Words for the two amounts of `bars`. */
  names?: [string, string];
}
export interface ReportData {
  id: ReportId;
  from: DateString;
  to: DateString;
  properties: { id: string; name: string }[];
  figures: ReportFigure[];
  chart: ReportChart;
  tables: ReportTable[];
  /** Words from the list of notes, shown below. */
  notes: string[];
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d, 'This is not a day');
export const reportQuerySchema = z
  .object({
    from: day,
    to: day,
    /** Empty: every property the caller may see this report for. */
    propertyId: z.union([z.literal(''), z.string().regex(/^[0-9a-f]{24}$/)]).default(''),
    /** Occupancy: one row per day or per month. */
    by: z.enum(['day', 'month']).default('day'),
  })
  .strict()
  .refine((q) => q.from <= q.to, { path: ['to'], message: 'This is before the first day' })
  .refine((q) => q.from > q.to || (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 < MAX_REPORT_DAYS, { path: ['to'], message: 'A report covers at most two years' });
export type ReportQuery = z.output<typeof reportQuerySchema>;
export const REPORT_FILES = ['xlsx', 'pdf'] as const;
export type ReportFile = (typeof REPORT_FILES)[number];

// ---------------------------------------------------------------------------
// Guest registration: the authority's format is not known yet, so the columns are a template
// ---------------------------------------------------------------------------

export const REGISTRATION_FIELDS = {
  full_name: 'text', first_name: 'text', last_name: 'text', nationality: 'country', id_type: 'text', id_number: 'text', id_expiry: 'day', date_of_birth: 'day', phone: 'text', email: 'text', address: 'text', company: 'text',
  property: 'text', unit: 'text', booking: 'text', arrival: 'day', departure: 'day', nights: 'number', checked_in: 'text',
} as const satisfies Record<string, ReportFormat>;
export type RegistrationField = keyof typeof REGISTRATION_FIELDS;
export const DEFAULT_REGISTRATION_COLUMNS: readonly RegistrationField[] = ['full_name', 'nationality', 'id_type', 'id_number', 'id_expiry', 'date_of_birth', 'phone', 'unit', 'arrival', 'departure'];
export const registrationTemplateSchema = z
  .object({ columns: z.array(z.enum(Object.keys(REGISTRATION_FIELDS) as [RegistrationField, ...RegistrationField[]])).min(1).refine((c) => new Set(c).size === c.length, 'A column is listed twice') })
  .strict();
export type RegistrationTemplate = z.output<typeof registrationTemplateSchema>;
