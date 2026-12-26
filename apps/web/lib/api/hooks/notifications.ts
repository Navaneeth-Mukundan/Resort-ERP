import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { NotificationList, NotificationPreferences, NotificationPreferencesInput } from '@resort/shared';
import { api } from '../client';
import { queryKeys } from '../query-keys';

const PREFERENCES = '/api/v1/me/notification-preferences';

export function useNotifications() {
  return useQuery({ queryKey: queryKeys.notifications.list, queryFn: ({ signal }) => api.get<NotificationList>('/api/v1/me/notifications', { signal }), refetchInterval: 60_000 });
}
/** Marks these as read, or all of them. */
export function useMarkRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids?: string[]) => api.post<{ read: number }>('/api/v1/me/notifications/read', { body: ids ? { ids } : {} }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.notifications.list }),
  });
}
export function useNotificationPreferences() {
  return useQuery({ queryKey: queryKeys.notifications.preferences, queryFn: ({ signal }) => api.get<NotificationPreferences>(PREFERENCES, { signal }) });
}
export function useSaveNotificationPreferences() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: NotificationPreferencesInput) => api.put<NotificationPreferences>(PREFERENCES, { body: input }),
    onSuccess: (saved) => queryClient.setQueryData(queryKeys.notifications.preferences, saved),
  });
}
