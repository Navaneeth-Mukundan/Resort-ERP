import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { FileRecord, SignedFileUrl } from '@resort/shared';
import { api } from '../client';
import { listQuery } from '../list-params';
import type { ListParams } from '../list-params';
import { queryKeys } from '../query-keys';

export function useFiles(params: ListParams = {}) {
  return useQuery({
    queryKey: queryKeys.files.list(params),
    queryFn: ({ signal }) => api.list<FileRecord>('/api/v1/files', { query: listQuery(params), signal }),
    placeholderData: keepPreviousData,
  });
}

/** Short-lived signed link for one file. Re-requested before it expires, never cached long. */
export function useFileUrl(id: string | undefined) {
  return useQuery({
    queryKey: queryKeys.files.url(id ?? ''),
    queryFn: ({ signal }) => api.get<SignedFileUrl>(`/api/v1/files/${id}/url`, { signal }),
    enabled: Boolean(id),
    staleTime: 30_000,
    gcTime: 60_000,
  });
}

export interface UploadFileInput {
  file: File;
  /** Property the file belongs to. Omit for an organization-wide file. */
  propertyId?: string;
}

export function useUploadFile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ file, propertyId }: UploadFileInput) => {
      const form = new FormData();
      if (propertyId) form.append('propertyId', propertyId); // fields must come before the file
      form.append('file', file);
      return api.post<FileRecord>('/api/v1/files', { body: form });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.files.all }),
  });
}
