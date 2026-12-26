import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { InvitePreview, InviteRecord, LoginInput, LoginResult, SessionInfo, UpdateProfileInput } from '@resort/shared';
import { api } from '../client';
import { queryKeys } from '../query-keys';
export type ProfileUpdate = UpdateProfileInput;

/** Auth endpoints. Public ones pass `auth: false`: a 401 there means "wrong credentials", not "session expired". */
export const authApi = {
  login: (input: LoginInput) => api.post<LoginResult>('/api/v1/auth/login', { body: input, auth: false }),
  refresh: () => api.post<LoginResult>('/api/v1/auth/refresh', { auth: false }),
  logout: () => api.post<{ loggedOut: true }>('/api/v1/auth/logout', { auth: false }),
  logoutAll: () => api.post<{ loggedOut: true }>('/api/v1/auth/logout-all'),
  forgotPassword: (email: string) => api.post<{ sent: true }>('/api/v1/auth/forgot-password', { body: { email }, auth: false }),
  resetPassword: (input: { token: string; password: string }) =>
    api.post<{ reset: true }>('/api/v1/auth/reset-password', { body: input, auth: false }),
  invitePreview: (token: string) => api.get<InvitePreview>(`/api/v1/auth/invites/${encodeURIComponent(token)}`),
  acceptInvite: (input: { token: string; name?: string; password?: string }) =>
    api.post<{ accepted: true; session: LoginResult | null }>('/api/v1/auth/accept-invite', { body: input, auth: false }),
  me: () => api.get<SessionInfo>('/api/v1/me'),
  updateProfile: (input: ProfileUpdate) => api.patch<SessionInfo>('/api/v1/me', { body: input }),
  changePassword: (input: { currentPassword: string; newPassword: string }) =>
    api.post<LoginResult>('/api/v1/me/password', { body: input }),
  uploadAvatar: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return api.post<SessionInfo>('/api/v1/me/avatar', { body: form });
  },
};

export function useCreateInvite() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { email: string; role: InviteRecord['role']; propertyId?: string; employeeId?: string }) =>
      api.post<InviteRecord>('/api/v1/invites', { body: input }),
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: queryKeys.invites.all }), queryClient.invalidateQueries({ queryKey: queryKeys.team.all })]),
  });
}

export function useRevokeInvite() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<{ revoked: true }>(`/api/v1/invites/${id}`),
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: queryKeys.invites.all }), queryClient.invalidateQueries({ queryKey: queryKeys.team.all })]),
  });
}
