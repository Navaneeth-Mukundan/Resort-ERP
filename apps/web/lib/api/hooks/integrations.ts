import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiCallRecord, ApiKeyRecord, CreateApiKeyInput, WebhookDeliveryRecord, WebhookInput, WebhookRecord } from '@resort/shared';
import { api } from '../client';
import { queryKeys } from '../query-keys';

const base = (propertyId: string) => `/api/v1/properties/${propertyId}`;
export const integrationsApi = {
  createKey: (propertyId: string, input: CreateApiKeyInput) => api.post<ApiKeyRecord & { key: string }>(`${base(propertyId)}/api-keys`, { body: input }),
  revokeKey: (propertyId: string, id: string) => api.post<ApiKeyRecord>(`${base(propertyId)}/api-keys/${id}/revoke`),
  createWebhook: (propertyId: string, input: WebhookInput) => api.post<WebhookRecord & { secret: string }>(`${base(propertyId)}/webhooks`, { body: input }),
  updateWebhook: (propertyId: string, id: string, input: WebhookInput) => api.put<WebhookRecord>(`${base(propertyId)}/webhooks/${id}`, { body: input }),
  removeWebhook: (propertyId: string, id: string) => api.delete<{ deleted: true }>(`${base(propertyId)}/webhooks/${id}`),
  // The message is sent while we wait, and a slow website may take ten seconds.
  resend: (propertyId: string, id: string) => api.post<WebhookDeliveryRecord>(`${base(propertyId)}/webhook-deliveries/${id}/resend`, { timeoutMs: 30_000 }),
};
export const LOG_PAGE = 10;

export function useApiKeys(propertyId: string) {
  return useQuery({ queryKey: queryKeys.integrations.list(propertyId, 'keys'), queryFn: ({ signal }) => api.get<ApiKeyRecord[]>(`${base(propertyId)}/api-keys`, { signal }), enabled: Boolean(propertyId) });
}
export function useWebhooks(propertyId: string) {
  return useQuery({ queryKey: queryKeys.integrations.list(propertyId, 'webhooks'), queryFn: ({ signal }) => api.get<WebhookRecord[]>(`${base(propertyId)}/webhooks`, { signal }), enabled: Boolean(propertyId) });
}
const useLog = <T,>(propertyId: string, what: 'api-calls' | 'webhook-deliveries', page: number) =>
  useQuery({
    queryKey: queryKeys.integrations.list(propertyId, what, page),
    queryFn: ({ signal }) => api.list<T>(`${base(propertyId)}/${what}`, { signal, query: { page, pageSize: LOG_PAGE } }),
    enabled: Boolean(propertyId),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
export const useApiCalls = (propertyId: string, page: number) => useLog<ApiCallRecord>(propertyId, 'api-calls', page);
export const useDeliveries = (propertyId: string, page: number) => useLog<WebhookDeliveryRecord>(propertyId, 'webhook-deliveries', page);

export function useIntegrationMutation<TInput, TResult>(propertyId: string, fn: (input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.integrations.all(propertyId) }) });
}
