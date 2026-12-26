import type { FastifyInstance } from 'fastify';
import { currentTenant } from '../../tenancy/context';
import type { BookingRow } from '../bookings/service';
import { guestName, notify } from '../notifications/service';
import { bookingEvent } from './webhooks';

/** Everyone who has to hear about a new booking: the property's webhooks, and staff when it came in by itself. */
export async function bookingCreated(app: FastifyInstance, b: BookingRow, online = false): Promise<void> {
  await bookingEvent(app, 'booking.created', b);
  if (online) await notify(app, { orgId: b.orgId!, propertyId: b.propertyId!, kind: 'website_booking', key: `booking:${String(b._id)}:created`, path: `bookings/${String(b._id)}`, data: await about(b) });
}

export async function bookingCancelled(app: FastifyInstance, b: BookingRow): Promise<void> {
  await bookingEvent(app, 'booking.cancelled', b);
  await notify(app, { orgId: b.orgId!, propertyId: b.propertyId!, kind: 'booking_cancelled', key: `booking:${String(b._id)}:cancelled`, path: `bookings/${String(b._id)}`, data: await about(b), except: currentTenant()?.userId ?? null });
}

const about = async (b: BookingRow) => ({ number: b.confirmationNo, guest: await guestName(b.guestId), arrival: b.arrival, departure: b.departure, amount: b.total });
