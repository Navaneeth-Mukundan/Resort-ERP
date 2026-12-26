import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PNG_BYTES, connectTestDb, createOrg, createUserWithRole, disconnectDb, multipartBody, testApp } from '../../test/helpers';
import type { TestOrg } from '../../test/helpers';
import { todayInZone } from '../bookings/service';

let ctx: Awaited<ReturnType<typeof testApp>>;
let A: TestOrg;
let B: TestOrg;
let owner: { headers: { authorization: string } };
let frontOffice: { headers: { authorization: string } };
let accountant: { headers: { authorization: string } };
let propertyId = '';
let typeId = '';

type H = { authorization: string };
const call = (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, headers: H, payload?: unknown) =>
  ctx.app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload: payload as object }) });
const base = () => `/api/v1/properties/${propertyId}`;

beforeAll(async () => {
  await connectTestDb();
  ctx = await testApp();
  A = await createOrg('Alpha');
  B = await createOrg('Bravo');
  owner = await createUserWithRole(A.orgId, 'owner');
  frontOffice = await createUserWithRole(A.orgId, 'front-office');
  accountant = await createUserWithRole(A.orgId, 'accountant');
  propertyId = (await call('POST', '/api/v1/properties', owner.headers, { name: 'Unit Place' })).json().data.id;
  typeId = (await call('POST', `${base()}/unit-types`, owner.headers, { name: 'Pool Villa', category: 'villa', defaultOccupancy: 4, baseRate: 100000 })).json().data.id;
});
afterAll(async () => {
  await ctx.close();
  await disconnectDb();
});

async function addUnits(names: string[], type = typeId) {
  const res = await call('POST', `${base()}/units`, owner.headers, { unitTypeId: type, names });
  expect(res.statusCode).toBe(201);
  return res.json().data as { id: string; name: string; category: string; maxAdults: number }[];
}

