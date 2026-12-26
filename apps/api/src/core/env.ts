import { z } from 'zod';

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v === '' ? undefined : v));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** Network interface the API listens on. `127.0.0.1` keeps it to this machine. */
  API_HOST: z.string().min(1).default('0.0.0.0'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  APP_URL: z.string().url().default('http://localhost:3000'),
  API_URL: z.string().url().default('http://localhost:4000'),
  MONGODB_URI: optionalString,
  REDIS_URL: optionalString,
  /** HS256 signing key for access tokens and signed file links. At least 32 characters. */
  JWT_SECRET: optionalString,
  COOKIE_SECRET: optionalString,
  /** 32 random bytes (base64 or 64 hex characters). Encrypts guest ID images at rest. Required in production; in development and tests a key is derived from JWT_SECRET (with a startup warning). */
  ID_ENCRYPTION_KEY: optionalString,
  /** Local disk root for uploads (the S3 adapter replaces this later). */
  UPLOAD_DIR: z.string().min(1).default('./uploads'),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(10),
  FILE_URL_TTL_SECONDS: z.coerce.number().int().min(10).max(3600).default(300),
  /** Refresh cookie `Secure` flag. On by default everywhere (browsers allow it on http://localhost); set false only for plain-http non-localhost dev. */
  COOKIE_SECURE: z.enum(['true', 'false']).optional().transform((v) => (v === undefined ? undefined : v === 'true')),
  /** Turn off only in tests that are not about rate limiting. */
  RATE_LIMIT_ENABLED: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  /** Lets webhooks call this machine and private networks over plain http. For development and tests only. */
  WEBHOOK_ALLOW_PRIVATE: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  // S3 settings are read by the S3 adapter once it exists.
  S3_ENDPOINT: optionalString,
  S3_REGION: optionalString,
  S3_BUCKET: optionalString,
  S3_ACCESS_KEY_ID: optionalString,
  S3_SECRET_ACCESS_KEY: optionalString,
  /** `console` logs mail instead of sending it. `resend` is not built yet and falls back to console. */
  MAIL_PROVIDER: z.enum(['console', 'resend']).default('console'),
  MAIL_API_KEY: optionalString,
  MAIL_FROM: z.string().default('Resort OS <no-reply@localhost>'),
}).superRefine((value, ctx) => {
  if (value.NODE_ENV === 'production' && !value.ID_ENCRYPTION_KEY) {
    ctx.addIssue({
      code: 'custom',
      path: ['ID_ENCRYPTION_KEY'],
      message: 'is required in production (32 random bytes, base64: openssl rand -base64 32)',
    });
  }
});

export type Env = z.infer<typeof schema>;

/** Validates environment variables once, failing fast with a readable message. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment: ${issues}`);
  }
  return parsed.data;
}
