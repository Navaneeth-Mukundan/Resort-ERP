import { ERROR_STATUS } from '@resort/shared';
import type { ApiErrorBody, ErrorCode } from '@resort/shared';

/** An error the API means to send to the client, in the standard envelope. */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly fields: Record<string, string> | undefined;
  /** Sent as the Retry-After header (locked accounts, rate limits). */
  readonly retryAfterSeconds: number | undefined;
  /** Structured extra information for the client (for example the bookings that block a change). */
  readonly details: unknown;

  constructor(code: ErrorCode, message: string, fields?: Record<string, string>, retryAfterSeconds?: number, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.fields = fields;
    this.retryAfterSeconds = retryAfterSeconds;
    this.details = details;
  }

  get statusCode(): number {
    return ERROR_STATUS[this.code];
  }

  toBody(): ApiErrorBody {
    return {
      error: { code: this.code, message: this.message, ...(this.fields ? { fields: this.fields } : {}), ...(this.details !== undefined ? { details: this.details } : {}) },
    };
  }
}

export const unauthenticated = (message = 'Sign in to continue'): AppError =>
  new AppError('unauthenticated', message);
export const forbidden = (message = 'You do not have permission to do this'): AppError =>
  new AppError('forbidden', message);
export const notFound = (what = 'Resource'): AppError => new AppError('not_found', `${what} not found`);
export const conflict = (message: string): AppError => new AppError('conflict', message);
export const invalid = (fields: Record<string, string>, message = 'Some fields are not valid'): AppError =>
  new AppError('validation_failed', message, fields);