describe('units', () => {
  it('creates units that take category and occupancy from their type', async () => {
    const [u] = await addUnits(['V-1']);
    expect(u).toMatchObject({ category: 'villa', maxAdults: 4 });
  });

  it('edits details, features and rejects unknown features and duplicate names', async () => {
    const [u, other] = await addUnits(['V-2', 'V-3']);
    const res = await call('PATCH', `${base()}/units/${u!.id}`, owner.headers, { bedrooms: 3, bathrooms: 2.5, features: ['private_pool', 'sea_view'], floor: 'Beach row', sizeM2: 220 });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ bedrooms: 3, bathrooms: 2.5, features: ['private_pool', 'sea_view'], sizeM2: 220 });
    expect((await call('PATCH', `${base()}/units/${u!.id}`, owner.headers, { features: ['helipad'] })).statusCode).toBe(422);
    expect((await call('PATCH', `${base()}/units/${u!.id}`, owner.headers, { name: other!.name.toLowerCase() })).statusCode).toBe(422);
  });

  it('duplicates a unit under a new name without photos', async () => {
    const [u] = await addUnits(['D-1']);
    await call('PATCH', `${base()}/units/${u!.id}`, owner.headers, { bedrooms: 2, features: ['kitchen'] });
    const copy = await call('POST', `${base()}/units/${u!.id}/duplicate`, owner.headers, { name: 'D-2' });
    expect(copy.statusCode).toBe(201);
    expect(copy.json().data).toMatchObject({ name: 'D-2', bedrooms: 2, features: ['kitchen'], photos: [] });
    expect((await call('POST', `${base()}/units/${u!.id}/duplicate`, owner.headers, { name: 'D-2' })).statusCode).toBe(422);
  });

  it('changes status and active for several units at once', async () => {
    const units = await addUnits(['B-1', 'B-2', 'B-3']);
    const res = await call('POST', `${base()}/units/bulk-update`, owner.headers, { ids: units.map((u) => u.id), status: 'vacant_dirty' });
    expect(res.json().data).toEqual({ updated: 3, requested: 3 });
    const list = (await call('GET', `${base()}/units?filter[status]=vacant_dirty&q=B-`, owner.headers)).json();
    expect(list.meta.total).toBe(3);
    await call('POST', `${base()}/units/bulk-update`, owner.headers, { ids: [units[0]!.id], active: false });
    const inactive = (await call('GET', `${base()}/units?filter[active]=false`, owner.headers)).json();
    expect(inactive.data.map((u: { name: string }) => u.name)).toEqual(['B-1']);
    expect((await call('POST', `${base()}/units/bulk-update`, owner.headers, { ids: [units[0]!.id] })).statusCode).toBe(422);
  });

  it('filters by type and category and searches by name', async () => {
    const suite = (await call('POST', `${base()}/unit-types`, owner.headers, { name: 'Suite', category: 'suite', defaultOccupancy: 2, baseRate: 5 })).json().data.id;
    await addUnits(['S-1'], suite);
    const bySuite = (await call('GET', `${base()}/units?filter[category]=suite`, owner.headers)).json();
    expect(bySuite.data.map((u: { name: string }) => u.name)).toEqual(['S-1']);
    const byType = (await call('GET', `${base()}/units?filter[unitTypeId]=${suite}`, owner.headers)).json();
    expect(byType.meta.total).toBe(1);
    expect((await call('GET', `${base()}/units?q=s-1`, owner.headers)).json().meta.total).toBe(1);
    expect((await call('GET', `${base()}/units?filter[colour]=red`, owner.headers)).statusCode).toBe(422);
  });

  it('keeps units on their type category when the type changes', async () => {
    const t = (await call('POST', `${base()}/unit-types`, owner.headers, { name: 'Flexi', category: 'room', defaultOccupancy: 2, baseRate: 0 })).json().data.id;
    await addUnits(['F-1'], t);
    await call('PATCH', `${base()}/unit-types/${t}`, owner.headers, { category: 'apartment' });
    const list = (await call('GET', `${base()}/units?q=F-1`, owner.headers)).json();
    expect(list.data[0].category).toBe('apartment');
  });

  it('refuses edits from staff without units.manage but lets them read', async () => {
    expect((await call('GET', `${base()}/units`, frontOffice.headers)).statusCode).toBe(200);
    expect((await call('POST', `${base()}/units`, frontOffice.headers, { unitTypeId: typeId, names: ['X'] })).statusCode).toBe(403);
    expect((await call('PATCH', `${base()}/units/${'0'.repeat(24)}`, frontOffice.headers, { notes: 'x' })).statusCode).toBe(403);
  });

  it('never reaches another organization\'s units', async () => {
    const other = await createUserWithRole(B.orgId, 'owner');
    expect((await call('GET', `${base()}/units`, other.headers)).statusCode).toBe(404);
    const theirProperty = (await call('POST', '/api/v1/properties', other.headers, { name: 'Bravo' })).json().data.id;
    expect((await call('GET', `/api/v1/properties/${theirProperty}/units`, owner.headers)).statusCode).toBe(404);
  });

  it('stores unit photos and removes them', async () => {
    const [u] = await addUnits(['P-1']);
    const form = multipartBody([{ name: 'file', filename: 'a.png', type: 'image/png', data: PNG_BYTES }]);
    const up = await ctx.app.inject({ method: 'POST', url: `${base()}/units/${u!.id}/photos`, headers: { ...owner.headers, ...form.headers }, payload: form.payload });
    expect(up.statusCode).toBe(200);
    const photos = up.json().data.photos as { id: string }[];
    expect(photos).toHaveLength(1);
    const del = await call('DELETE', `${base()}/units/${u!.id}/photos/${photos[0]!.id}`, owner.headers);
    expect(del.json().data.photos).toHaveLength(0);
  });
});

