import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ImportKind, ImportOutcome, ImportSheet, RunImportInput } from '@resort/shared';
import { api } from '../client';
import { unitsApi } from './units';

/** Units came first and have their own endpoints; here they look like the others. */
export type DataKind = ImportKind | 'units';
/** Thousands of rows take longer than an ordinary request. */
const LONG = 10 * 60_000;
const base = (propertyId: string, kind: ImportKind) => `/api/v1/properties/${propertyId}/imports/${kind}`;

export const importsApi = {
  template: (propertyId: string, kind: DataKind) => (kind === 'units' ? unitsApi.importTemplate(propertyId) : api.get<{ filename: string; contentType: string; base64: string }>(`${base(propertyId, kind)}/template`)),
  parse: async (propertyId: string, kind: DataKind, file: File): Promise<ImportSheet> => {
    if (kind === 'units') {
      const sheet = await unitsApi.importParse(propertyId, file);
      return { ...sheet, suggested: sheet.suggested as Record<string, number> };
    }
    const form = new FormData();
    form.append('file', file);
    return api.post<ImportSheet>(`${base(propertyId, kind)}/parse`, { body: form });
  },
  run: async (propertyId: string, kind: DataKind, input: RunImportInput): Promise<ImportOutcome> => {
    if (kind !== 'units') return api.post<ImportOutcome>(base(propertyId, kind), { body: input, timeoutMs: LONG });
    const { createMissing, ...rest } = input;
    const { createdTypes, rows, ...result } = await unitsApi.importRun(propertyId, { ...rest, createMissingTypes: createMissing ?? false });
    return { ...result, created: createdTypes, rows: rows.map(({ type, ...r }) => ({ ...r, detail: type })) };
  },
  /** Everything of the organization as one workbook. */
  exportAll: () => api.file('/api/v1/export', { timeoutMs: LONG }),
};

/** An import can touch guests, bookings, reports and lists of choices alike, so everything is read again. */
export function useImportMutation<TInput, TResult>(fn: (input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => queryClient.invalidateQueries() });
}
