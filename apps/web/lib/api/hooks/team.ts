import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CustomRoleInput, InviteRecord, MemberRecord, RoleRecord, RoleRef } from '@resort/shared';
import { api } from '../client';
import { queryKeys } from '../query-keys';

const members = (propertyId: string) => `/api/v1/properties/${propertyId}/members`;
export const teamApi = {
  createRole: (input: CustomRoleInput) => api.post<RoleRecord>('/api/v1/roles', { body: input }),
  updateRole: (id: string, input: CustomRoleInput) => api.put<RoleRecord>(`/api/v1/roles/${id}`, { body: input }),
  removeRole: (id: string) => api.delete<{ deleted: true }>(`/api/v1/roles/${id}`),
  changeMember: (propertyId: string, id: string, role: RoleRef) => api.patch<{ changed: true }>(`${members(propertyId)}/${id}`, { body: { role } }),
  removeMember: (propertyId: string, id: string) => api.delete<{ removed: true }>(`${members(propertyId)}/${id}`),
};

/** System roles first, then the custom ones by name. */
export function useRoles(enabled = true) {
  return useQuery({ queryKey: queryKeys.team.roles, queryFn: ({ signal }) => api.get<RoleRecord[]>('/api/v1/roles', { signal }), enabled });
}
export function useTeam(propertyId: string) {
  return useQuery({ queryKey: queryKeys.team.members(propertyId), queryFn: ({ signal }) => api.get<{ members: MemberRecord[]; invites: InviteRecord[] }>(members(propertyId), { signal }), enabled: Boolean(propertyId) });
}
export function useTeamMutation<TInput, TResult>(fn: (input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.team.all }) });
}