describe('out-of-order blocks', () => {
  it('marks a unit out of order while a block covers today, and filters by it', async () => {
    const [u, free] = await addUnits(['O-1', 'O-2']);
    const today = todayInZone('Asia/Dubai');
    const block = await call('POST', `${base()}/units/${u!.id}/blocks`, owner.headers, { from: today, to: '2999-01-01', reason: 'Pool leak' });
    expect(block.statusCode).toBe(201);
    const one = (await call('GET', `${base()}/units/${u!.id}`, owner.headers)).json().data;
    expect(one).toMatchObject({ effectiveStatus: 'out_of_order', status: 'vacant_clean' });
    expect(one.currentBlock.reason).toBe('Pool leak');
    const ooo = (await call('GET', `${base()}/units?filter[status]=out_of_order&q=O-`, owner.headers)).json();
    expect(ooo.data.map((x: { name: string }) => x.name)).toEqual(['O-1']);
    const clean = (await call('GET', `${base()}/units?filter[status]=vacant_clean&q=O-`, owner.headers)).json();
    expect(clean.data.map((x: { id: string }) => x.id)).toEqual([free!.id]);
    expect((await call('DELETE', `${base()}/units/${u!.id}/blocks/${block.json().data.id}`, owner.headers)).statusCode).toBe(204);
    expect((await call('GET', `${base()}/units/${u!.id}`, owner.headers)).json().data.effectiveStatus).toBe('vacant_clean');
  });

  it('ignores a block in the future or the past, and validates the range', async () => {
    const [u] = await addUnits(['O-3']);
    await call('POST', `${base()}/units/${u!.id}/blocks`, owner.headers, { from: '2999-01-01', to: '2999-01-05', reason: 'Later' });
    await call('POST', `${base()}/units/${u!.id}/blocks`, owner.headers, { from: '2000-01-01', to: '2000-01-05', reason: 'Earlier' });
    expect((await call('GET', `${base()}/units/${u!.id}`, owner.headers)).json().data.effectiveStatus).toBe('vacant_clean');
    expect((await call('GET', `${base()}/units/${u!.id}/blocks`, owner.headers)).json().data).toHaveLength(2);
    expect((await call('POST', `${base()}/units/${u!.id}/blocks`, owner.headers, { from: '2026-05-05', to: '2026-05-01', reason: 'x' })).statusCode).toBe(422);
    expect((await call('POST', `${base()}/units/${u!.id}/blocks`, owner.headers, { from: '2026-05-01', to: '2026-05-05', reason: '' })).statusCode).toBe(422);
  });
});

