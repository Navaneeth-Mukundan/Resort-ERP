import type { Types } from 'mongoose';
import { BOOKING_SOURCES, PAYMENT_METHODS, addDays, computeTaxes, daysBetween, eachDay, lastDayOf, monthOf, netFee, splitByWeight, vatSummary } from '@resort/shared';
import type { InvoiceLine, PriceBreakdown, ReportCell, ReportChart, TaxRule } from '@resort/shared';
import { withDeleted } from '../../tenancy/plugin';
import { Folio, Invoice } from '../billing/models';
import type { InvoiceDoc } from '../billing/models';
import { cashBetween, outstanding, startOfDay, vatTaxId } from '../billing/service';
import { revenueEntries } from '../bookings/metrics';
import type { RevenueEntry } from '../bookings/metrics';
import { Booking, UnitNight } from '../bookings/models';
import type { BookingRow } from '../bookings/service';
import { Expense, ExpenseCategory, Vendor } from '../expenses/models';
import { budgetReport } from '../expenses/service';
import { Unit, UnitType } from '../properties/models';
import { MANY_DAYS, add, byLargest, parts, share, sum, table } from './common';
import type { ReportBody, ReportProperty, ReportRequest } from './common';

type Id = Types.ObjectId;
const months = (from: string, to: string): string[] => [...new Set(eachDay(from, to).map(monthOf))];
const upTo = (r: ReportRequest): string[] => (r.properties.some((p) => p.day.date < r.to) ? ['future'] : []);
const revenueType = { room: '#room', extras: '#extras', folio: '#folio', fee: '#fee', credit: '#credit' } as const;

// ---------------------------------------------------------------------------
// Revenue
// ---------------------------------------------------------------------------

