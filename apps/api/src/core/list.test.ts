import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import type { AppError } from './errors';
import { parseListQuery } from './list';
import type { ListConfig } from './list';

const config: ListConfig = {
  sortable: ['createdAt', 'name'],
  filterable: { status: 'string', nights: 'number', arrival: 'date', paid: 'boolean', guestId: 'objectId' },
  searchable: ['name', 'email'],
  defaultSort: 'createdAt:desc',
};

const fieldsOf = (query: Record<string, unknown>) => {
  try {
    parseListQuery(query, config);
  } catch (e) {
    return (e as AppError).fields;
  }
  throw new Error('expected a validation error');
};

describe('parseListQuery', () => {
  it('uses defaults', () => {
    const p = parseListQuery({}, config);
    expect(p).toMatchObject({ page: 1, pageSize: 25, skip: 0, sort: { createdAt: -1, _id: -1 }, filter: {} });
  });

  it('computes skip and sorts with a stable tiebreaker', () => {
    const p = parseListQuery({ page: '3', pageSize: '10', sort: 'name' }, config);
    expect(p.skip).toBe(20);
    expect(p.sort).toEqual({ name: 1, _id: 1 });
    expect(parseListQuery({ sort: '-name' }, config).sort).toEqual({ name: -1, _id: -1 });
    expect(parseListQuery({ sort: 'name:desc,createdAt' }, config).sort).toMatchObject({ name: -1, createdAt: 1 });
  });

  it('parses equality, in-lists, ranges and typed values', () => {
    const p = parseListQuery(
      {
        'filter[status]': 'confirmed,tentative',
        'filter[nights][gte]': '3',
        'filter[arrival][lt]': '2026-12-31',
        'filter[paid]': 'true',
        'filter[guestId]': new Types.ObjectId().toHexString(),
      },
      config,
    );
    const and = (p.filter as { $and: Record<string, unknown>[] }).$and;
    expect(and).toContainEqual({ status: { $in: ['confirmed', 'tentative'] } });
    expect(and).toContainEqual({ nights: { $gte: 3 } });
    expect(and).toContainEqual({ arrival: { $lt: new Date('2026-12-31') } });
    expect(and).toContainEqual({ paid: true });
    expect(and.some((c) => (c.guestId as Types.ObjectId) instanceof Types.ObjectId)).toBe(true);
  });

  it('search is an escaped, case-insensitive contains over searchable fields only', () => {
    const p = parseListQuery({ q: 'a.b(c' }, config);
    const or = ((p.filter as { $and: { $or: Record<string, RegExp>[] }[] }).$and[0] as { $or: Record<string, RegExp>[] }).$or;
    expect(or.map((c) => Object.keys(c)[0])).toEqual(['name', 'email']);
    const rx = or[0]?.name as RegExp;
    expect(rx.flags).toBe('i');
    expect(rx.test('xa.b(cx')).toBe(true);
    expect(rx.test('xaXb(cx')).toBe(false);
  });

  it('rejects anything not whitelisted, naming the field', () => {
    expect(fieldsOf({ sort: 'password' })).toHaveProperty('sort');
    expect(fieldsOf({ 'filter[password]': 'x' })).toHaveProperty(['filter[password]']);
    expect(fieldsOf({ 'filter[nights]': 'many' })).toHaveProperty(['filter[nights]']);
    expect(fieldsOf({ 'filter[status][gte]': 'a' })).toHaveProperty(['filter[status][gte]']);
    expect(fieldsOf({ 'filter[guestId]': 'not-an-id' })).toHaveProperty(['filter[guestId]']);
    expect(fieldsOf({ pageSize: '500' })).toHaveProperty('pageSize');
    expect(fieldsOf({ page: '0' })).toHaveProperty('page');
  });

  it('cannot be used to inject operators', () => {
    const p = parseListQuery({ 'filter[status]': '$ne' }, config);
    expect((p.filter as { $and: unknown[] }).$and).toEqual([{ status: '$ne' }]); // a plain string, never an operator
  });
});
