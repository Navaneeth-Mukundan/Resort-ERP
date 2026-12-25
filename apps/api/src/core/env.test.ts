import { describe, expect, it } from 'vitest';
import { loadEnv } from './env';

describe('env', () => {
  it('applies defaults', () => {
    const env = loadEnv({ NODE_ENV: 'test' });
    expect(env.API_PORT).toBe(4000);
    expect(env.MAIL_PROVIDER).toBe('console');
    expect(env.UPLOAD_DIR).toBe('./uploads');
  });
  it('treats empty strings as unset', () => {
    expect(loadEnv({ MONGODB_URI: '' }).MONGODB_URI).toBeUndefined();
  });
  it('rejects an invalid environment', () => {
    expect(() => loadEnv({ API_PORT: 'abc' })).toThrow(/Invalid environment/);
  });

  it('requires ID_ENCRYPTION_KEY in production only', () => {
    expect(() => loadEnv({ NODE_ENV: 'production' })).toThrow(/ID_ENCRYPTION_KEY/);
    expect(loadEnv({ NODE_ENV: 'production', ID_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64') }).ID_ENCRYPTION_KEY).toBeTruthy();
    expect(loadEnv({ NODE_ENV: 'development' }).ID_ENCRYPTION_KEY).toBeUndefined();
    expect(loadEnv({ NODE_ENV: 'test' }).ID_ENCRYPTION_KEY).toBeUndefined();
  });
});