export async function revenueReport(r: ReportRequest): Promise<ReportBody> {
  const perProperty = await Promise.all(
    r.properties.map(async ({ propertyId, name }) => {
      const [entries, units, types, nights] = await Promise.all([
        revenueEntries(propertyId, r.from, r.to),
        withDeleted(Unit.find({ propertyId })).select('unitTypeId').lean<{ _id: Id; unitTypeId: Id }[]>(),
        withDeleted(UnitType.find({ propertyId })).select('name').lean<{ _id: Id; name: string }[]>(),
        UnitNight.aggregate<{ _id: Id; n: number }>([{ $match: { propertyId, date: { $gte: r.from, $lte: r.to } } }, { $group: { _id: '$unitId', n: { $sum: 1 } } }]),
      ]);
      const typeName = new Map(types.map((t) => [String(t._id), t.name]));
      const typeOfUnit = new Map(units.map((u) => [String(u._id), typeName.get(String(u.unitTypeId)) ?? '#not_set']));
      return { name, entries, nights: nights.map((n) => ({ type: typeOfUnit.get(String(n._id)) ?? '#not_set', n: n.n })), typeOf: (e: RevenueEntry) => typeOfUnit.get(e.unitId ?? '') ?? '#not_set' };
    }),
  );
  const all = perProperty.flatMap((p) => p.entries);
  const total = (rows: RevenueEntry[], ...types: RevenueEntry['type'][]) => sum(rows, (e) => (types.length === 0 || types.includes(e.type) ? e.amount : 0));
  const revenue = total(all);
  const split = (label: string, rows: RevenueEntry[]): ReportCell[] => [label, total(rows, 'room'), total(rows, 'extras', 'folio', 'fee'), total(rows, 'credit'), total(rows), share(total(rows), revenue)];
  const SPLIT = (first: string) => [first, 'room_revenue:money+', 'other_revenue:money+', 'credits:money+', 'revenue:money+', 'share:percent'];

  const roomByType = new Map<string, { nights: number; amount: number }>();
  const ofType = (key: string) => roomByType.get(key) ?? roomByType.set(key, { nights: 0, amount: 0 }).get(key)!;
  for (const p of perProperty) {
    for (const n of p.nights) ofType(n.type).nights += n.n;
    for (const e of p.entries) if (e.type === 'room') ofType(p.typeOf(e)).amount += e.amount;
  }
  const byDay = new Map(eachDay(r.from, r.to).map((d) => [d, 0]));
  for (const e of all) add(byDay, e.date, e.amount);
  return {
    figures: [
      { key: 'revenue', format: 'money', value: revenue },
      { key: 'room_revenue', format: 'money', value: total(all, 'room') },
      { key: 'other_revenue', format: 'money', value: total(all, 'extras', 'folio', 'fee') },
      { key: 'credits', format: 'money', value: total(all, 'credit') },
    ],
    chart: overTime('revenue', byDay),
    tables: [
      table('types', ['type', 'amount:money+', 'share:percent'], (['room', 'extras', 'folio', 'fee', 'credit'] as const).map((t) => [revenueType[t], total(all, t), share(total(all, t), revenue)])),
      table('sources', SPLIT('source'), [...BOOKING_SOURCES, null].flatMap((s) => { const rows = all.filter((e) => e.source === s); return rows.length > 0 ? [split(s ? `#${s}` : '#folio', rows)] : []; }).sort((a, b) => Number(b[4]) - Number(a[4]))),
      // Extras, fees and credit notes belong to a bill, not to a unit, so they are lines of their own.
      table('unit_types', ['unit_type', 'nights:number+', 'adr:money', 'amount:money+', 'share:percent'], [
        ...[...roomByType].sort((a, b) => b[1].amount - a[1].amount).map(([name, t]): ReportCell[] => [name, t.nights, t.nights > 0 ? Math.round(t.amount / t.nights) : null, t.amount, share(t.amount, revenue)]),
        ['#other_revenue', null, null, total(all, 'extras', 'folio', 'fee'), share(total(all, 'extras', 'folio', 'fee'), revenue)],
        ['#credit', null, null, total(all, 'credit'), share(total(all, 'credit'), revenue)],
      ]),
      ...(r.properties.length > 1 ? [table('properties', SPLIT('property'), perProperty.map((p) => split(p.name, p.entries)))] : []),
    ],
    notes: ['revenue', ...upTo(r)],
  };
}

/** Amounts per day as a line, or per month when there are many days. */
function overTime(key: string, byDay: Map<string, number>): ReportChart {
  if (byDay.size <= MANY_DAYS && byDay.size > 1) return { key, kind: 'line', format: 'money', labels: 'day', points: [...byDay].map(([label, value]) => ({ label, value })) };
  const byMonth = new Map<string, number>();
  for (const [d, n] of byDay) add(byMonth, monthOf(d), n);
  return { key, kind: 'bars', format: 'money', labels: 'month', points: [...byMonth].map(([label, value]) => ({ label, value })) };
}

// ---------------------------------------------------------------------------
// Expenses
// ---------------------------------------------------------------------------

interface ExpenseLine { date: string; main: string; sub: string; vendor: string; amount: number; cost: number }

/** The approved expenses of a period with the names they are reported under. */
async function expenseLines({ propertyId }: Pick<ReportProperty, 'propertyId'>, from: string, to: string): Promise<ExpenseLine[]> {
  const [rows, categories, vendors] = await Promise.all([
    Expense.find({ propertyId, status: 'approved', date: { $gte: from, $lte: to } }).select('date categoryId vendorId amount cost').lean<{ date: string; categoryId: Id; vendorId: Id | null; amount: number; cost: number }[]>(),
    ExpenseCategory.find({ propertyId }).select('name parentId').lean<{ _id: Id; name: string; parentId: Id | null }[]>(),
    Vendor.find({ propertyId }).select('name').lean<{ _id: Id; name: string }[]>(),
  ]);
  const category = new Map(categories.map((c) => [String(c._id), c]));
  const vendor = new Map(vendors.map((v) => [String(v._id), v.name]));
  return rows.map((e) => {
    const own = category.get(String(e.categoryId));
    const main = own?.parentId ? category.get(String(own.parentId)) : own;
    return { date: e.date, amount: e.amount, cost: e.cost, main: main?.name ?? '#not_set', sub: own?.parentId ? own.name : '', vendor: vendor.get(String(e.vendorId)) ?? '#no_vendor' };
  });
}

