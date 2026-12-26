import type { Types } from 'mongoose';
import type { NotificationKind, Permission } from '@resort/shared';
import { loadRoles } from '../../auth/roles';
import { Membership, User } from './models';

export interface Person {
  _id: Types.ObjectId;
  name: string;
  email: string;
  locale?: 'en' | 'ar';
  emailOff?: NotificationKind[];
}

/** Active people who hold a permission at a property, by any role. Runs in system mode: for jobs and notifications. */
export async function peopleWith(orgId: Types.ObjectId, propertyId: Types.ObjectId, permission: Permission): Promise<Person[]> {
  const members = await Membership.find({ orgId, propertyId: { $in: [null, propertyId] } }).select('userId role').lean<{ userId: Types.ObjectId; role: string }[]>();
  const roles = await loadRoles(String(orgId), members.map((m) => m.role));
  const ids = members.filter((m) => roles.get(m.role)!.permissions.includes(permission)).map((m) => m.userId);
  return User.find({ _id: { $in: ids }, status: 'active' }).select('name email locale emailOff').lean<Person[]>();
}

export const wantsEmail = (p: Person, kind: NotificationKind): boolean => !p.emailOff?.includes(kind);
