import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { RegistrationTemplate, ReportData, ReportFile, ReportId, ReportQuery } from '@resort/shared';
import { api } from '../client';
import { queryKeys } from '../query-keys';

const base = '/api/v1/reports';
const TEMPLATE = `${base}/guest-registration/template`;
/** Two years over all the properties take a moment. */
const SLOW = 90_000;
const query = (q: ReportQuery) => ({ ...q, propertyId: q.propertyId || undefined });

export function useReport(id: ReportId, q: ReportQuery) {
  return useQuery({ queryKey: queryKeys.reports.one(id, q), queryFn: ({ signal }) => api.get<ReportData>(`${base}/${id}`, { query: query(q), signal, timeoutMs: SLOW }), placeholderData: keepPreviousData });
}

/** Asks for the file and saves it. The server writes down who exported what. */
export function useReportFile(id: ReportId, q: ReportQuery) {
  return useMutation({
    mutationFn: async (format: ReportFile) => {
      const url = URL.createObjectURL(await api.file(`${base}/${id}/export`, { query: { ...query(q), format }, timeoutMs: SLOW }));
      const link = Object.assign(document.createElement('a'), { href: url, download: `${id}-${q.from}-${q.to}.${format}` });
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    },
  });
}

export function useRegistrationTemplate() {
  return useQuery({ queryKey: queryKeys.reports.template, queryFn: () => api.get<RegistrationTemplate>(TEMPLATE) });
}
export function useSaveRegistrationTemplate() {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: (input: RegistrationTemplate) => api.put<RegistrationTemplate>(TEMPLATE, { body: input }), onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.reports.all }) });
}
