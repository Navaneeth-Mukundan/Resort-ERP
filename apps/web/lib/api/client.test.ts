import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, configureApi, setAccessToken, setApiHandlers } from './client';
import { ApiError, fieldErrors, parseRetryAfter } from './errors';
import { buildQuery } from './query-string';

type Reply = { status?: number; body?: unknown; headers?: Record<string, string> } | Error;

const fetchMock = vi.fn<typeof fetch>();

function reply(r: Reply): Response | Promise<never> {
  if (r instanceof Error) return Promise.reject(r) as Promise<never>;
  const { status = 200, body, headers } = r;
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers });
}

/** Queue replies in order; each fetch call takes the next one. */
function script(...replies: Reply[]) {
  for (const r of replies) fetchMock.mockImplementationOnce(async () => reply(r));
}

const onSessionExpired = vi.fn();
const onForbidden = vi.fn();

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  onSessionExpired.mockReset();
  onForbidden.mockReset();
  setApiHandlers({ onSessionExpired, onForbidden });
  setAccessToken(null);
  configureApi({ baseUrl: 'http://api.test', retryBaseDelayMs: 0, timeoutMs: 15_000, maxGetRetries: 2 });
});
afterEach(() => vi.unstubAllGlobals());

const lastCall = () => {
  const [url, init] = fetchMock.mock.calls.at(-1) ?? [];
  return { url: String(url), init: (init ?? {}) as RequestInit & { headers: Record<string, string> } };
};

describe('requests', () => {
  it('unwraps the envelope, sends cookies and the bearer token, and builds the query', async () => {
    setAccessToken('tok');
    script({ body: { data: { id: 1 }, meta: {} } });
    const data = await api.get<{ id: number }>('/api/v1/things', { query: { page: 2, filter: { status: ['a', 'b'], n: { gte: 3 } } } });
    expect(data).toEqual({ id: 1 });
    const { url, init } = lastCall();
    expect(url).toBe('http://api.test/api/v1/things?page=2&filter[status]=a,b&filter[n][gte]=3');
    expect(init.credentials).toBe('include');
    expect(init.headers.authorization).toBe('Bearer tok');
  });

  it('list returns rows and paging meta', async () => {
    script({ body: { data: [{ id: 1 }], meta: { page: 1, pageSize: 25, total: 1 } } });
    const result = await api.list<{ id: number }>('/api/v1/things');
    expect(result.data).toEqual([{ id: 1 }]);
    expect(result.meta).toEqual({ page: 1, pageSize: 25, total: 1 });
  });

  it('sends JSON bodies with a content type, and FormData untouched', async () => {
    script({ body: { data: {}, meta: {} } }, { body: { data: {}, meta: {} } });
    await api.post('/api/v1/a', { body: { x: 1 } });
    expect(lastCall().init.headers['content-type']).toBe('application/json');
    expect(lastCall().init.body).toBe('{"x":1}');
    const form = new FormData();
    form.append('file', new Blob(['x']), 'x.png');
    await api.post('/api/v1/b', { body: form });
    expect(lastCall().init.body).toBe(form);
    expect(lastCall().init.headers['content-type']).toBeUndefined();
  });
});

