import mongoose, { Schema } from 'mongoose';
import { DEFAULT_REGISTRATION_COLUMNS, REGISTRATION_FIELDS } from '@resort/shared';
import type { RegistrationField } from '@resort/shared';
import { tenancyPlugin } from '../../tenancy/plugin';

export interface RegistrationTemplateDoc {
  orgId?: mongoose.Types.ObjectId;
  columns: RegistrationField[];
}
/** The columns of the guest registration file and their order: one per organization, the standard ones until it is saved. */
const templateSchema = new Schema<RegistrationTemplateDoc>({ columns: { type: [String], enum: Object.keys(REGISTRATION_FIELDS), required: true } });
templateSchema.plugin(tenancyPlugin, { property: 'none' });
templateSchema.index({ orgId: 1 }, { unique: true, name: 'one_template' });
export const RegistrationTemplateModel = mongoose.model<RegistrationTemplateDoc>('RegistrationTemplate', templateSchema);

export const registrationColumns = async (): Promise<RegistrationField[]> => (await RegistrationTemplateModel.findOne({}).lean<RegistrationTemplateDoc>())?.columns ?? [...DEFAULT_REGISTRATION_COLUMNS];
