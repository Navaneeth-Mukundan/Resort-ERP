import type { FastifyError, FastifyInstance } from 'fastify';
import mongoose from 'mongoose';
import { ZodError } from 'zod';
import { AppError } from '../core/errors';
import { TenantContextError, TenantViolationError } from '../tenancy/context';

function zodFields(error: ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const path = issue.path.join('.') || '_';
    fields[path] ??= issue.message;
  }
  return fields;
}

/** Turns every failure into `{ error: { code, message, fields? } }`; unknown errors never leak details. */
export function registerErrorHandling(app: FastifyInstance): void {
  app.setNotFoundHandler((request, reply) => {
    void reply.status(404).send(new AppError('not_found', `Route ${request.method} ${request.url.split('?')[0]} not found`).toBody());
  });

  app.setErrorHandler((error: FastifyError | Error, request, reply) => {
    const send = (e: AppError) => {
      if (e.retryAfterSeconds !== undefined) void reply.header('retry-after', String(e.retryAfterSeconds));
      return reply.status(e.statusCode).send(e.toBody());
    };

    if (error instanceof AppError) return send(error);
    if (error instanceof ZodError) {
      return send(new AppError('validation_failed', 'Some fields are not valid', zodFields(error)));
    }
    if (error instanceof mongoose.Error.ValidationError) {
      const fields = Object.fromEntries(Object.entries(error.errors).map(([k, v]) => [k, v.message]));
      return send(new AppError('validation_failed', 'Some fields are not valid', fields));
    }
    if (error instanceof mongoose.Error.CastError) {
      return send(new AppError('validation_failed', 'Some fields are not valid', { [error.path]: 'Invalid value' }));
    }
    if ((error as { code?: unknown }).code === 11000) {
      return send(new AppError('conflict', 'This record already exists'));
    }
    if (error instanceof TenantViolationError) {
      request.log.warn({ err: error }, 'tenant violation');
      return send(new AppError('forbidden', 'You do not have permission to do this'));
    }
    if (error instanceof TenantContextError) {
      request.log.error({ err: error }, 'tenant context missing');
      return send(new AppError('internal_error', 'Something went wrong'));
    }

    const fastifyCode = (error as FastifyError).code;
    const status = (error as FastifyError).statusCode ?? 500;
    if (fastifyCode === 'FST_REQ_FILE_TOO_LARGE' || status === 413) {
      return send(new AppError('payload_too_large', 'The upload is too large'));
    }
    if (status === 415) return send(new AppError('unsupported_media_type', 'Unsupported content type'));
    if (status === 429) {
      const wait = Number(reply.getHeader('retry-after'));
      return send(new AppError('rate_limited', 'Too many requests, try again shortly', undefined, Number.isFinite(wait) ? wait : undefined));
    }
    if (status >= 400 && status < 500) {
      return send(new AppError('validation_failed', 'The request could not be understood'));
    }

    request.log.error({ err: error }, 'unhandled error');
    if (mongoose.connection.readyState !== mongoose.ConnectionStates.connected) return send(new AppError('service_unavailable', 'The database is not reachable'));
    return send(new AppError('internal_error', 'Something went wrong'));
  });
}