/** Budgets are per month: a month that is only partly in the period counts for its share of days. */
async function budgetOf(p: ReportProperty, from: string, to: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const { month, rows } of await Promise.all(months(from, to).map((m) => budgetReport(p, m)))) {
    const [first, last] = [`${month}-01`, lastDayOf(month)];
    const inside = daysBetween(from > first ? from : first, to < last ? to : last) + 1;
    for (const c of rows) if (c.budget !== null) add(out, c.name, Math.round((c.budget * inside) / (daysBetween(first, last) + 1)));
  }
  return out;
}

export async function expensesReport(r: ReportRequest): Promise<ReportBody> {
  const [lines, budgets, waiting] = await Promise.all([
    Promise.all(r.properties.map((p) => expenseLines(p, r.from, r.to))).then((x) => x.flat()),
    Promise.all(r.properties.map((p) => budgetOf(p, r.from, r.to))),
    Expense.aggregate<{ n: number }>([{ $match: { propertyId: { $in: r.properties.map((p) => p.propertyId) }, status: 'pending', date: { $gte: r.from, $lte: r.to } } }, { $group: { _id: null, n: { $sum: '$cost' } } }]),
  ]);
  const cost = sum(lines, (l) => l.cost);
  const grouped = (key: (l: ExpenseLine) => string) => {
    const groups = new Map<string, ExpenseLine[]>();
    for (const l of lines) groups.set(key(l), [...(groups.get(key(l)) ?? []), l]);
    return [...groups.values()].sort((a, b) => sum(b, (l) => l.cost) - sum(a, (l) => l.cost));
  };
  const figures = (g: ExpenseLine[]): ReportCell[] => { const [gross, net] = [sum(g, (l) => l.amount), sum(g, (l) => l.cost)]; return [g.length, gross, gross - net, net, share(net, cost)]; };
  const FIGURES = ['count:number+', 'gross:money+', 'input_vat:money+', 'cost:money+', 'share:percent'];
  const byMain = new Map<string, number>();
  for (const l of lines) add(byMain, l.main, l.cost);
  const budget = new Map<string, number>();
  for (const b of budgets) for (const [name, n] of b) add(budget, name, n);
  const names = [...new Set([...budget.keys(), ...byMain.keys()])].sort((a, b) => (byMain.get(b) ?? 0) - (byMain.get(a) ?? 0) || a.localeCompare(b));
  return {
    figures: [
      { key: 'cost', format: 'money', value: cost },
      { key: 'budget', format: 'money', value: sum([...budget.values()], (n) => n) },
      { key: 'input_vat', format: 'money', value: sum(lines, (l) => l.amount - l.cost) },
      { key: 'pending', format: 'money', value: waiting[0]?.n ?? 0 },
    ],
    chart: parts('categories', 'money', 'text', byMain),
    tables: [
      table('budget', ['category', 'budget:money+', 'actual:money+', 'difference:money+', 'used:percent'], names.map((n) => { const [b, a] = [budget.get(n) ?? null, byMain.get(n) ?? 0]; return [n, b, a, (b ?? 0) - a, b ? a / b : null]; })),
      table('categories', ['category', 'subcategory', ...FIGURES], grouped((l) => `${l.main}\n${l.sub}`).map((g) => [g[0]!.main, g[0]!.sub, ...figures(g)])),
      table('vendors', ['vendor', ...FIGURES], grouped((l) => l.vendor).map((g) => [g[0]!.vendor, ...figures(g)])),
    ],
    notes: ['expenses'],
  };
}

