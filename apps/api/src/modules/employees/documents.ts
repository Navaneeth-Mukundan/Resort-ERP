import type { Types } from 'mongoose';
import type { FastifyInstance } from 'fastify';
import { EXPIRY_ALERT_DAYS, MAX_DOCUMENT_FILES, addDays, daysLeft, expiryAlert } from '@resort/shared';
import type { EmployeeDocumentInput, EmployeeDocumentRecord, ExpiringDocument, UpdateEmployeeDocumentInput } from '@resort/shared';
import { conflict, notFound } from '../../core/errors';
import { runAsSystem } from '../../tenancy/context';
import { diffChanges } from '../audit/service';
import { Property } from '../identity/models';
import { peopleWith, wantsEmail } from '../identity/people';
import { documentExpiryMail } from '../mail/templates';
import { localTime } from '../night-audit/business-day';
import { newKeys, notify } from '../notifications/service';
import { Employee, EmployeeDocument } from './models';
import type { EmployeeDocumentDoc } from './models';
import { audit, briefer, oid } from './service';
import type { EmployeeRow, Row } from './service';

type DocRow = Row<EmployeeDocumentDoc>;
export type StoredFile = Omit<EmployeeDocumentDoc['files'][number], '_id'>;

const toRecord = (d: DocRow): EmployeeDocumentRecord => ({
  id: String(d._id),
  type: d.type,
  number: d.number,
  issueDate: d.issueDate,
  expiryDate: d.expiryDate,
  files: d.files.map((f) => ({ id: String(f._id), name: f.name, mimeType: f.mimeType, size: f.size })),
  updatedAt: d.updatedAt.toISOString(),
});

export const listDocuments = async (e: EmployeeRow): Promise<EmployeeDocumentRecord[]> => (await EmployeeDocument.find({ employeeId: e._id }).sort({ createdAt: 1 }).lean<DocRow[]>()).map(toRecord);

export async function loadDocument(e: EmployeeRow, id: string): Promise<DocRow> {
  const row = await EmployeeDocument.findOne({ _id: oid(id, 'Document'), employeeId: e._id }).lean<DocRow>();
  if (!row) throw notFound('Document');
  return row;
}

/** Adds a document. The older one of the same type leaves the list and the alerts, but is kept in the database. */
export async function addDocument(e: EmployeeRow, input: Required<EmployeeDocumentInput>): Promise<EmployeeDocumentRecord> {
  const row = await EmployeeDocument.create({ ...input, employeeId: e._id });
  await EmployeeDocument.updateMany({ employeeId: e._id, type: input.type, _id: { $lt: row._id } }, { $set: { deletedAt: new Date() } });
  await audit(e, 'document_add', [{ field: 'document', from: null, to: input.type }, { field: 'expiryDate', from: null, to: input.expiryDate }]);
  return toRecord(row.toObject() as unknown as DocRow);
}

export async function updateDocument(e: EmployeeRow, before: DocRow, input: Required<UpdateEmployeeDocumentInput>): Promise<EmployeeDocumentRecord> {
  // A new expiry date starts its own alerts.
  const row = await EmployeeDocument.findOneAndUpdate({ _id: before._id }, { $set: { ...input, ...(input.expiryDate === before.expiryDate ? {} : { alerted: null }) } }, { returnDocument: 'after' }).lean<DocRow>();
  if (!row) throw notFound('Document');
  await audit(e, 'document_update', [{ field: 'document', from: before.type, to: before.type }, ...diffChanges({ ...before }, { ...row }, ['issueDate', 'expiryDate']), ...(before.number === row.number ? [] : [{ field: 'number', from: null, to: 'changed' }])]);
  return toRecord(row);
}

export async function removeDocument(e: EmployeeRow, d: DocRow): Promise<void> {
  await EmployeeDocument.updateOne({ _id: d._id }, { $set: { deletedAt: new Date() } });
  await audit(e, 'document_remove', [{ field: 'document', from: d.type, to: null }]);
}

export const assertRoom = (d: DocRow): void => {
  if (d.files.length >= MAX_DOCUMENT_FILES) throw conflict(`A document can have up to ${MAX_DOCUMENT_FILES} files`);
};
/** False when other uploads filled the document meanwhile. */
export async function addFile(e: EmployeeRow, d: DocRow, file: StoredFile): Promise<EmployeeDocumentRecord | null> {
  const row = await EmployeeDocument.findOneAndUpdate({ _id: d._id, [`files.${MAX_DOCUMENT_FILES - 1}`]: { $exists: false } }, { $push: { files: file } }, { returnDocument: 'after' }).lean<DocRow>();
  if (!row) return null;
  await audit(e, 'document_upload', [{ field: 'document', from: null, to: d.type }, { field: 'file', from: null, to: file.name }]);
  return toRecord(row);
}

export const findFile = (d: DocRow, id: string) => {
  const file = d.files.find((f) => String(f._id) === id);
  if (!file) throw notFound('File');
  return file;
};
/** The encrypted bytes go too: nothing points to them afterwards. */
export async function removeFile(app: FastifyInstance, e: EmployeeRow, d: DocRow, fileId: string): Promise<EmployeeDocumentRecord> {
  const file = findFile(d, fileId);
  const row = await EmployeeDocument.findOneAndUpdate({ _id: d._id }, { $pull: { files: { _id: file._id } } }, { returnDocument: 'after' }).lean<DocRow>();
  if (!row) throw notFound('Document');
  await audit(e, 'document_file_remove', [{ field: 'document', from: d.type, to: null }, { field: 'file', from: file.name, to: null }]);
  await app.storage.delete(file.storageKey);
  return toRecord(row);
}

