import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type {
  CashReport,
  CreateFolioInput,
  CreditNoteInput,
  FolioListItem,
  FolioRecord,
  InvoiceRecord,
  InvoiceSummary,
  OutstandingReport,
  PaymentListItem,
  RecordPaymentsInput,
  RefundInput,
  SignedFileUrl,
  UpdateFolioInput,
} from '@resort/shared';
import { api } from '../client';
import { listQuery } from '../list-params';
import type { ListParams } from '../list-params';
import { queryKeys } from '../query-keys';

const base = (propertyId: string) => `/api/v1/properties/${propertyId}`;

export interface FolioListParams extends ListParams {
  view: string;
}
export interface PaymentListParams extends ListParams {
  from: string;
  to: string;
  method: string;
  kind: string;
}

export const billingApi = {
  createFolio: (propertyId: string, input: CreateFolioInput) => api.post<FolioRecord>(`${base(propertyId)}/folios`, { body: input }),
  updateFolio: (propertyId: string, id: string, input: UpdateFolioInput) => api.patch<FolioRecord>(`${base(propertyId)}/folios/${id}`, { body: input }),
  pay: (propertyId: string, id: string, input: RecordPaymentsInput) => api.post<FolioRecord>(`${base(propertyId)}/folios/${id}/payments`, { body: input }),
  refund: (propertyId: string, id: string, input: RefundInput) => api.post<FolioRecord>(`${base(propertyId)}/folios/${id}/refunds`, { body: input }),
  issueInvoice: (propertyId: string, id: string) => api.post<InvoiceRecord>(`${base(propertyId)}/folios/${id}/invoice`),
  credit: (propertyId: string, id: string, input: CreditNoteInput) => api.post<InvoiceRecord>(`${base(propertyId)}/invoices/${id}/credit-notes`, { body: input }),
  email: (propertyId: string, id: string, to: string) => api.post<InvoiceRecord>(`${base(propertyId)}/invoices/${id}/email`, { body: { to } }),
  pdfUrl: (propertyId: string, id: string) => api.get<SignedFileUrl>(`${base(propertyId)}/invoices/${id}/pdf-url`),
};

export function useFolios(propertyId: string, params: FolioListParams) {
  return useQuery({
    queryKey: queryKeys.billing.list(propertyId, 'folios', params),
    queryFn: ({ signal }) => api.list<FolioListItem>(`${base(propertyId)}/folios`, { query: { ...listQuery(params), view: params.view }, signal }),
    enabled: Boolean(propertyId),
    placeholderData: keepPreviousData,
  });
}
export function useInvoices(propertyId: string, params: ListParams) {
  return useQuery({
    queryKey: queryKeys.billing.list(propertyId, 'invoices', params),
    queryFn: ({ signal }) => api.list<InvoiceSummary>(`${base(propertyId)}/invoices`, { query: listQuery(params), signal }),
    enabled: Boolean(propertyId),
    placeholderData: keepPreviousData,
  });
}
export function usePayments(propertyId: string, params: PaymentListParams) {
  return useQuery({
    queryKey: queryKeys.billing.list(propertyId, 'payments', params),
    queryFn: ({ signal }) => api.list<PaymentListItem>(`${base(propertyId)}/payments`, { query: { ...listQuery(params), from: params.from || undefined, to: params.to || undefined, method: params.method || undefined, kind: params.kind || undefined }, signal }),
    enabled: Boolean(propertyId),
    placeholderData: keepPreviousData,
  });
}
export function useFolio(propertyId: string, id: string) {
  return useQuery({ queryKey: queryKeys.billing.folio(propertyId, id), queryFn: () => api.get<FolioRecord>(`${base(propertyId)}/folios/${id}`), enabled: Boolean(propertyId && id) });
}
export function useInvoice(propertyId: string, id: string) {
  return useQuery({ queryKey: queryKeys.billing.invoice(propertyId, id), queryFn: () => api.get<InvoiceRecord>(`${base(propertyId)}/invoices/${id}`), enabled: Boolean(propertyId && id) });
}
export function useOutstanding(propertyId: string) {
  return useQuery({ queryKey: queryKeys.billing.outstanding(propertyId), queryFn: () => api.get<OutstandingReport>(`${base(propertyId)}/reports/outstanding`), enabled: Boolean(propertyId) });
}
export function useCashReport(propertyId: string, date: string) {
  return useQuery({ queryKey: queryKeys.billing.cash(propertyId, date), queryFn: () => api.get<CashReport>(`${base(propertyId)}/reports/cash`, { query: { date } }), enabled: Boolean(propertyId), placeholderData: keepPreviousData });
}
