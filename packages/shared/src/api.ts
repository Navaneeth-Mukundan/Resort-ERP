import { z } from 'zod';

/** Stable machine-readable error codes. The web client maps them to translated messages. */
export const ERROR_CODES = [
  'unauthenticated',
  'forbidden',
  'not_found',
  'conflict',
  'validation_failed',
  'rate_limited',
  'account_locked',
  'payload_too_large',
  'unsupported_media_type',
  'service_unavailable',
  'internal_error',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const ERROR_STATUS: Record<ErrorCode, number> = {
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  validation_failed: 422,
  rate_limited: 429,
  account_locked: 423,
  payload_too_large: 413,
  unsupported_media_type: 415,
  service_unavailable: 503,
  internal_error: 500,
};

/** Every error response: `{ error: { code, message, fields? } }`. */
export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    /** Field path → message, for validation errors (feeds react-hook-form). */
    fields?: Record<string, string>;
    /** Extra structured information for the client, such as the bookings that block a change. */
    details?: unknown;
  };
}

/** Every success response: `{ data, meta }`. Lists put paging in `meta`. */
export interface ApiSuccess<T, M = Record<string, never>> {
  data: T;
  meta: M;
}

export interface ListMeta {
  page: number;
  pageSize: number;
  total: number;
}

export type ApiList<T> = ApiSuccess<T[], ListMeta>;

export const MAX_PAGE_SIZE = 100;
export const DEFAULT_PAGE_SIZE = 25;

/** Query-string contract of every list endpoint. */
export const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
  /** `field:asc` or `field:desc`, comma-separated for several. */
  sort: z.string().optional(),
  q: z.string().trim().max(200).optional(),
});
export type ListQuery = z.infer<typeof listQuerySchema>;

export interface HealthStatus {
  status: 'ok';
  product: string;
  db: { ok: boolean; latencyMs?: number };
}

export interface AuditLogEntry {
  id: string;
  action: string;
  entity: string;
  entityId: string;
  actorId: string | null;
  propertyId: string | null;
  changes: { field: string; from: unknown; to: unknown }[];
  createdAt: string;
}

export interface FileRecord {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  createdAt: string;
}

export interface SignedFileUrl {
  url: string;
  expiresAt: string;
}
