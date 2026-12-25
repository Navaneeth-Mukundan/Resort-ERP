import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DuplicateGroup, DuplicateReason, GuestFieldsInput, GuestRecord, IdSide, MergeGuestsInput } from '@resort/shared';
import { api } from '../client';
import { listQuery } from '../list-params';
import type { ListParams } from '../list-params';
import { queryKeys } from '../query-keys';

export interface DuplicateMatch {
  guest: GuestRecord;
  reasons: DuplicateReason[];
}

export type GuestInput = Partial<GuestFieldsInput> & { firstName: string; lastName: string };

/** Guests belong to the organization, so these endpoints have no property in the path. */
export const guestsApi = {
  list: (params: ListParams) => api.list<GuestRecord>('/api/v1/guests', { query: listQuery(params) }),
  one: (id: string) => api.get<GuestRecord>(`/api/v1/guests/${id}`),
  create: (input: GuestInput) => api.post<GuestRecord>('/api/v1/guests', { body: input }),
  update: (id: string, input: Partial<GuestFieldsInput>) => api.patch<GuestRecord>(`/api/v1/guests/${id}`, { body: input }),
  remove: (id: string) => api.delete<null>(`/api/v1/guests/${id}`),
  blacklist: (id: string, reason: string) => api.post<GuestRecord>(`/api/v1/guests/${id}/blacklist`, { body: { reason } }),
  unblacklist: (id: string) => api.delete<GuestRecord>(`/api/v1/guests/${id}/blacklist`),
  addDocument: (id: string, side: IdSide, file: File) => {
    const form = new FormData();
    // The side must come before the file so the server can read it while streaming.
    form.append('side', side);
    form.append('file', file);
    return api.post<GuestRecord>(`/api/v1/guests/${id}/documents`, { body: form });
  },
  removeDocument: (id: string, docId: string) => api.delete<GuestRecord>(`/api/v1/guests/${id}/documents/${docId}`),
  /** Asking for the link is what the server logs as "viewed". */
  documentUrl: (id: string, docId: string) => api.get<{ url: string; expiresAt: string; mimeType: string }>(`/api/v1/guests/${id}/documents/${docId}/url`),
  tags: () => api.get<string[]>('/api/v1/guests/tags'),
  duplicateGroups: () => api.get<DuplicateGroup[]>('/api/v1/guests/duplicates'),
  duplicatesOf: (id: string) => api.get<DuplicateMatch[]>(`/api/v1/guests/${id}/duplicates`),
  duplicateCheck: (q: { idNumber?: string; phone?: string; email?: string }) => api.get<DuplicateMatch[]>('/api/v1/guests/duplicate-check', { query: q }),
  merge: (input: MergeGuestsInput) => api.post<GuestRecord>('/api/v1/guests/merge', { body: input }),
};

export function useGuestsList(params: ListParams) {
  return useQuery({ queryKey: queryKeys.guests.list(params), queryFn: ({ signal }) => api.list<GuestRecord>('/api/v1/guests', { query: listQuery(params), signal }), placeholderData: keepPreviousData });
}
export function useGuest(id: string) {
  return useQuery({ queryKey: queryKeys.guests.one(id), queryFn: () => guestsApi.one(id), enabled: Boolean(id) });
}
export function useGuestTags() {
  return useQuery({ queryKey: queryKeys.guests.tags, queryFn: guestsApi.tags });
}
export function useDuplicateGroups() {
  return useQuery({ queryKey: queryKeys.guests.duplicateGroups, queryFn: guestsApi.duplicateGroups });
}
export function useGuestDuplicates(id: string) {
  return useQuery({ queryKey: queryKeys.guests.duplicatesOf(id), queryFn: () => guestsApi.duplicatesOf(id), enabled: Boolean(id) });
}

/** Any guest change refreshes every guest query (lists, profile, duplicates, tags). */
export function useGuestMutation<TInput, TResult>(fn: (input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.guests.all }) });
}