describe('rate plans and calendar', () => {
  const plan = (extra: Record<string, unknown> = {}) => ({
    name: 'Standard',
    unitTypeId: typeId,
    baseRate: 100000,
    weekendRate: 130000,
    weekendDays: [5, 6],
    seasonalOverrides: [{ name: 'Winter', from: '2026-12-15', to: '2027-01-05', rate: 200000, weekendRate: null }],
    minStay: 2,
    maxStay: 14,
    extraAdult: 15000,
    extraChild: 8000,
    mealPlan: 'breakfast',
    cancellation: { policy: 'moderate', freeUntilDays: 3, penaltyNights: 1 },
    active: true,
    ...extra,
  });

  it('creates, edits and deletes plans, and validates stays and seasons', async () => {
    const created = await call('POST', `${base()}/rate-plans`, owner.headers, plan());
    expect(created.statusCode).toBe(201);
    expect(created.json().data).toMatchObject({ mealPlan: 'breakfast', minStay: 2, unitTypeName: 'Pool Villa' });
    const id = created.json().data.id;
    const edited = await call('PATCH', `${base()}/rate-plans/${id}`, owner.headers, { baseRate: 110000, active: false });
    expect(edited.json().data).toMatchObject({ baseRate: 110000, active: false });
    expect((await call('PATCH', `${base()}/rate-plans/${id}`, owner.headers, { maxStay: 1 })).statusCode).toBe(422);
    expect((await call('POST', `${base()}/rate-plans`, owner.headers, plan({ minStay: 5, maxStay: 2 }))).statusCode).toBe(422);
    expect((await call('POST', `${base()}/rate-plans`, owner.headers, plan({ seasonalOverrides: [{ name: 'x', from: '2026-02-01', to: '2026-01-01', rate: 1, weekendRate: null }] }))).statusCode).toBe(422);
    expect((await call('POST', `${base()}/rate-plans`, owner.headers, plan({ baseRate: 12.5 }))).statusCode).toBe(422);
    expect((await call('DELETE', `${base()}/rate-plans/${id}`, owner.headers)).statusCode).toBe(204);
    expect((await call('GET', `${base()}/rate-plans`, owner.headers)).json().data.find((p: { id: string }) => p.id === id)).toBeUndefined();
  });

  it('lets accountants read rates but not change them', async () => {
    expect((await call('GET', `${base()}/rate-plans`, accountant.headers)).statusCode).toBe(200);
    expect((await call('POST', `${base()}/rate-plans`, accountant.headers, plan())).statusCode).toBe(403);
  });

  it('prices the calendar from the plan: base, weekend, season, then manual prices', async () => {
    const t = (await call('POST', `${base()}/unit-types`, owner.headers, { name: 'Calendar Type', category: 'room', defaultOccupancy: 2, baseRate: 70000 })).json().data.id;
    const before = (await call('GET', `${base()}/rate-calendar?from=2026-12-14&days=3`, owner.headers)).json().data;
    const row0 = before.rows.find((r: { unitTypeId: string }) => r.unitTypeId === t);
    expect(row0).toMatchObject({ hasPlan: false });
    expect(row0.days[0]).toEqual({ date: '2026-12-14', rate: 70000, source: 'type' });

    await call('POST', `${base()}/rate-plans`, owner.headers, plan({ unitTypeId: t, name: 'Cal plan' }));
    const cal = (await call('GET', `${base()}/rate-calendar?from=2026-12-11&days=7`, owner.headers)).json().data;
    const row = cal.rows.find((r: { unitTypeId: string }) => r.unitTypeId === t);
    const byDate = Object.fromEntries(row.days.map((d: { date: string; rate: number; source: string }) => [d.date, d]));
    expect(byDate['2026-12-11']).toMatchObject({ rate: 130000, source: 'weekend' }); // Friday
    expect(byDate['2026-12-14']).toMatchObject({ rate: 100000, source: 'base' }); // Monday
    expect(byDate['2026-12-15']).toMatchObject({ rate: 200000, source: 'season' });

    const set = await call('PUT', `${base()}/rate-calendar`, owner.headers, { unitTypeId: t, from: '2026-12-14', to: '2026-12-16', rate: 345000 });
    expect(set.json().data).toEqual({ days: 3, rate: 345000 });
    const after = (await call('GET', `${base()}/rate-calendar?from=2026-12-13&days=5`, owner.headers)).json().data.rows.find((r: { unitTypeId: string }) => r.unitTypeId === t);
    expect(after.days.map((d: { rate: number }) => d.rate)).toEqual([100000, 345000, 345000, 345000, 200000]);
    expect(after.days[1].source).toBe('manual');

    await call('PUT', `${base()}/rate-calendar`, owner.headers, { unitTypeId: t, from: '2026-12-15', to: '2026-12-15', rate: null });
    const cleared = (await call('GET', `${base()}/rate-calendar?from=2026-12-14&days=3`, owner.headers)).json().data.rows.find((r: { unitTypeId: string }) => r.unitTypeId === t);
    expect(cleared.days.map((d: { rate: number }) => d.rate)).toEqual([345000, 200000, 345000]);
  });

  it('validates calendar requests and permissions', async () => {
    expect((await call('GET', `${base()}/rate-calendar?from=soon&days=7`, owner.headers)).statusCode).toBe(422);
    expect((await call('GET', `${base()}/rate-calendar?from=2026-01-01&days=500`, owner.headers)).statusCode).toBe(422);
    expect((await call('PUT', `${base()}/rate-calendar`, owner.headers, { unitTypeId: typeId, from: '2026-01-01', to: '2028-01-01', rate: 1 })).statusCode).toBe(422);
    expect((await call('PUT', `${base()}/rate-calendar`, frontOffice.headers, { unitTypeId: typeId, from: '2026-01-01', to: '2026-01-02', rate: 1 })).statusCode).toBe(403);
    expect((await call('PUT', `${base()}/rate-calendar`, owner.headers, { unitTypeId: typeId, from: '2026-01-01', to: '2026-01-02', rate: -5 })).statusCode).toBe(422);
  });
});

