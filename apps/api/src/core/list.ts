import { Types } from 'mongoose';
import type { QueryFilter, Model } from 'mongoose';
import { MAX_PAGE_SIZE, listQuerySchema } from '@resort/shared';
import type { ListMeta } from '@resort/shared';
import { invalid } from './errors';

export type FilterKind = 'string' | 'number' | 'boolean' | 'date' | 'objectId';

export interface ListConfig {
  /** Fields the client may sort by. */
  sortable: readonly string[];
  /** Fields the client may filter by, and how to read their values. */
  filterable: Readonly<Record<string, FilterKind>>;
  /** String fields `q` searches (case-insensitive contains). */
  searchable?: readonly string[];
  /** Used when the client sends no `sort`, e.g. `-createdAt`. */
  defaultSort?: string;
}

export interface ParsedList {
  page: number;
  pageSize: number;
  skip: number;
  sort: Record<string, 1 | -1>;
  filter: QueryFilter<unknown>;
}

const OPERATORS = { gt: '$gt', gte: '$gte', lt: '$lt', lte: '$lte' } as const;
const FILTER_KEY = /^filter\[([\w.]+)\](?:\[(gt|gte|lt|lte)\])?$/;

const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function coerce(kind: FilterKind, raw: string): unknown {
  switch (kind) {
    case 'string':
      return raw;
    case 'number': {
      const n = Number(raw);
      if (raw.trim() === '' || !Number.isFinite(n)) throw new Error('Expected a number');
      return n;
    }
    case 'boolean':
      if (raw === 'true') return true;
      if (raw === 'false') return false;
      throw new Error('Expected true or false');
    case 'date': {
      const d = new Date(raw);
      if (Number.isNaN(d.getTime())) throw new Error('Expected an ISO date');
      return d;
    }
    case 'objectId':
      if (!Types.ObjectId.isValid(raw) || raw.length !== 24) throw new Error('Expected an id');
      return new Types.ObjectId(raw);
  }
}

/**
 * Reads the list contract from a raw query string object:
 *   ?page=2&pageSize=25&sort=createdAt:desc,name&q=layla&filter[status]=confirmed,tentative&filter[nights][gte]=3
 * Anything not whitelisted by `config` is rejected with a 422 that names the field.
 */
export function parseListQuery(query: Record<string, unknown>, config: ListConfig): ParsedList {
  const fields: Record<string, string> = {};
  const base = listQuerySchema.safeParse(query);
  if (!base.success) {
    for (const issue of base.error.issues) fields[String(issue.path[0] ?? 'query')] = issue.message;
    throw invalid(fields);
  }
  const { page, pageSize, q } = base.data;
  const sortText = base.data.sort ?? config.defaultSort;

  const sort: Record<string, 1 | -1> = {};
  for (const part of sortText ? sortText.split(',') : []) {
    const desc = part.startsWith('-');
    const [rawField = '', dir] = (desc ? part.slice(1) : part).split(':');
    const direction = dir === 'desc' || desc ? -1 : 1;
    if (!config.sortable.includes(rawField)) fields.sort = `Cannot sort by "${rawField}"`;
    else sort[rawField] = direction;
  }
  sort._id ??= sort[Object.keys(sort)[0] ?? ''] ?? 1; // stable order for paging

  const filter: Record<string, unknown> = {};
  const and: Record<string, unknown>[] = [];
  for (const [key, value] of Object.entries(query)) {
    if (!key.startsWith('filter[')) continue;
    const match = FILTER_KEY.exec(key);
    const field = match?.[1];
    const kind = field ? config.filterable[field] : undefined;
    if (!match || !field || !kind) {
      fields[key] = 'This filter is not supported';
      continue;
    }
    const raw = Array.isArray(value) ? value.join(',') : typeof value === 'string' ? value : '';
    const op = match[2] as keyof typeof OPERATORS | undefined;
    try {
      if (op) {
        if (kind === 'string' || kind === 'boolean' || kind === 'objectId') throw new Error('Range filters need a number or date');
        and.push({ [field]: { [OPERATORS[op]]: coerce(kind, raw) } });
      } else {
        const values = raw.split(',').map((v) => coerce(kind, v.trim()));
        and.push({ [field]: values.length === 1 ? values[0] : { $in: values } });
      }
    } catch (e) {
      fields[key] = e instanceof Error ? e.message : 'Invalid value';
    }
  }

  if (q && config.searchable?.length) {
    const rx = new RegExp(escapeRegex(q), 'i');
    and.push({ $or: config.searchable.map((f) => ({ [f]: rx })) });
  }
  if (and.length > 0) filter.$and = and;

  if (Object.keys(fields).length > 0) throw invalid(fields);
  return { page, pageSize: Math.min(pageSize, MAX_PAGE_SIZE), skip: (page - 1) * pageSize, sort, filter };
}

/** Runs a parsed list against a (tenant-scoped) model and returns `{ data, meta }`. */
export async function runList<T, R = unknown>(
  model: Model<T>,
  parsed: ParsedList,
  options: { baseFilter?: QueryFilter<T>; map?: (row: Record<string, unknown>) => R } = {},
): Promise<{ data: R[]; meta: ListMeta }> {
  const baseFilter = options.baseFilter ?? {};
  const where = { $and: [baseFilter, parsed.filter] } as QueryFilter<T>;
  const [data, total] = await Promise.all([
    model.find(where).sort(parsed.sort).skip(parsed.skip).limit(parsed.pageSize).lean(),
    model.countDocuments(where),
  ]);
  const map = options.map ?? ((row: Record<string, unknown>) => row as R);
  return { data: (data as unknown as Record<string, unknown>[]).map(map), meta: { page: parsed.page, pageSize: parsed.pageSize, total } };
}
