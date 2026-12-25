import type { ApiSuccess } from '@resort/shared';

/** Success envelope: `{ data, meta }`. */
export function ok<T, M extends object = Record<string, never>>(data: T, meta?: M): ApiSuccess<T, M> {
  return { data, meta: (meta ?? {}) as M };
}