describe('errors', () => {
  it('maps the error envelope to one ApiError', async () => {
    script({ status: 409, body: { error: { code: 'conflict', message: 'dup' } } });
    const error = await api.post('/api/v1/a', { body: {} }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ code: 'conflict', status: 409 });
  });

  it('exposes 422 field errors for forms', async () => {
    script({ status: 422, body: { error: { code: 'validation_failed', message: 'x', fields: { email: 'Invalid', 'guest.name': 'Required' } } } });
    const error = await api.post('/api/v1/a', { body: {} }).catch((e: unknown) => e);
    expect(fieldErrors(error)).toEqual({ email: 'Invalid', 'guest.name': 'Required' });
    expect(fieldErrors(new Error('other'))).toEqual({});
  });

  it('falls back to the status when the body is not an envelope', async () => {
    script({ status: 404 }, { status: 502 });
    expect(await api.post('/a').catch((e: unknown) => e)).toMatchObject({ code: 'not_found', status: 404 });
    expect(await api.post('/b').catch((e: unknown) => e)).toMatchObject({ code: 'internal_error', status: 502 });
  });

  it('403 calls the handler once and stays', async () => {
    script({ status: 403, body: { error: { code: 'forbidden', message: 'no' } } });
    await expect(api.get('/api/v1/a')).rejects.toMatchObject({ code: 'forbidden' });
    expect(onForbidden).toHaveBeenCalledTimes(1);
    expect(onSessionExpired).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('429 exposes retry-after', async () => {
    script({ status: 429, headers: { 'retry-after': '30' }, body: { error: { code: 'rate_limited', message: 'slow' } } });
    const error = (await api.post('/api/v1/a').catch((e: unknown) => e)) as ApiError;
    expect(error.code).toBe('rate_limited');
    expect(error.retryAfterMs).toBe(30_000);
    expect(parseRetryAfter('Wed, 21 Oct 2026 07:28:30 GMT', Date.parse('Wed, 21 Oct 2026 07:28:00 GMT'))).toBe(30_000);
    expect(parseRetryAfter(null)).toBeUndefined();
  });

  it('a short 429 on a GET is waited out and retried once', async () => {
    script(
      { status: 429, headers: { 'retry-after': '0' }, body: { error: { code: 'rate_limited', message: 'slow' } } },
      { body: { data: 'ok', meta: {} } },
    );
    expect(await api.get('/api/v1/a')).toBe('ok');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('retries', () => {
  const boom = { status: 500, body: { error: { code: 'internal_error', message: 'x' } } };

  it('retries a failing GET twice, then gives up', async () => {
    script(boom, boom, boom, boom);
    await expect(api.get('/api/v1/a')).rejects.toMatchObject({ code: 'internal_error' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('returns as soon as a retry succeeds', async () => {
    script(boom, { body: { data: 'fine', meta: {} } });
    expect(await api.get('/api/v1/a')).toBe('fine');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('never retries writes', async () => {
    script(boom, boom);
    await expect(api.post('/api/v1/a', { body: {} })).rejects.toBeInstanceOf(ApiError);
    await expect(api.delete('/api/v1/a')).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retries network errors on GET and reports them as network', async () => {
    script(new TypeError('Failed to fetch'), new TypeError('Failed to fetch'), new TypeError('Failed to fetch'));
    await expect(api.get('/api/v1/a')).rejects.toMatchObject({ code: 'network', status: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('does not retry 4xx', async () => {
    script({ status: 404, body: { error: { code: 'not_found', message: 'x' } } });
    await expect(api.get('/api/v1/a')).rejects.toMatchObject({ code: 'not_found' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('401 refresh', () => {
  const unauth = { status: 401, body: { error: { code: 'unauthenticated', message: 'no' } } };

  it('refreshes once, retries the request with the new token', async () => {
    script(unauth, { body: { data: { accessToken: 'new' }, meta: {} } }, { body: { data: 'secret', meta: {} } });
    expect(await api.get('/api/v1/a')).toBe('secret');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[1]?.[0]).toBe('http://api.test/api/v1/auth/refresh');
    expect(lastCall().init.headers.authorization).toBe('Bearer new');
    expect(onSessionExpired).not.toHaveBeenCalled();
  });

  it('shares one refresh between concurrent 401s', async () => {
    let refreshCalls = 0;
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) {
        refreshCalls++;
        return reply({ body: { data: { accessToken: 'new' }, meta: {} } }) as Response;
      }
      return reply(refreshCalls === 0 ? unauth : { body: { data: url, meta: {} } }) as Response;
    });
    const results = await Promise.all([api.get('/api/v1/a'), api.get('/api/v1/b'), api.get('/api/v1/c')]);
    expect(results).toHaveLength(3);
    expect(refreshCalls).toBe(1);
  });

  it('when refresh fails: clears the token, calls the session handler once, throws', async () => {
    setAccessToken('stale');
    script(unauth, unauth);
    await expect(api.get('/api/v1/a')).rejects.toMatchObject({ code: 'unauthenticated' });
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    script({ body: { data: 1, meta: {} } });
    await api.get('/api/v1/b');
    expect(lastCall().init.headers.authorization).toBeUndefined();
  });

  it('does not loop: a 401 after a successful refresh ends the session', async () => {
    script(unauth, { body: { data: { accessToken: 'new' }, meta: {} } }, unauth);
    await expect(api.get('/api/v1/a')).rejects.toMatchObject({ code: 'unauthenticated' });
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe('public endpoints', () => {
  it('a 401 from login is an answer, not an expired session: no refresh, no redirect', async () => {
    script({ status: 401, body: { error: { code: 'unauthenticated', message: 'Invalid email or password' } } });
    await expect(api.post('/api/v1/auth/login', { body: {}, auth: false })).rejects.toMatchObject({ code: 'unauthenticated' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onSessionExpired).not.toHaveBeenCalled();
  });

  it('a locked account exposes how long to wait', async () => {
    script({ status: 423, headers: { 'retry-after': '900' }, body: { error: { code: 'account_locked', message: 'locked' } } });
    const error = (await api.post('/api/v1/auth/login', { body: {}, auth: false }).catch((e: unknown) => e)) as ApiError;
    expect(error).toMatchObject({ code: 'account_locked', status: 423, retryAfterMs: 900_000 });
  });
});

describe('offline, abort, timeout', () => {
  it('fails fast when the browser is offline', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    await expect(api.get('/api/v1/a')).rejects.toMatchObject({ code: 'offline' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports a cancelled request as aborted, without retrying', async () => {
    const controller = new AbortController();
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );
    const pending = api.get('/api/v1/a', { signal: controller.signal }).catch((e: unknown) => e);
    controller.abort();
    const error = (await pending) as ApiError;
    expect(error.aborted).toBe(true);
    expect(error.code).toBe('aborted');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('times out slow requests', async () => {
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );
    await expect(api.post('/api/v1/a', { body: {}, timeoutMs: 10 })).rejects.toMatchObject({ code: 'timeout' });
  });
});

describe('buildQuery', () => {
  it('drops empty values and encodes the rest', () => {
    expect(buildQuery({ q: 'a b&c', page: 1, empty: '', none: undefined, nil: null, list: [] })).toBe('q=a%20b%26c&page=1');
    expect(buildQuery({ filter: { d: new Date('2026-12-25T00:00:00Z') } })).toBe('filter[d]=2026-12-25T00%3A00%3A00.000Z');
    expect(buildQuery(undefined)).toBe('');
  });
});