describe('excel import', () => {
  async function sheet(rows: (string | number)[][]) {
    const book = new ExcelJS.Workbook();
    const ws = book.addWorksheet('Units');
    rows.forEach((r) => ws.addRow(r));
    return Buffer.from(await book.xlsx.writeBuffer());
  }
  const upload = async (data: Buffer, name = 'units.xlsx') => {
    const form = multipartBody([{ name: 'file', filename: name, type: 'application/octet-stream', data }]);
    return ctx.app.inject({ method: 'POST', url: `${base()}/units/import/parse`, headers: { ...owner.headers, ...form.headers }, payload: form.payload });
  };
  const run = (payload: unknown) => call('POST', `${base()}/units/import`, owner.headers, payload);
  const mapping = { name: 0, type: 1, bedrooms: 2, features: 3 };

  it('gives a template that can be read back', async () => {
    const res = await call('GET', `${base()}/units/import/template`, owner.headers);
    expect(res.statusCode).toBe(200);
    const { base64, filename } = res.json().data;
    expect(filename).toBe('units-template.xlsx');
    const parsed = await upload(Buffer.from(base64, 'base64'));
    expect(parsed.statusCode).toBe(200);
    expect(parsed.json().data.headers.slice(0, 2)).toEqual(['Name', 'Type']);
    expect(parsed.json().data.suggested).toMatchObject({ name: 0, type: 1, bedrooms: 2, sizeM2: 8 });
  });

  it('reads a sheet, suggests the column mapping and skips blank rows', async () => {
    const res = await upload(await sheet([['Room No', 'Room type', 'Bedrooms', 'Amenities'], ['IMP-1', 'Pool Villa', 2, 'sea view, kitchen'], [], ['IMP-2', 'Pool Villa', 3, '']]));
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.rows).toHaveLength(2);
    expect(data.suggested).toMatchObject({ name: 0, type: 1, bedrooms: 2, features: 3 });
  });

  it('rejects files that are not workbooks', async () => {
    expect((await upload(Buffer.from('name,type\nA,B'), 'units.csv')).statusCode).toBe(415);
    expect((await upload(Buffer.from('PK not really a zip'))).statusCode).toBe(415);
  });

  it('dry-runs row by row without writing anything', async () => {
    const rows = [
      ['IMP-10', 'Pool Villa', '2', 'sea view, kitchen'],
      ['', 'Pool Villa', '1', ''],
      ['IMP-12', 'Castle', '1', ''],
      ['IMP-13', 'Pool Villa', 'many', 'helipad'],
      ['IMP-10', 'Pool Villa', '1', ''],
    ];
    const res = await run({ mapping, rows, dryRun: true });
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data).toMatchObject({ dryRun: true, total: 5, valid: 1, invalid: 4, imported: 0 });
    expect(data.rows[1].errors).toContain('Name is required');
    expect(data.rows[2].errors[0]).toContain('does not exist');
    expect(data.rows[3].errors).toEqual(expect.arrayContaining(['Bedrooms must be a number', 'Unknown feature "helipad"']));
    expect(data.rows[4].errors).toContain('This name appears twice in the file');
    expect((await call('GET', `${base()}/units?q=IMP-`, owner.headers)).json().meta.total).toBe(0);
  });

  it('refuses to import while rows have errors, unless invalid rows are skipped', async () => {
    const rows = [['IMP-20', 'Pool Villa', '2', 'bbq'], ['IMP-21', 'Castle', '1', '']];
    const blocked = await run({ mapping, rows, dryRun: false });
    expect(blocked.statusCode).toBe(422);
    expect((await call('GET', `${base()}/units?q=IMP-2`, owner.headers)).json().meta.total).toBe(0);
    const partial = await run({ mapping, rows, dryRun: false, skipInvalid: true });
    expect(partial.json().data).toMatchObject({ imported: 1, invalid: 1 });
    const unit = (await call('GET', `${base()}/units?q=IMP-20`, owner.headers)).json().data[0];
    expect(unit).toMatchObject({ bedrooms: 2, features: ['bbq'], category: 'villa', maxAdults: 4 });
  });

  it('creates missing unit types on request and rejects names that already exist', async () => {
    const created = await run({ mapping, rows: [['IMP-30', 'Garden Suite', '1', '']], dryRun: false, createMissingTypes: true });
    expect(created.json().data).toMatchObject({ imported: 1, createdTypes: ['Garden Suite'] });
    const types = (await call('GET', `${base()}/unit-types`, owner.headers)).json().data;
    expect(types.find((t: { name: string }) => t.name === 'Garden Suite')).toMatchObject({ category: 'suite', unitCount: 1 });
    const again = await run({ mapping, rows: [['IMP-30', 'Garden Suite', '', '']], dryRun: true });
    expect(again.json().data.rows[0].errors).toContain('A unit with this name already exists');
  });

  it('needs the name and type columns mapped, and units.manage', async () => {
    expect((await run({ mapping: { name: 0 }, rows: [['a']], dryRun: true })).statusCode).toBe(422);
    const res = await call('POST', `${base()}/units/import`, frontOffice.headers, { mapping, rows: [['a', 'b', '', '']], dryRun: true });
    expect(res.statusCode).toBe(403);
  });
});
