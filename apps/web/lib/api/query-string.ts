export type QueryValue = string | number | boolean | Date | null | undefined | QueryValue[] | { [key: string]: QueryValue };
export type QueryParams = Record<string, QueryValue>;

function scalar(value: Exclude<QueryValue, QueryValue[] | { [key: string]: QueryValue }>): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

/**
 * Serializes the API's list contract: arrays become comma lists and nested objects become bracket keys, so
 * `{ page: 2, filter: { status: ['confirmed', 'tentative'], nights: { gte: 3 } } }` is
 * `page=2&filter[status]=confirmed,tentative&filter[nights][gte]=3`. Empty values are dropped.
 */
export function buildQuery(params: QueryParams | undefined): string {
  const pairs: [string, string][] = [];
  const walk = (key: string, value: QueryValue): void => {
    if (value === undefined || value === null || value === '') return;
    if (Array.isArray(value)) {
      const items = value.filter((v) => v !== undefined && v !== null && v !== '');
      if (items.length > 0) pairs.push([key, items.map((v) => scalar(v as never)).join(',')]);
    } else if (typeof value === 'object' && !(value instanceof Date)) {
      for (const [inner, v] of Object.entries(value)) walk(`${key}[${inner}]`, v);
    } else {
      pairs.push([key, scalar(value)]);
    }
  };
  for (const [key, value] of Object.entries(params ?? {})) walk(key, value);
  // Brackets and commas stay readable in the URL; everything else is encoded.
  return pairs
    .map(([k, v]) => `${encodeURIComponent(k).replace(/%5B/g, '[').replace(/%5D/g, ']')}=${encodeURIComponent(v).replace(/%2C/g, ',')}`)
    .join('&');
}
