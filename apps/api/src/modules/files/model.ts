import mongoose, { Schema } from 'mongoose';
import { tenancyPlugin } from '../../tenancy/plugin';

export interface FileDocFields {
  name: string;
  mimeType: string;
  size: number;
  sha256: string;
  storageKey: string;
  /** Reached only through the record it belongs to (a receipt), never through the general file routes. */
  restricted?: boolean;
  propertyId?: mongoose.Types.ObjectId | null;
  createdAt: Date;
}

const fileSchema = new Schema<FileDocFields>({
  name: { type: String, required: true, trim: true, maxlength: 200 },
  mimeType: { type: String, required: true },
  size: { type: Number, required: true, min: 0 },
  sha256: { type: String, required: true },
  storageKey: { type: String, required: true, unique: true },
  restricted: { type: Boolean },
});
fileSchema.plugin(tenancyPlugin, { property: 'optional', softDelete: true });
fileSchema.index({ orgId: 1, createdAt: -1 });

export const FileDoc = mongoose.model<FileDocFields>('File', fileSchema);

export function toFileRecord(doc: FileDocFields & { _id: unknown }) {
  return {
    id: String(doc._id),
    name: doc.name,
    mimeType: doc.mimeType,
    size: doc.size,
    createdAt: doc.createdAt.toISOString(),
  };
}
