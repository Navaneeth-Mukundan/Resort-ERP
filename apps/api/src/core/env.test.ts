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
});
