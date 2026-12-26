import { Types } from 'mongoose';
import type { FastifyInstance } from 'fastify';
import { NOTIFICATION_KINDS, NOTIFICATION_PERMISSION, notificationPreferencesSchema } from '@resort/shared';
import type { NotificationKind, NotificationList, NotificationPreferences } from '@resort/shared';
import { z } from 'zod';
import { hasPermission, resolveAccess } from '../../auth/access';
import type { AuthContext } from '../../auth/access';
import { ok } from '../../core/envelope';
import { User } from '../identity/models';
import { Notification } from './models';
import type { NotificationDoc } from './models';

const SHOWN = 30;

/** The signed-in person's own bell and what they want by email. */
export function notificationRoutes(app: FastifyInstance): void {
  /** Their own, and only of kinds and properties they still have access to. */
  const mine = (auth: AuthContext) => {
    const kinds = NOTIFICATION_KINDS.flatMap((kind) => {
      const { allowed, propertyIds } = resolveAccess(auth, NOTIFICATION_PERMISSION[kind]);
      return allowed ? [{ kind, ...(propertyIds ? { propertyId: { $in: propertyIds.map((id) => new Types.ObjectId(id)) } } : {}) }] : [];
    });
    return { userId: new Types.ObjectId(auth.userId), $or: kinds.length > 0 ? kinds : [{ _id: null }] };
  };

  app.get('/api/v1/me/notifications', { config: { self: true } }, async (request) => {
    const where = mine(request.auth!);
    const [rows, unread] = await Promise.all([
      Notification.find(where).sort({ createdAt: -1 }).limit(SHOWN).lean<(NotificationDoc & { _id: Types.ObjectId })[]>(),
      Notification.countDocuments({ ...where, readAt: null }),
    ]);
    const list: NotificationList = {
      items: rows.map((n) => ({ id: String(n._id), kind: n.kind, propertyId: String(n.propertyId), data: n.data, path: n.path, read: n.readAt !== null, createdAt: n.createdAt.toISOString() })),
      unread,
    };
    return ok(list);
  });

  // Without ids: all of them.
  app.post('/api/v1/me/notifications/read', { config: { self: true } }, async (request) => {
    const { ids } = z.object({ ids: z.array(z.string().regex(/^[0-9a-f]{24}$/)).min(1).max(100).optional() }).strict().parse(request.body ?? {});
    const done = await Notification.updateMany({ userId: new Types.ObjectId(request.auth!.userId), readAt: null, ...(ids ? { _id: { $in: ids.map((id) => new Types.ObjectId(id)) } } : {}) }, { $set: { readAt: new Date() } });
    return ok({ read: done.modifiedCount });
  });

  const preferences = async (auth: AuthContext): Promise<NotificationPreferences> => {
    const user = await User.findById(auth.userId).select('emailOff').lean<{ emailOff?: NotificationKind[] }>();
    const possible = NOTIFICATION_KINDS.filter((k) => hasPermission(auth, NOTIFICATION_PERMISSION[k]));
    return { email: Object.fromEntries(possible.map((k) => [k, !user?.emailOff?.includes(k)])) };
  };
  app.get('/api/v1/me/notification-preferences', { config: { self: true } }, async (request) => ok(await preferences(request.auth!)));

  app.put('/api/v1/me/notification-preferences', { config: { self: true } }, async (request) => {
    const { email } = notificationPreferencesSchema.parse(request.body);
    const kinds = (on: boolean) => NOTIFICATION_KINDS.filter((k) => email[k] === on);
    const _id = new Types.ObjectId(request.auth!.userId);
    if (kinds(false).length > 0) await User.updateOne({ _id }, { $addToSet: { emailOff: { $each: kinds(false) } } });
    if (kinds(true).length > 0) await User.updateOne({ _id }, { $pull: { emailOff: { $in: kinds(true) } } });
    return ok(await preferences(request.auth!));
  });
}
