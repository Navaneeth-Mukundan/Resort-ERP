import mongoose, { Schema } from 'mongoose';
import type { DayTotals, NightCharge } from '@resort/shared';
import { tenancyPlugin } from '../../tenancy/plugin';

type Id = mongoose.Types.ObjectId;

export interface NightAuditDoc {
  orgId?: Id;
  propertyId?: Id;
  /** The business day this row closes. */
  date: string;
  startedAt: Date;
  /** Null while the close is running. Only closed days count. */
  closedAt: Date | null;
  closedBy: string;
  closedById: Id | null;
  charges: NightCharge[];
  totals: (DayTotals & { money: NonNullable<DayTotals['money']> }) | null;
  /** When staff were reminded that the day after this one is still open. */
  remindedAt: Date | null;
}

/**
 * One row per closed day. The unique index is what stops a day from being closed twice, and the latest closed row is the
 * only record of the business date, so closing a day and rolling the date are the same single write.
 */
const nightAuditSchema = new Schema<NightAuditDoc>(
  {
    date: { type: String, required: true },
    startedAt: { type: Date, required: true },
    closedAt: { type: Date, default: null },
    closedBy: { type: String, default: '' },
    closedById: { type: Schema.Types.ObjectId, default: null },
    charges: {
      type: [new Schema({ bookingId: String, lineId: String, confirmationNo: String, guestName: String, unitName: String, date: String, amount: Number }, { _id: false })],
      default: [],
    },
    totals: { type: Schema.Types.Mixed, default: null },
    remindedAt: { type: Date, default: null },
  },
  { minimize: false },
);
nightAuditSchema.plugin(tenancyPlugin, { property: 'required' });
nightAuditSchema.index({ propertyId: 1, date: 1 }, { unique: true });
nightAuditSchema.index({ propertyId: 1, 'charges.bookingId': 1 });
export const NightAudit = mongoose.model<NightAuditDoc>('NightAudit', nightAuditSchema);
