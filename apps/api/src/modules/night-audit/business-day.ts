import type { Types } from 'mongoose';
import { addDays, isDayOverdue } from '@resort/shared';
import type { BusinessDay } from '@resort/shared';
import { NightAudit } from './models';

/** The day and the time on the clock at a property. */
export const localTime = (timeZone: string, at: Date) => {
  const [day, time] = at.toLocaleString('sv-SE', { timeZone }).split(' ') as [string, string];
  return { day, time: time.slice(0, 5) };
};

export const lastClosed = (propertyId: Types.ObjectId) =>
  NightAudit.findOne({ propertyId, closedAt: { $ne: null } }).sort({ date: -1 }).select('date closedAt closedBy').lean<{ _id: Types.ObjectId; date: string; closedAt: Date; closedBy: string }>();

/** The open business day: the one after the last closed day, or the calendar day at the property until a day has been closed. */
export async function businessDay(propertyId: Types.ObjectId, timeZone: string, now = new Date()): Promise<BusinessDay> {
  const last = await lastClosed(propertyId);
  const { day, time } = localTime(timeZone, now);
  const date = last ? addDays(last.date, 1) : day;
  return { date, started: Boolean(last), calendarDay: day, overdue: isDayOverdue(date, day, time) };
}