// ---------------------------------------------------------------------------
// Profit and loss
// ---------------------------------------------------------------------------

export async function profitLossReport(r: ReportRequest): Promise<ReportBody> {
  const per = await Promise.all(r.properties.map(async (p) => { const [entries, expenses] = await Promise.all([revenueEntries(p.propertyId, r.from, r.to), expenseLines(p, r.from, r.to)]); return { name: p.name, entries, expenses }; }));
  const several = per.length > 1;
  /** One amount per property, then all of them together. */
  const line = (label: string, of: (p: (typeof per)[number]) => number): ReportCell[] => { const each = per.map(of); return [label, ...(several ? each : []), sum(each, (n) => n)]; };
  const revenue = (p: (typeof per)[number]) => sum(p.entries, (e) => e.amount);
  const spent = (p: (typeof per)[number]) => sum(p.expenses, (e) => e.cost);
  const categories = new Map<string, number>();
  for (const e of per.flatMap((p) => p.expenses)) add(categories, e.main, e.cost);
  const rows: ReportCell[][] = [
    ...(['room', 'extras', 'folio', 'fee', 'credit'] as const).map((t) => line(revenueType[t], (p) => sum(p.entries, (e) => (e.type === t ? e.amount : 0)))),
    line('#total_revenue', revenue),
    ...byLargest(categories).map(([name]) => line(name, (p) => sum(p.expenses, (e) => (e.main === name ? e.cost : 0)))),
    ['#payroll', ...(several ? per : []).map(() => '#not_tracked'), '#not_tracked'],
    line('#total_expenses', spent),
    line('#profit', (p) => revenue(p) - spent(p)),
  ];
  const [income, cost] = [sum(per, revenue), sum(per, spent)];
  const all = months(r.from, r.to);
  const inMonth = (m: string) => ({ value: sum(per.flatMap((p) => p.entries), (e) => (monthOf(e.date) === m ? e.amount : 0)), second: sum(per.flatMap((p) => p.expenses), (e) => (monthOf(e.date) === m ? e.cost : 0)) });
  return {
    figures: [
      { key: 'revenue', format: 'money', value: income },
      { key: 'expenses', format: 'money', value: cost },
      { key: 'profit', format: 'money', value: income - cost },
      ...(income > 0 ? [{ key: 'margin', format: 'percent' as const, value: (income - cost) / income }] : []),
    ],
    chart: {
      key: 'profit_loss', kind: 'bars', format: 'money', names: ['#revenue', '#expenses'],
      ...(all.length === 1 && several ? { labels: 'text', points: per.map((p) => ({ label: p.name, value: revenue(p), second: spent(p) })) } : { labels: 'month', points: all.map((m) => ({ label: m, ...inMonth(m) })) }),
    },
    tables: [{ key: 'profit_loss', columns: [{ key: 'line', format: 'text' }, ...(several ? per.map((p, i) => ({ key: `property_${i}`, label: p.name, format: 'money' as const })) : []), { key: several ? 'combined' : 'amount', format: 'money' }], rows, strong: [5, rows.length - 2, rows.length - 1] }],
    notes: ['profit_loss', ...upTo(r)],
  };
}

// ---------------------------------------------------------------------------
// Tax
// ---------------------------------------------------------------------------

type BillDoc = Pick<InvoiceDoc, 'type' | 'number' | 'issueDate' | 'issuedAt' | 'folioId' | 'customer' | 'lines' | 'net' | 'vat' | 'total' | 'scope'>;
interface Bill { pricing: PriceBreakdown; taxRules?: TaxRule[]; cancellation?: { at: Date } | null; status?: string }