// ---------------------------------------------------------------------------
// Expiry
// ---------------------------------------------------------------------------

const LAST_ALERT = Math.max(...EXPIRY_ALERT_DAYS);

/** Documents of current staff that have expired or expire in the next 60 days, the most urgent first. */
async function expiring(propertyId: Types.ObjectId | null, today: string): Promise<{ doc: DocRow; employee: EmployeeRow }[]> {
  const staff = await Employee.find({ status: { $ne: 'left' }, ...(propertyId ? { propertyId } : {}) }).lean<EmployeeRow[]>();
  const byId = new Map(staff.map((e) => [String(e._id), e]));
  const docs = await EmployeeDocument.find({ employeeId: { $in: staff.map((e) => e._id) }, expiryDate: { $gt: '', $lte: addDays(today, LAST_ALERT) } }).sort({ expiryDate: 1, _id: 1 }).lean<DocRow[]>();
  return docs.map((doc) => ({ doc, employee: byId.get(String(doc.employeeId))! }));
}

export async function expiringDocuments(app: FastifyInstance, propertyId: Types.ObjectId | null, today: string): Promise<ExpiringDocument[]> {
  const [rows, brief] = await Promise.all([expiring(propertyId, today), briefer(app)]);
  return rows.map(({ doc, employee }) => ({ id: String(doc._id), type: doc.type, number: doc.number, expiryDate: doc.expiryDate, daysLeft: daysLeft(doc.expiryDate, today), employee: brief(employee) }));
}

export async function countExpiring(propertyId: Types.ObjectId, today: string): Promise<{ expired: number; soon: number }> {
  const rows = await expiring(propertyId, today);
  const expired = rows.filter(({ doc }) => doc.expiryDate < today).length;
  return { expired, soon: rows.length - expired };
}

/**
 * Tells everyone who may see staff documents when one reaches 60, 30 or 7 days before it expires: a line in the bell for
 * each document, and one mail per property that lists them, from eight in the morning there. Runs every few minutes; the `alerted` write makes sure an alert goes out once.
 */
// ponytail: an in-process timer, like the night audit reminder; both move to the BullMQ worker when that exists.
export async function remindExpiringDocuments(app: FastifyInstance, now = new Date()): Promise<number> {
  return runAsSystem(async () => {
    let sent = 0;
    const properties = await Property.find({ status: 'active' }).select('orgId name slug timezone').lean<{ _id: Types.ObjectId; orgId: Types.ObjectId; name: string; slug: string; timezone?: string }[]>();
    for (const p of properties) {
      const { day, time } = localTime(p.timezone || 'Asia/Dubai', now);
      if (time < '08:00') continue;
      const all = await expiring(p._id, day);
      const keyOf = ({ doc }: (typeof all)[number]) => `document:${String(doc._id)}:${doc.expiryDate}:${expiryAlert(doc.expiryDate, day)}`;
      const fresh = await newKeys(all.map(keyOf));
      for (const row of all.filter((x) => fresh.has(keyOf(x)))) {
        await notify(app, { orgId: p.orgId, propertyId: p._id, kind: 'document_expiring', key: keyOf(row), path: `employees/${String(row.employee._id)}?tab=documents`, email: false, data: { employee: `${row.employee.firstName} ${row.employee.lastName}`, document: row.doc.type, date: row.doc.expiryDate, daysLeft: daysLeft(row.doc.expiryDate, day) } });
      }
      const due = all.filter(({ doc }) => expiryAlert(doc.expiryDate, day)! < (doc.alerted ?? Infinity));
      if (due.length === 0) continue;
      const people = (await peopleWith(p.orgId, p._id, 'employees.documents.view')).filter((u) => wantsEmail(u, 'document_expiring'));
      if (people.length === 0) continue;
      const mine: typeof due = [];
      for (const row of due) {
        const claimed = await EmployeeDocument.updateOne({ _id: row.doc._id, alerted: row.doc.alerted }, { $set: { alerted: expiryAlert(row.doc.expiryDate, day) } }, { timestamps: false });
        if (claimed.modifiedCount === 1) mine.push(row);
      }
      if (mine.length === 0) continue;
      const documents = mine.map(({ doc, employee }) => ({ employee: `${employee.firstName} ${employee.lastName}`, type: doc.type, date: doc.expiryDate, expired: doc.expiryDate < day }));
      const mails = await Promise.allSettled(people.map((u) => app.mailer.send(documentExpiryMail(u.email, u.locale ?? 'en', { name: u.name, property: p.name, link: `${app.env.APP_URL}/p/${p.slug}/employees?tab=documents` }, documents))));
      const failed = mails.filter((m) => m.status === 'rejected');
      sent += mails.length - failed.length;
      // Nobody was reached: the next run tries again.
      if (failed.length === mails.length) {
        for (const { doc } of mine) await EmployeeDocument.updateOne({ _id: doc._id }, { $set: { alerted: doc.alerted } }, { timestamps: false });
        app.log.error((failed[0] as PromiseRejectedResult).reason, 'document expiry mail failed');
      }
    }
    return sent;
  });
}
