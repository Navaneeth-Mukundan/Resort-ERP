import type { QueryParams, QueryValue } from './query-string';

/** Query contract of every list endpoint: `?page&pageSize&sort=field:asc&q&filter[x]=…`. */
export interface ListParams {
  page?: number;
  pageSize?: number;
  /** `field:asc`, `field:desc`, or several separated by commas. */
  sort?: string;
  q?: string;
  /** `{ status: ['confirmed', 'tentative'], nights: { gte: 3 } }` */
  filter?: Record<string, QueryValue>;
}

export function listQuery(params: ListParams): QueryParams {
  return { page: params.page, pageSize: params.pageSize, sort: params.sort, q: params.q, filter: params.filter };
}