/** The taxes and fees other than VAT that are in an invoice or credit note, by name. */
export function feesIn(doc: Pick<BillDoc, 'issuedAt' | 'lines' | 'net' | 'vat' | 'total'>, bill: Bill | undefined, vatId: string | null): [string, number][] {
  const others = (bill?.pricing.taxes ?? []).filter((t) => t.id !== vatId && t.amount > 0);
  if (!bill || others.length === 0) return [];
  const { pricing, taxRules = [] } = bill;
  if (bill.cancellation && +doc.issuedAt >= +new Date(bill.cancellation.at)) {
    // A cancellation fee has the taxes on nights in it. What is neither VAT nor revenue is the other taxes, by weight.
    const nights = pricing.accommodationTotal - (pricing.discount?.amount ?? 0);
    const taxes = taxRules.length > 0 ? computeTaxes(taxRules, { accommodation: nights, extras: 0 }, pricing.nights, pricing.units.length, sum(pricing.units, (u) => u.nights.length)).filter((t) => t.id !== vatId && t.amount > 0) : others;
    const rest = Math.max(0, doc.total - doc.vat - netFee(doc.total, pricing, taxRules));
    return splitByWeight(rest, taxes.map((t) => t.amount)).map((n, i) => [taxes[i]!.name, n]);
  }
  // A fee on top of the prices is a line of its own. Invoices from before the tax report only have its name on the line.
  const isLine = (l: InvoiceLine, name: string) => (l.tax ?? l.description.replace(/^Credit note [^,]+, /, '')) === name;
  const added = others.filter((t) => !t.inclusive);
  const out = added.map((t): [string, number] => [t.name, sum(doc.lines, (l) => (isLine(l, t.name) ? l.net : 0))]);
  // One inside the prices is that share of the other lines.
  const vatInside = sum(pricing.taxes, (t) => (t.id === vatId && t.inclusive ? t.amount : 0));
  const base = doc.net - sum(out, ([, n]) => n);
  for (const t of others) if (t.inclusive && pricing.netTotal > vatInside) out.push([t.name, Math.round((t.amount * base) / (pricing.netTotal - vatInside))]);
  return out;
}

