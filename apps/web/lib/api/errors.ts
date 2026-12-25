import type { ApiErrorBody, ErrorCode } from '@resort/shared';

/** Everything the server can say, plus the failures that never reach it. */
export type ApiErrorCode = ErrorCode | 'network' | 'timeout' | 'offline' | 'aborted' | 'unknown';

/** The one error type the client throws. Pages and hooks never see a raw Response. */
export class ApiError extends Error {
  readonly code: ApiErrorCode;
  /** HTTP status, or 0 when the request never got an answer. */
  readonly status: number;
  /** Field path → message for 422s (feeds forms). */
  readonly fields: Record<string, string> | undefined;
  /** For 429: how long the server asked us to wait. */
  readonly retryAfterMs: number | undefined;
  /** Structured extra information from the server, for example the bookings that block a change. */
  readonly details: unknown;

  constructor(
    code: ApiErrorCode,
    status: number,
    message: string,
    extra: { fields?: Record<string, string> | undefined; retryAfterMs?: number | undefined; details?: unknown } = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.fields = extra.fields;
    this.retryAfterMs = extra.retryAfterMs;
    this.details = extra.details;
  }

  /** True when the caller cancelled the request (navigation, query cancellation): not worth showing. */
  get aborted(): boolean {
    return this.code === 'aborted';
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

const STATUS_CODES: Record<number, ErrorCode> = {
  401: 'unauthenticated',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  413: 'payload_too_large',
  415: 'unsupported_media_type',
  422: 'validation_failed',
  429: 'rate_limited',
  503: 'service_unavailable',
};

function isErrorBody(body: unknown): body is ApiErrorBody {
  const error = (body as ApiErrorBody | null)?.error;
  return typeof error === 'object' && error !== null && typeof error.code === 'string';
}

/** Retry-After as milliseconds: either delta-seconds or an HTTP date. */
export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

export function errorFromResponse(status: number, body: unknown, retryAfter: string | null): ApiError {
  const retryAfterMs = parseRetryAfter(retryAfter);
  if (isErrorBody(body)) {
    const { code, message, fields, details } = body.error;
    return new ApiError(code, status, message, { fields, retryAfterMs, details });
  }
  const code = STATUS_CODES[status] ?? (status >= 500 ? 'internal_error' : 'unknown');
  return new ApiError(code, status, `Request failed with status ${status}`, { retryAfterMs });
}

/** Field errors from a 422, ready for a form library's `setError` loop. Empty for any other error. */
export function fieldErrors(error: unknown): Record<string, string> {
  return isApiError(error) && error.code === 'validation_failed' ? { ...error.fields } : {};
}
