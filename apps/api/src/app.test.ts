import { describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { loadEnv } from './core/env';

describe('api', () => {
  it('serves the health endpoint in the response envelope', async () => {
    const app = buildApp(loadEnv({ NODE_ENV: 'test' }));
    const res = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ data: { status: 'ok', product: 'Resort OS' }, meta: {} });
  });
  it('rejects an invalid environment', () => {
    expect(() => loadEnv({ API_PORT: 'abc' })).toThrow(/Invalid environment/);
  });
});