export async function taxReport(r: ReportRequest): Promise<ReportBody> {
  const per = await Promise.all(
    r.properties.map(async (p) => {
      const { propertyId } = p;
      const during = { $gte: r.from, $lte: r.to };
      const [docs, vatId, expenses, left, closed, folios] = await Promise.all([
        Invoice.find({ propertyId, issueDate: during }).sort({ issueDate: 1, number: 1 }).lean<BillDoc[]>(),
        vatTaxId(p),
        expenseLines(p, r.from, r.to),
        Booking.find({ propertyId, status: 'checked_out', invoiceId: null, departure: during }).select('confirmationNo departure total credited').lean<Pick<BookingRow, 'confirmationNo' | 'departure' | 'total' | 'credited'>[]>(),
        Booking.find({ propertyId, status: { $in: ['cancelled', 'no_show'] }, invoiceId: null, 'cancellation.penalty': { $gt: 0 }, 'cancellation.at': { $gte: startOfDay(r.from, p.timezone), $lt: startOfDay(addDays(r.to, 1), p.timezone) } }).select('confirmationNo status cancellation writeOff credited').lean<BookingRow[]>(),
        Folio.find({ propertyId, invoiceId: null, date: during }).select('number date total credited').lean<{ number: string; date: string; total: number; credited: number }[]>(),
      ]);
      const ids = [...new Set(docs.map((d) => String(d.folioId)))];
      const pick = 'pricing taxRules cancellation status';
      const bills = new Map((await Promise.all([Booking.find({ _id: { $in: ids } }).select(pick).lean<(Bill & { _id: Id })[]>(), Folio.find({ _id: { $in: ids } }).select(pick).lean<(Bill & { _id: Id })[]>()])).flat().map((b) => [String(b._id), b]));
      const signed = docs.map((d) => { const s = d.type === 'credit_note' ? -1 : 1; return { d, net: s * d.net, vat: s * d.vat, total: s * d.total, rates: vatSummary(d.lines).map((v) => ({ rate: v.rate, net: s * v.net, vat: s * v.vat })), fees: feesIn(d, bills.get(String(d.folioId)), vatId).map(([name, n]): [string, number] => [name, s * n]) }; });
      const missing: ReportCell[][] = [
        ...left.map((b): ReportCell[] => [p.name, b.confirmationNo, b.departure, '#checked_out', b.total - (b.credited ?? 0)]),
        ...closed.map((b): ReportCell[] => [p.name, b.confirmationNo, b.cancellation!.on ?? new Date(b.cancellation!.at).toLocaleString('sv-SE', { timeZone: p.timezone }).slice(0, 10), `#${b.status}`, b.cancellation!.penalty - (b.writeOff?.amount ?? 0) - (b.credited ?? 0)]),
        ...folios.map((f): ReportCell[] => [p.name, f.number, f.date, '#open', f.total - (f.credited ?? 0)]),
      ].filter((row) => Number(row[4]) > 0);
      return { p, signed, missing, input: sum(expenses, (e) => e.amount - e.cost) };
    }),
  );
  const docs = per.flatMap((x) => x.signed.map((s) => ({ ...s, property: x.p.name })));
  const rates = new Map<number, { net: number; vat: number }>();
  const fees = new Map<string, number>();
  for (const s of docs) {
    for (const v of s.rates) { const at = rates.get(v.rate) ?? { net: 0, vat: 0 }; rates.set(v.rate, { net: at.net + v.net, vat: at.vat + v.vat }); }
    for (const [name, n] of s.fees) add(fees, name, n);
  }
  const vat = sum(docs, (s) => s.vat);
  const input = sum(per, (x) => x.input);
  const missing = per.flatMap((x) => x.missing).sort((a, b) => String(a[2]).localeCompare(String(b[2])));
  return {
    figures: [
      { key: 'vat', format: 'money', value: vat },
      { key: 'input_vat', format: 'money', value: input },
      { key: 'net_vat', format: 'money', value: vat - input },
      { key: 'fees', format: 'money', value: sum([...fees.values()], (n) => n) },
    ],
    chart: { key: 'taxes', kind: 'bars', format: 'money', labels: 'text', points: [{ label: '#vat', value: vat }, ...byLargest(fees).map(([label, value]) => ({ label, value }))] },
    tables: [
      table('tax_summary', ['property', 'trn', 'taxable:money+', 'vat:money+', 'fees:money+', 'input_vat:money+', 'net_vat:money+'], per.map((x) => { const v = sum(x.signed, (s) => s.vat); return [x.p.name, x.p.trn, sum(x.signed, (s) => sum(s.rates, (k) => (k.rate > 0 ? k.net : 0))), v, sum(x.signed, (s) => sum(s.fees, ([, n]) => n)), x.input, v - x.input]; })),
      table('vat', ['rate', 'taxable:money+', 'vat:money+'], [...rates].sort((a, b) => b[0] - a[0]).map(([rate, v]) => [`${rate / 100}%`, v.net, v.vat])),
      table('fees', ['fee', 'amount:money+'], byLargest(fees)),
      table('documents', ['number', 'day:day', 'type', 'property', 'customer', 'trn', 'net:money+', 'vat:money+', 'total:money+'], docs.map((s) => [s.d.number, s.d.issueDate, `#${s.d.type}`, s.property, s.d.customer.name, s.d.customer.trn, s.net, s.vat, s.total])),
      table('not_invoiced', ['number', 'property', 'day:day', 'status', 'total:money+'], missing.map(([property, number, ...rest]) => [number!, property!, ...rest])),
    ],
    notes: ['tax', ...(missing.length > 0 ? ['not_invoiced'] : [])],
  };
}

// ---------------------------------------------------------------------------
// Payments and balances
// ---------------------------------------------------------------------------

