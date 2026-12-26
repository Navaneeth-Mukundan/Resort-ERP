import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  BudgetReport,
  DecideExpenseInput,
  ExpenseCategoryInput,
  ExpenseCategoryRecord,
  ExpenseInput,
  ExpenseRecord,
  ExpenseSettings,
  ExpenseSummary,
  PettyCashBook,
  PettyCashTopUpInput,
  ReconcilePettyCashInput,
  ReopenPettyCashInput,
  SetBudgetInput,
  UpdateExpenseCategoryInput,
  UpdateExpenseInput,
  VendorInput,
  VendorRecord,
} from '@resort/shared';
import { api } from '../client';
import { queryKeys } from '../query-keys';

const base = (propertyId: string) => `/api/v1/properties/${propertyId}`;
const keys = queryKeys.expenses;

export interface ExpenseFilters {
  q: string;
  from: string;
  to: string;
  categoryId: string;
  vendorId: string;
  status: string;
  paid: string;
}
const filterQuery = (f: Partial<ExpenseFilters>) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v || undefined]));

export const expensesApi = {
  create: (propertyId: string, input: ExpenseInput) => api.post<ExpenseRecord>(`${base(propertyId)}/expenses`, { body: input }),
  update: (propertyId: string, id: string, input: UpdateExpenseInput) => api.patch<ExpenseRecord>(`${base(propertyId)}/expenses/${id}`, { body: input }),
  remove: (propertyId: string, id: string) => api.delete(`${base(propertyId)}/expenses/${id}`),
  decide: (propertyId: string, id: string, input: DecideExpenseInput) => api.post<ExpenseRecord>(`${base(propertyId)}/expenses/${id}/decision`, { body: input }),
  addReceipt: (propertyId: string, id: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return api.post<ExpenseRecord>(`${base(propertyId)}/expenses/${id}/receipts`, { body: form });
  },
  removeReceipt: (propertyId: string, id: string, fileId: string) => api.delete(`${base(propertyId)}/expenses/${id}/receipts/${fileId}`),
  setSettings: (propertyId: string, input: ExpenseSettings) => api.put<ExpenseSettings>(`${base(propertyId)}/expense-settings`, { body: input }),
  createCategory: (propertyId: string, input: ExpenseCategoryInput) => api.post<ExpenseCategoryRecord>(`${base(propertyId)}/expense-categories`, { body: input }),
  updateCategory: (propertyId: string, id: string, input: UpdateExpenseCategoryInput) => api.patch<ExpenseCategoryRecord>(`${base(propertyId)}/expense-categories/${id}`, { body: input }),
  removeCategory: (propertyId: string, id: string) => api.delete(`${base(propertyId)}/expense-categories/${id}`),
  setBudget: (propertyId: string, id: string, input: SetBudgetInput) => api.put<ExpenseCategoryRecord>(`${base(propertyId)}/expense-categories/${id}/budget`, { body: input }),
  createVendor: (propertyId: string, input: VendorInput) => api.post<VendorRecord>(`${base(propertyId)}/vendors`, { body: input }),
  updateVendor: (propertyId: string, id: string, input: VendorInput) => api.put<VendorRecord>(`${base(propertyId)}/vendors/${id}`, { body: input }),
  openPettyCash: (propertyId: string, input: { date: string; amount: number }) => api.post<PettyCashBook>(`${base(propertyId)}/petty-cash/opening`, { body: input }),
  topUp: (propertyId: string, input: PettyCashTopUpInput) => api.post<PettyCashBook>(`${base(propertyId)}/petty-cash/top-ups`, { body: input }),
  removeEntry: (propertyId: string, id: string) => api.delete(`${base(propertyId)}/petty-cash/entries/${id}`),
  reconcile: (propertyId: string, input: ReconcilePettyCashInput) => api.post<PettyCashBook>(`${base(propertyId)}/petty-cash/reconciliations`, { body: input }),
  reopen: (propertyId: string, input: ReopenPettyCashInput) => api.post<PettyCashBook>(`${base(propertyId)}/petty-cash/reopen`, { body: input }),
};

export function useExpenses(propertyId: string, params: Partial<ExpenseFilters> & { page: number; pageSize: number; sort?: string }) {
  return useQuery({
    queryKey: keys.list(propertyId, 'list', params),
    queryFn: ({ signal }) => {
      const { page, pageSize, sort, ...filters } = params;
      return api.list<ExpenseRecord>(`${base(propertyId)}/expenses`, { query: { page, pageSize, sort, ...filterQuery(filters) }, signal });
    },
    enabled: Boolean(propertyId),
    placeholderData: keepPreviousData,
  });
}
export function useExpenseSummary(propertyId: string, filters: ExpenseFilters) {
  return useQuery({ queryKey: keys.list(propertyId, 'summary', filters), queryFn: ({ signal }) => api.get<ExpenseSummary>(`${base(propertyId)}/expenses/summary`, { query: filterQuery(filters), signal }), enabled: Boolean(propertyId), placeholderData: keepPreviousData });
}
export function useExpense(propertyId: string, id: string) {
  return useQuery({ queryKey: keys.list(propertyId, 'one', id), queryFn: () => api.get<ExpenseRecord>(`${base(propertyId)}/expenses/${id}`), enabled: Boolean(propertyId && id) });
}
export function useExpenseSettings(propertyId: string) {
  return useQuery({ queryKey: keys.list(propertyId, 'settings', ''), queryFn: () => api.get<ExpenseSettings>(`${base(propertyId)}/expense-settings`), enabled: Boolean(propertyId) });
}
export function useExpenseCategories(propertyId: string) {
  return useQuery({ queryKey: keys.list(propertyId, 'categories', ''), queryFn: () => api.get<ExpenseCategoryRecord[]>(`${base(propertyId)}/expense-categories`), enabled: Boolean(propertyId) });
}
export function useVendors(propertyId: string) {
  return useQuery({ queryKey: keys.list(propertyId, 'vendors', ''), queryFn: () => api.get<VendorRecord[]>(`${base(propertyId)}/vendors`), enabled: Boolean(propertyId) });
}
export function useBudgetReport(propertyId: string, month: string) {
  return useQuery({ queryKey: keys.list(propertyId, 'budget', month), queryFn: () => api.get<BudgetReport>(`${base(propertyId)}/reports/budget`, { query: { month } }), enabled: Boolean(propertyId), placeholderData: keepPreviousData });
}
export function usePettyCash(propertyId: string, month: string, enabled = true) {
  return useQuery({ queryKey: keys.list(propertyId, 'petty-cash', month), queryFn: () => api.get<PettyCashBook>(`${base(propertyId)}/petty-cash`, { query: { month } }), enabled: Boolean(propertyId) && enabled, placeholderData: keepPreviousData });
}

/** Any change here can move totals, budgets, the petty cash, the dashboard and the overview. Refreshes after a failure too: part of the work may be saved, or someone else was faster. */
export function useExpenseMutation<TInput, TResult>(fn: (input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => Promise.all([keys.all, queryKeys.bookings.all, queryKeys.properties.all].map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
  });
}
