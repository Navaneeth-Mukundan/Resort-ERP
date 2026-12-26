import type { Types } from 'mongoose';
import type { FastifyInstance } from 'fastify';
import { DEFAULT_TIMEZONE, NOTIFICATION_PERMISSION, addDays } from '@resort/shared';
import type { NotificationData, NotificationKind } from '@resort/shared';
import { runAsSystem } from '../../tenancy/context';
import { Booking } from '../bookings/models';
import { isDuplicateKey } from '../bookings/service';
import { Guest } from '../guests/models';
import { Property } from '../identity/models';
import { peopleWith, wantsEmail } from '../identity/people';
import { notificationMail } from '../mail/templates';
import { localTime } from '../night-audit/business-day';
import { Notification } from './models';

export interface Notice {
  orgId: Types.ObjectId;
  propertyId: Types.ObjectId;
  kind: NotificationKind;
  /** Names the event, e.g. `booking:<id>:cancelled`: it is told once to each person. */
  key: string;
  data: NotificationData;
  path: string;
  /** Who did it: they know already. */
  except?: string | null;
  /** False when another mail already says it. */
  email?: boolean;
}

/**
 * Puts a notice in the bell of everyone who may act on it, and emails those who want that. It never throws: a booking
 * must not fail because a mail server is down.
 */
// ponytail: mail goes out inside the request; hand it to the BullMQ worker when a real mail provider is connected.
export async function notify(app: FastifyInstance, n: Notice): Promise<number> {
  try {
    return await runAsSystem(async () => {
      const [people, property] = await Promise.all([
        peopleWith(n.orgId, n.propertyId, NOTIFICATION_PERMISSION[n.kind]),
        Property.findOne({ _id: n.propertyId }).select('name slug').lean<{ name: string; slug: string }>(),
      ]);
      if (!property) return 0;
      let sent = 0;
      for (const p of people) {
        if (String(p._id) === n.except) continue;
        try {
          await Notification.create({ orgId: n.orgId, userId: p._id, propertyId: n.propertyId, kind: n.kind, key: n.key, data: n.data, path: n.path });
        } catch (e) {
          if (isDuplicateKey(e)) continue;
          throw e;
        }
        if (n.email === false || !wantsEmail(p, n.kind)) continue;
        const values = { ...n.data, name: p.name, property: property.name, link: `${app.env.APP_URL}/p/${property.slug}/${n.path}` };
        await app.mailer.send(notificationMail(p.email, p.locale ?? 'en', n.kind, values)).then(
          () => (sent += 1),
          (err: unknown) => app.log.error(err, 'notification mail failed'),
        );
      }
      return sent;
    });
  } catch (err) {
    app.log.error(err, 'notification failed');
    return 0;
  }
}

/** Keys nobody has been told about yet, so that the timer does not go through every person again and again. */
export async function newKeys(keys: string[]): Promise<Set<string>> {
  const known = new Set(await Notification.distinct('key', { key: { $in: keys } }));
  return new Set(keys.filter((k) => !known.has(k)));
}

/** From eight in the morning at the property: guests who arrive today or tomorrow and whose deposit is not paid in full. */
export async function remindUnpaidDeposits(app: FastifyInstance, now = new Date()): Promise<void> {
  await runAsSystem(async () => {
    const properties = await Property.find({ status: 'active' }).select('orgId timezone').lean<{ _id: Types.ObjectId; orgId: Types.ObjectId; timezone?: string }[]>();
    for (const p of properties) {
      const { day, time } = localTime(p.timezone || DEFAULT_TIMEZONE, now);
      if (time < '08:00') continue;
      const due = await Booking.find({ orgId: p.orgId, propertyId: p._id, status: 'confirmed', arrival: { $in: [day, addDays(day, 1)] }, depositAmount: { $gt: 0 }, $expr: { $lt: ['$paid', '$depositAmount'] } })
        .select('confirmationNo guestId arrival depositAmount paid')
        .lean<{ _id: Types.ObjectId; confirmationNo: string; guestId: Types.ObjectId; arrival: string; depositAmount: number; paid: number }[]>();
      const keyOf = (b: (typeof due)[number]) => `deposit:${String(b._id)}:${b.arrival}`;
      const fresh = await newKeys(due.map(keyOf));
      for (const b of due.filter((x) => fresh.has(keyOf(x)))) {
        await notify(app, { orgId: p.orgId, propertyId: p._id, kind: 'deposit_unpaid', key: keyOf(b), path: `bookings/${String(b._id)}`, data: { number: b.confirmationNo, guest: await guestName(b.guestId), arrival: b.arrival, amount: b.depositAmount - b.paid } });
      }
    }
  });
}

export async function guestName(id: Types.ObjectId): Promise<string> {
  const g = await runAsSystem(() => Guest.findOne({ _id: id }).select('firstName lastName').lean<{ firstName: string; lastName: string }>());
  return g ? `${g.firstName} ${g.lastName}`.trim() : '';
}