export async function paymentsReport(r: ReportRequest): Promise<ReportBody> {
  const per = await Promise.all(r.properties.map(async (p) => ({ name: p.name, ...(await cashBetween(p, startOfDay(r.from, p.timezone), startOfDay(addDays(r.to, 1), p.timezone))) })));
  const line = (label: string, amounts: { in: number; out: number }[]): ReportCell[] => { const [i, o] = [sum(amounts, (a) => a.in), sum(amounts, (a) => a.out)]; return [label, i, o, i - o]; };
  const byMethod = PAYMENT_METHODS.map((m) => line(`#${m}`, per.map((p) => p.totals[m])));
  const users = new Map<string, { name: string; amounts: { in: number; out: number }[] }>();
  // The same person can take payments at several properties.
  for (const u of per.flatMap((p) => p.users)) {
    const at = users.get(u.userId ?? u.name) ?? { name: u.name || '#unrecorded', amounts: [] };
    at.amounts.push(...Object.values(u.methods));
    users.set(u.userId ?? u.name, at);
  }
  const FIGURES = ['received:money+', 'refunded:money+', 'net_received:money+'];
  const total = (i: number) => sum(byMethod, (row) => Number(row[i]));
  return {
    figures: [{ key: 'net', format: 'money', value: total(3) }, { key: 'received', format: 'money', value: total(1) }, { key: 'refunded', format: 'money', value: total(2) }],
    chart: { key: 'methods', kind: 'bars', format: 'money', labels: 'text', points: byMethod.map((row) => ({ label: String(row[0]), value: Number(row[3]) })) },
    tables: [
      table('methods', ['method', ...FIGURES], byMethod),
      table('users', ['user', ...FIGURES], [...users.values()].map((u) => line(u.name, u.amounts)).sort((a, b) => Number(b[3]) - Number(a[3]))),
      ...(per.length > 1 ? [table('properties', ['property', ...FIGURES], per.map((p) => line(p.name, Object.values(p.totals))))] : []),
    ],
    notes: [],
  };
}

export async function outstandingReport(r: ReportRequest): Promise<ReportBody> {
  const all = (await Promise.all(r.properties.map(async (p) => (await outstanding(p)).rows.map((b) => ({ ...b, property: p.name, since: daysBetween(b.to, p.day.date), opened: b.from < p.day.date ? b.from : p.day.date }))))).flat();
  // A cancelled stay can still be to come: its fee is owed today.
  const rows = all.filter((b) => b.opened >= r.from && b.opened <= r.to).sort((a, b) => b.since - a.since);
  const ages = [['#not_due', -Infinity, 0], ['#up_to_30', 0, 30], ['#up_to_60', 31, 60], ['#over_60', 61, Infinity]] as const;
  const ageOf = (b: (typeof rows)[number]) => (b.bookingStatus === 'checked_in' && b.since <= 0 ? '#not_due' : (ages.slice(1).find(([, , to]) => b.since <= to)?.[0] ?? '#over_60'));
  return {
    figures: [{ key: 'owed', format: 'money', value: sum(rows, (b) => b.balance) }, { key: 'bills', format: 'number', value: rows.length }, { key: 'owed_all', format: 'money', value: sum(all, (b) => b.balance) }],
    chart: { key: 'ageing', kind: 'bars', format: 'money', labels: 'text', points: ages.map(([label]) => ({ label, value: sum(rows, (b) => (ageOf(b) === label ? b.balance : 0)) })) },
    tables: [table('balances', ['number', 'name', 'property', 'status', 'arrival:day', 'departure:day', 'days_since:number', 'total:money+', 'paid:money+', 'balance:money+'], rows.map((b) => [b.number, b.name, b.property, `#${b.bookingStatus ?? b.kind}`, b.from, b.to, Math.max(0, b.since), b.total, b.paid, b.balance]))],
    notes: ['outstanding'],
  };
}
