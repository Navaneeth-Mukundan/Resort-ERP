import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AttendanceMonth,
  AttendanceSheet,
  DecideLeaveInput,
  DepartmentInput,
  DepartmentRecord,
  EmployeeAccount,
  EmployeeDocumentInput,
  EmployeeDocumentRecord,
  EmployeeInput,
  EmployeeListItem,
  EmployeePayInput,
  EmployeeRecord,
  ExpiringDocument,
  LeaveBalance,
  LeaveRecord,
  LeaveRequestInput,
  LeaveRulesInput,
  LeaveRulesRecord,
  SaveAttendanceInput,
  UpdateEmployeeDocumentInput,
} from '@resort/shared';
import { api } from '../client';
import { queryKeys } from '../query-keys';

const base = '/api/v1/employees';
const keys = queryKeys.employees;
const upload = (file: File) => {
  const form = new FormData();
  form.append('file', file);
  return { body: form };
};
const query = (params: object) => Object.fromEntries(Object.entries(params).map(([k, v]) => [k, v || undefined]));

/** Employees belong to the organization and move between properties, so these endpoints have no property in the path. */
export const employeesApi = {
  create: (input: EmployeeInput) => api.post<EmployeeRecord>(base, { body: input }),
  update: (id: string, input: EmployeeInput) => api.put<EmployeeRecord>(`${base}/${id}`, { body: input }),
  setPay: (id: string, input: EmployeePayInput) => api.put<EmployeeRecord>(`${base}/${id}/pay`, { body: input }),
  setPhoto: (id: string, file: File) => api.post<EmployeeRecord>(`${base}/${id}/photo`, upload(file)),
  removePhoto: (id: string) => api.delete<EmployeeRecord>(`${base}/${id}/photo`),
  addDocument: (id: string, input: EmployeeDocumentInput) => api.post<EmployeeDocumentRecord>(`${base}/${id}/documents`, { body: input }),
  updateDocument: (id: string, docId: string, input: UpdateEmployeeDocumentInput) => api.put<EmployeeDocumentRecord>(`${base}/${id}/documents/${docId}`, { body: input }),
  removeDocument: (id: string, docId: string) => api.delete(`${base}/${id}/documents/${docId}`),
  addFile: (id: string, docId: string, file: File) => api.post<EmployeeDocumentRecord>(`${base}/${id}/documents/${docId}/files`, upload(file)),
  removeFile: (id: string, docId: string, fileId: string) => api.delete<EmployeeDocumentRecord>(`${base}/${id}/documents/${docId}/files/${fileId}`),
  /** Asking for the link is what the server logs as "viewed". */
  fileUrl: (id: string, docId: string, fileId: string) => api.get<{ url: string; expiresAt: string; mimeType: string }>(`${base}/${id}/documents/${docId}/files/${fileId}/url`),
  saveAttendance: (propertyId: string, input: SaveAttendanceInput) => api.put<AttendanceSheet>(`/api/v1/properties/${propertyId}/attendance`, { body: input }),
  requestLeave: (input: LeaveRequestInput) => api.post<LeaveRecord>('/api/v1/leaves', { body: input }),
  decideLeave: (id: string, input: DecideLeaveInput) => api.post<LeaveRecord>(`/api/v1/leaves/${id}/decision`, { body: input }),
  createDepartment: (input: DepartmentInput) => api.post<DepartmentRecord[]>('/api/v1/departments', { body: input }),
  updateDepartment: (id: string, input: DepartmentInput) => api.put<DepartmentRecord[]>(`/api/v1/departments/${id}`, { body: input }),
  removeDepartment: (id: string) => api.delete<DepartmentRecord[]>(`/api/v1/departments/${id}`),
  saveLeaveRules: (input: LeaveRulesInput) => api.put<LeaveRulesRecord>('/api/v1/leave-rules', { body: input }),
};

export interface EmployeeFilters {
  q: string;
  propertyId: string;
  departmentId: string;
  status: string;
}
export function useEmployees(params: Partial<EmployeeFilters> & { page: number; pageSize: number; sort?: string }, enabled = true) {
  return useQuery({ queryKey: keys.list('list', params), queryFn: ({ signal }) => api.list<EmployeeListItem>(base, { query: query(params), signal }), enabled, placeholderData: keepPreviousData });
}
export function useEmployee(id: string) {
  return useQuery({ queryKey: keys.list('one', id), queryFn: () => api.get<EmployeeRecord>(`${base}/${id}`), enabled: Boolean(id) });
}
export function useEmployeeDocuments(id: string, enabled: boolean) {
  return useQuery({ queryKey: keys.list('documents', id), queryFn: () => api.get<EmployeeDocumentRecord[]>(`${base}/${id}/documents`), enabled });
}
/** Who can sign in, to link with an employee. */
export function useEmployeeAccounts() {
  return useQuery({ queryKey: keys.list('accounts', ''), queryFn: () => api.get<EmployeeAccount[]>('/api/v1/employee-accounts') });
}
/** Without a property: over all the properties the user may see. */
export function useExpiringDocuments(propertyId: string, enabled = true) {
  return useQuery({ queryKey: keys.list('expiring', propertyId), queryFn: () => api.get<ExpiringDocument[]>('/api/v1/employee-documents/expiring', { query: query({ propertyId }) }), enabled });
}
/** Without a date: today at the property. */
export function useAttendanceSheet(propertyId: string, date: string) {
  return useQuery({ queryKey: keys.list('sheet', { propertyId, date }), queryFn: () => api.get<AttendanceSheet>(`/api/v1/properties/${propertyId}/attendance`, { query: query({ date }) }), enabled: Boolean(propertyId) });
}
export function useAttendanceMonth(id: string, month: string) {
  return useQuery({ queryKey: keys.list('month', { id, month }), queryFn: () => api.get<AttendanceMonth>(`${base}/${id}/attendance`, { query: { month } }), placeholderData: keepPreviousData });
}
export function useLeaveBalance(id: string) {
  return useQuery({ queryKey: keys.list('balance', id), queryFn: () => api.get<LeaveBalance>(`${base}/${id}/leave-balance`), enabled: Boolean(id) });
}
export function useLeaves(params: { propertyId?: string; employeeId?: string; type?: string; status?: string; page: number; pageSize: number; sort?: string }, enabled = true) {
  return useQuery({ queryKey: keys.list('leaves', params), queryFn: ({ signal }) => api.list<LeaveRecord>('/api/v1/leaves', { query: query(params), signal }), enabled, placeholderData: keepPreviousData });
}
export function useDepartments() {
  return useQuery({ queryKey: keys.list('departments', ''), queryFn: () => api.get<DepartmentRecord[]>('/api/v1/departments') });
}
export function useLeaveRules() {
  return useQuery({ queryKey: keys.list('leave-rules', ''), queryFn: () => api.get<LeaveRulesRecord>('/api/v1/leave-rules') });
}

/** Any change can move lists, balances, the attendance sheet and the dashboard alerts. Refreshes after a failure too: part of the work may be saved, or someone else was faster. */
export function useEmployeeMutation<TInput, TResult>(fn: (input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => Promise.all([keys.all, queryKeys.bookings.all].map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
  });
}
