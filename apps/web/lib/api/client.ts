import type { ApiSuccess, ListMeta } from '@resort/shared';
import { ApiError, errorFromResponse } from './errors';
import { buildQuery } from './query-string';
import type { QueryParams } from './query-string';

/**
 * The ONLY place in the web app that calls `fetch` (enforced by lint). It owns: base URL, cookies, JSON and
 * FormData bodies, timeouts, the 401 refresh-once flow, 403 / 429 / 5xx handling, offline and aborted requests,
 * and it always throws one error type, ApiError.
 */

export interface ApiHandlers {
  /** Refresh failed or the session is gone: send the user to sign in. */
  onSessionExpired?: () => void;
  /** 403: the user lacks permission. They stay on the page; show a notice. */
  onForbidden?: (error: ApiError) => void;
}

export interface ApiConfig {
  baseUrl: string;
  timeoutMs: number;
  /** Timeout for FormData uploads. */
  uploadTimeoutMs: number;
  /** GET retries on 5xx / network errors, with exponential backoff from this delay. */
  retryBaseDelayMs: number;
  maxGetRetries: number;
  /** Longest Retry-After the client will wait out by itself before retrying a GET. */
  maxAutoRetryAfterMs: number;
  refreshPath: string;
}

const config: ApiConfig = {
  baseUrl: process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000',
  timeoutMs: 15_000,
  uploadTimeoutMs: 120_000,
  retryBaseDelayMs: 300,
  maxGetRetries: 2,
  maxAutoRetryAfterMs: 5_000,
  refreshPath: '/api/v1/auth/refresh',
};

/** Shown to people who connect something to the API. */
export const API_URL = config.baseUrl;

let handlers: ApiHandlers = {};
let accessToken: string | null = null;
let refreshing: Promise<boolean> | null = null;

/** Override defaults (tests, or a different API origin). */
export function configureApi(overrides: Partial<ApiConfig>): void {
  Object.assign(config, overrides);
}

export function setApiHandlers(next: ApiHandlers): void {
  handlers = next;
}

/** The short-lived access token, held in memory only (never localStorage). */
export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface RequestOptions {
  query?: QueryParams;
  body?: unknown;
  signal?: AbortSignal | undefined;
  /** Override the default timeout. */
  timeoutMs?: number;
  /** `false` for public endpoints (login, reset): a 401 there is an answer, not an expired session. */
  auth?: false;
  /** The answer is a file, not JSON (errors still are). */
  file?: true;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** One network attempt: returns the parsed envelope or throws ApiError. Never retries by itself. */
async function attempt(method: HttpMethod, path: string, options: RequestOptions): Promise<unknown> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new ApiError('offline', 0, 'You appear to be offline');
  }

  const isForm = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const timeoutMs = options.timeoutMs ?? (isForm ? config.uploadTimeoutMs : config.timeoutMs);
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), timeoutMs);
  const signals = [timeout.signal, ...(options.signal ? [options.signal] : [])];
  const signal = signals.length > 1 ? AbortSignal.any(signals) : timeout.signal;

  const headers: Record<string, string> = { accept: 'application/json' };
  if (accessToken) headers.authorization = `Bearer ${accessToken}`;
  let body: BodyInit | undefined;
  if (options.body !== undefined) {
    if (isForm) body = options.body as FormData; // the browser sets the multipart boundary
    else {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(options.body);
    }
  }

  const query = buildQuery(options.query);
  const url = `${config.baseUrl}${path}${query ? `?${query}` : ''}`;

  let response: Response;
  try {
    response = await fetch(url, { method, headers, body, signal, credentials: 'include' });
  } catch (cause) {
    if (options.signal?.aborted) throw new ApiError('aborted', 0, 'Request was cancelled');
    if (timeout.signal.aborted) throw new ApiError('timeout', 0, 'The request took too long');
    throw new ApiError('network', 0, cause instanceof Error ? cause.message : 'Network error');
  } finally {
    clearTimeout(timer);
  }

  if (options.file && response.ok) return { data: await response.blob(), meta: {} };
  const text = await response.text().catch(() => '');
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }
  if (!response.ok) throw errorFromResponse(response.status, parsed, response.headers.get('retry-after'));
  return parsed ?? { data: null, meta: {} };
}

/** Single-flight refresh: concurrent 401s share one refresh call. */
function refreshSession(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const result = (await attempt('POST', config.refreshPath, {})) as ApiSuccess<{ accessToken?: string }>;
      if (result.data?.accessToken) setAccessToken(result.data.accessToken);
      return true;
    } catch {
      setAccessToken(null);
      return false;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

async function send(method: HttpMethod, path: string, options: RequestOptions): Promise<unknown> {
  let refreshed = false;
  let retries = 0;
  for (;;) {
    try {
      return await attempt(method, path, options);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;

      if (error.code === 'unauthenticated' && path !== config.refreshPath && options.auth !== false) {
        if (!refreshed && (await refreshSession())) {
          refreshed = true;
          continue; // one retry with the new token
        }
        handlers.onSessionExpired?.();
        throw error;
      }
      if (error.code === 'forbidden') {
        handlers.onForbidden?.(error);
        throw error;
      }

      const canRetry = method === 'GET' && retries < config.maxGetRetries;
      if (canRetry && error.code === 'rate_limited' && (error.retryAfterMs ?? 0) <= config.maxAutoRetryAfterMs) {
        await sleep(error.retryAfterMs ?? config.retryBaseDelayMs);
        retries++;
        continue;
      }
      const transient = error.status >= 500 || error.code === 'network' || error.code === 'timeout';
      if (canRetry && transient) {
        await sleep(config.retryBaseDelayMs * 2 ** retries);
        retries++;
        continue;
      }
      throw error;
    }
  }
}

/** Full envelope `{ data, meta }`: used for lists, which need `meta`. */
export async function requestEnvelope<T, M = Record<string, never>>(
  method: HttpMethod,
  path: string,
  options: RequestOptions = {},
): Promise<ApiSuccess<T, M>> {
  return (await send(method, path, options)) as ApiSuccess<T, M>;
}

async function request<T>(method: HttpMethod, path: string, options: RequestOptions = {}): Promise<T> {
  return (await requestEnvelope<T>(method, path, options)).data;
}

export const api = {
  get: <T>(path: string, options?: Omit<RequestOptions, 'body'>) => request<T>('GET', path, options),
  post: <T>(path: string, options?: RequestOptions) => request<T>('POST', path, options),
  put: <T>(path: string, options?: RequestOptions) => request<T>('PUT', path, options),
  patch: <T>(path: string, options?: RequestOptions) => request<T>('PATCH', path, options),
  delete: <T>(path: string, options?: RequestOptions) => request<T>('DELETE', path, options),
  /** A file the server makes on request. */
  file: (path: string, options?: Omit<RequestOptions, 'body'>) => request<Blob>('GET', path, { ...options, file: true }),
  /** List endpoint: rows plus `{ page, pageSize, total }`. */
  list: <T>(path: string, options?: Omit<RequestOptions, 'body'>) =>
    requestEnvelope<T[], ListMeta>('GET', path, options),
};
