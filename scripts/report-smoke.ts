/**
 * Smoke test for the reporting engine.
 * Builds an in-memory dataset (no network, no database) and runs every report in the catalogue,
 * the dashboard and the insight rules to make sure calculations execute, serialise and stay consistent.
 *
 * Run with:  npx --yes tsx scripts/report-smoke.ts
 */
import { CATALOG, reportById } from '../lib/reports/catalog';
import { buildContext, totalsOf } from '../lib/reports/context';
import type { Dataset, DsItem, DsOrder } from '../lib/reports/dataset';
import { formatRangeLabel, previousRange, resolvePreset } from '../lib/reports/dates';
import { runReport } from '../lib/reports/engine';
import type { Filters, ReportResult } from '../lib/reports/types';

const TZ = 'Asia/Kolkata';
const today = resolvePreset('today', TZ).from;
const period = resolvePreset('last_7', TZ);
const prev = previousRange(period.from, period.to);
const anchor = new Date(`${period.to}T06:00:00.000Z`);

function iso(dayOffset: number, hoursFromAnchor: number, minutes = 0) {
  const t = anchor.getTime() + dayOffset * 86400000 + hoursFromAnchor * 3600000 + minutes * 60000;
  return new Date(t).toISOString();
}

const staff = {
  u1: { id: 'u1', name: 'Riya Sharma', role: 'cashier' },
  u2: { id: 'u2', name: 'Arjun Mehta', role: 'owner' },
  u3: { id: 'u3', name: 'Imran Khan', role: 'cashier' },
};

const categories = { c1: 'Starters', c2: 'Main Course', c3: 'Beverages' };
const menu = [
  { id: 'm1', name: 'Paneer Tikka', category_id: 'c1', category: 'Starters', price: 240, station: 'Tandoor', tax_rate: 5 },
  { id: 'm2', name: 'Veg Spring Roll', category_id: 'c1', category: 'Starters', price: 160, station: 'Kitchen', tax_rate: 5 },
  { id: 'm3', name: 'Dal Makhani', category_id: 'c2', category: 'Main Course', price: 220, station: 'Kitchen', tax_rate: 5 },
  { id: 'm4', name: 'Butter Naan', category_id: 'c2', category: 'Main Course', price: 50, station: 'Tandoor', tax_rate: 5 },
  { id: 'm5', name: 'Masala Chai', category_id: 'c3', category: 'Beverages', price: 30, station: 'Bar', tax_rate: 5 },
  { id: 'm6', name: 'Fresh Lime Soda', category_id: 'c3', category: 'Beverages', price: 70, station: 'Bar', tax_rate: 12 },
];

let seq = 100;
function makeOrder(dayOffset: number, hoursFromAnchor: number, opts: {
  status: 'paid' | 'open' | 'cancelled'; type?: string; staffId?: string; items: { id: string; qty: number; status?: string; modifiers?: { name: string; price: number }[] }[];
  customerId?: string | null; customerName?: string; customerPhone?: string; discountType?: 'none' | 'percent' | 'flat'; discountValue?: number;
  payments?: { method: string; amount: number }[]; paidLagMinutes?: number; kitchen?: boolean;
}): DsOrder {
  const createdAt = iso(dayOffset, hoursFromAnchor);
  seq += 1;
  const items: DsItem[] = opts.items.map((it, idx) => {
    const m = menu.find((x) => x.id === it.id)!;
    const mods = it.modifiers ?? [];
    const modTotal = mods.reduce((s, x) => s + x.price, 0);
    const kitchenStart = opts.kitchen ? new Date(new Date(createdAt).getTime() + 5 * 60000).toISOString() : null;
    const ready = opts.kitchen ? new Date(new Date(createdAt).getTime() + (25 + idx * 6) * 60000).toISOString() : null;
    return {
      id: `i-${seq}-${idx}`, order_id: `o-${seq}`, menu_item_id: it.id, name: m.name, unit_price: m.price, qty: it.qty, tax_rate: m.tax_rate,
      modifier_total: modTotal, modifiers: mods, station: m.station, status: it.status ?? (opts.status === 'paid' ? (opts.kitchen ? 'served' : 'new') : opts.status === 'cancelled' ? 'cancelled' : 'new'),
      kot_no: 1, created_at: createdAt, preparing_at: opts.kitchen ? kitchenStart : null, ready_at: ready, served_at: opts.kitchen && opts.status === 'paid' ? ready : null,
    };
  });
  const gross = items.reduce((s, it) => s + (it.unit_price + it.modifier_total) * it.qty, 0);
  const cancelledItems = items.filter((i) => i.status === 'cancelled');
  const valid = items.filter((i) => i.status !== 'cancelled');
  const validGross = valid.reduce((s, it) => s + (it.unit_price + it.modifier_total) * it.qty, 0);
  const discountAmount = opts.status === 'cancelled' ? 0 : opts.discountType === 'percent' ? Math.round(validGross * (opts.discountValue ?? 0)) / 100 : opts.discountType === 'flat' ? Math.min(opts.discountValue ?? 0, validGross) : 0;
  const net = validGross - discountAmount;
  const tax = Math.round(valid.reduce((s, it) => s + (it.unit_price + it.modifier_total) * it.qty * it.tax_rate, 0) * (validGross > 0 ? net / validGross : 0)) / 100;
  const total = opts.status === 'cancelled' ? 0 : Math.round(net + tax);
  const paidAt = opts.status === 'paid' ? new Date(new Date(createdAt).getTime() + (opts.paidLagMinutes ?? 35) * 60000).toISOString() : null;
  const payments = opts.status === 'paid'
    ? (opts.payments ?? [{ method: 'cash', amount: total }]).map((p, i) => ({ id: `p-${seq}-${i}`, method: p.method, amount: p.amount, created_at: paidAt ?? createdAt }))
    : [];
  return {
    id: `o-${seq}`, order_no: seq, order_type: opts.type ?? 'dine_in', customer_id: opts.customerId ?? null,
    customer_name: opts.customerName ?? null, customer_phone: opts.customerPhone ?? null, status: opts.status,
    subtotal: opts.status === 'cancelled' ? 0 : validGross, discount_type: opts.discountType ?? 'none', discount_value: opts.discountValue ?? 0,
    discount_amount: opts.status === 'cancelled' ? 0 : discountAmount, loyalty_points_used: 0, loyalty_discount: 0,
    service_charge: 0, tax_amount: opts.status === 'cancelled' ? 0 : tax, round_off: 0, total,
    invoice_no: opts.status === 'paid' ? `INV-${String(seq).padStart(5, '0')}` : null, paid_at: paidAt, kot_count: 1,
    created_by: opts.staffId ?? 'u1', created_at: createdAt, items, payments,
  };
}

const orders: DsOrder[] = [];
const cookie = [
  { id: 'm1', qty: 2, modifiers: [{ name: 'Extra cheese', price: 40 }] },
  { id: 'm4', qty: 3 },
  { id: 'm5', qty: 2 },
];
for (let d = -14; d <= 0; d += 1) {
  const count = d === -2 ? 3 : 9;
  for (let n = 0; n < count; n += 1) {
    const hour = n < 5 ? 13 + n : 19 + (n - 5) * 0.6;
    const type = n % 3 === 0 ? 'delivery' : n % 3 === 1 ? 'takeaway' : 'dine_in';
    const staffId = n % 2 === 0 ? 'u1' : n % 3 === 0 ? 'u3' : 'u2';
    const cust = n % 4 === 0 ? { customerId: 'cust1', customerName: 'Neha Kapoor', customerPhone: '9876543210' } : n % 4 === 1 ? { customerId: 'cust2', customerName: 'Rahul Verma', customerPhone: '9812345678' } : {};
    const variant = n % 5;
    const items = variant === 0 ? cookie : variant === 1 ? [{ id: 'm1', qty: 1 }, { id: 'm4', qty: 4 }] : variant === 2 ? [{ id: 'm3', qty: 2 }, { id: 'm4', qty: 2 }] : variant === 3 ? [{ id: 'm2', qty: 1 }, { id: 'm6', qty: 1 }] : [{ id: 'm3', qty: 1 }, { id: 'm4', qty: 1 }, { id: 'm5', qty: 1 }];
    const pay = n % 6 === 0 ? [{ method: 'cash', amount: 200 }, { method: 'upi', amount: 100 }] : n % 2 === 0 ? [{ method: 'upi', amount: 0 }] : [{ method: 'cash', amount: 0 }];
    void pay;
    const kitchen = n % 4 !== 3;
    const withDiscount = n % 7 === 0 ? { discountType: 'percent' as const, discountValue: 10 } : n % 11 === 0 ? { discountType: 'flat' as const, discountValue: 50 } : {};
    if (d === -1 && n === 0) {
      orders.push(makeOrder(d, hour, { status: 'open', type, staffId, items, ...cust, kitchen }));
    } else if (d === -3 && n === 1) {
      orders.push(makeOrder(d, hour, { status: 'cancelled', type, staffId, items }));
    } else {
      // compute total first for split payments
      const draft = makeOrder(d, hour, { status: 'paid', type, staffId, items, ...cust, ...withDiscount, kitchen, payments: [{ method: 'cash', amount: 1 }] });
      const split = n % 6 === 0 ? [{ method: 'cash', amount: Math.floor(draft.total * 0.6) }, { method: 'upi', amount: draft.total - Math.floor(draft.total * 0.6) }] : n % 2 === 0 ? [{ method: 'upi', amount: draft.total }] : [{ method: 'cash', amount: draft.total }];
      orders.push({ ...draft, payments: split.map((p, i) => ({ id: `pay-${draft.id}-${i}`, method: p.method, amount: p.amount, created_at: draft.paid_at ?? draft.created_at })) });
    }
  }
}

const dataset: Dataset = {
  restaurant: { id: 'r1', name: 'Xpress Demo Kitchen', timezone: TZ, currency: 'INR', taxInclusive: false, serviceChargePct: 0 },
  profile: { id: 'u2', role: 'owner', fullName: 'Arjun Mehta' },
  orders,
  staff,
  menu,
  categories,
  recipes: [
    { menu_item_id: 'm1', inventory_item_id: 'inv1', quantity: 0.18 },
    { menu_item_id: 'm4', inventory_item_id: 'inv2', quantity: 0.08 },
    { menu_item_id: 'm3', inventory_item_id: 'inv3', quantity: 0.12 },
  ],
  inventory: [
    { id: 'inv1', name: 'Paneer', unit: 'kg', quantity: 12, reorder_level: 4, cost_per_unit: 420, supplier: 'Fresh Dairy' },
    { id: 'inv2', name: 'Wheat flour', unit: 'kg', quantity: 30, reorder_level: 10, cost_per_unit: 48, supplier: 'Sharma Traders' },
    { id: 'inv3', name: 'Black lentils', unit: 'kg', quantity: 8, reorder_level: 10, cost_per_unit: 140, supplier: 'Sharma Traders' },
  ],
  movements: [
    { id: 'sm1', inventory_item_id: 'inv1', change: -3.2, reason: 'sale', created_at: iso(-1, 6), note: null },
    { id: 'sm2', inventory_item_id: 'inv2', change: -5.5, reason: 'sale', created_at: iso(-1, 6), note: null },
    { id: 'sm3', inventory_item_id: 'inv1', change: 10, reason: 'purchase', created_at: iso(-4, 4), note: 'Weekly purchase' },
    { id: 'sm4', inventory_item_id: 'inv2', change: 25, reason: 'purchase', created_at: iso(-4, 4), note: 'Weekly purchase' },
    { id: 'sm5', inventory_item_id: 'inv3', change: -0.8, reason: 'wastage', created_at: iso(-2, 5), note: 'Burnt batch' },
    { id: 'sm6', inventory_item_id: 'inv1', change: -0.5, reason: 'sale', created_at: iso(-9, 5), note: null },
  ],
  customers: {
    cust1: { id: 'cust1', name: 'Neha Kapoor', phone: '9876543210', created_at: iso(-2, 5), visits: 6, total_spent: 4200 },
    cust2: { id: 'cust2', name: 'Rahul Verma', phone: '9812345678', created_at: iso(-40, 5), visits: 12, total_spent: 9200 },
  },
  settings: { slaMinutes: 20, sensitivity: 'medium', businessDayCloseMinutes: 0, defaultPreset: 'last_7', persisted: true },
  capabilities: { kitchenTimestamps: true, recipes: true, inventory: true, savedReports: true, refunds: false, customers: true },
  loadedAt: new Date().toISOString(),
  latestPaidAt: orders.reduce<string | null>((l, o) => (o.paid_at && (!l || o.paid_at > l) ? o.paid_at : l), null),
};

const results: { id: string; status: string; kpis: number; charts: number; tables: number; rows: number }[] = [];
const failures: string[] = [];

for (const def of CATALOG) {
  const filters: Filters = {};
  const ctx = buildContext({
    def, dataset, filters, from: period.from, to: period.to, preset: period.preset, compare: def.section === 'dashboard',
    previousFrom: prev.from, previousTo: prev.to,
  });
  try {
    const res: ReportResult = runReport(ctx, { page: 1, pageSize: 20 });
    const json = JSON.stringify(res);
    if (json.includes('NaN')) failures.push(`${def.id}: contains NaN`);
    if (json.includes('undefined')) failures.push(`${def.id}: contains undefined`);
    results.push({ id: def.id, status: res.unavailable ? 'unavailable' : 'ok', kpis: res.kpis.length, charts: res.charts.length, tables: res.tables.length, rows: res.tables.reduce((s, t) => s + t.total, 0) });
  } catch (e) {
    failures.push(`${def.id}: ${(e as Error).stack?.split('\n').slice(0, 3).join(' | ') ?? String(e)}`);
  }
}

// Consistency checks on the core metric definitions
const checkDef = reportById('owner-dashboard')!;
const ctx = buildContext({ def: checkDef, dataset, filters: {}, from: period.from, to: period.to, preset: period.preset, compare: true, previousFrom: prev.from, previousTo: prev.to });
const totals = totalsOf(ctx.current);
const kpis = Object.fromEntries(runReport(ctx).kpis.map((k) => [k.key, k]));
const close = (a: number, b: number) => Math.abs(a - b) < 0.011;
if (!close(totals.net, totals.gross - totals.discount)) failures.push('Definition: net != gross - discount');
if (!close(Number(kpis.net.value), totals.net)) failures.push('Definition: net KPI does not equal net sales total');
if (!close(Number(kpis.aov.value), totals.orders > 0 ? totals.net / totals.orders : 0)) failures.push('Definition: AOV mismatch');
if (!close(totals.collected, totals.total)) failures.push(`Definition: collections (${totals.collected}) != bill totals (${totals.total}) for settled bills`);
const paidFacts = ctx.current.paid;
if (paidFacts.some((f) => f.payments.length === 0)) failures.push('Definition: a settled bill has no payment line');

// Check a report with filters + sorting + search + pagination
const reg = reportById('complete-order-register')!;
const regCtx = buildContext({ def: reg, dataset, filters: { orderType: 'dine_in' }, from: period.from, to: period.to, preset: period.preset, compare: false, previousFrom: prev.from, previousTo: prev.to });
const regRes = runReport(regCtx, { sort: 'total', dir: 'desc', page: 1, pageSize: 5 });
if (regRes.tables[0].rows.length > 5) failures.push('Pagination: too many rows');
if (regRes.tables[0].total <= 5) failures.push('Pagination: filter did not apply');
if (regRes.tables[0].rows.some((r: Record<string, unknown>) => r.type !== 'Dine-in')) failures.push('Filter: order type not applied');
const sorted = regRes.tables[0].rows.map((r: Record<string, unknown>) => Number(r.total));
if (sorted.some((v, i) => i > 0 && v > sorted[i - 1])) failures.push('Sorting: totals not descending');

// Unavailable reports must not contain any numbers in KPI/chart/table payloads
const unavailable = results.filter((r) => r.status === 'unavailable');
for (const u of unavailable) {
  if (u.kpis || u.charts || u.tables) failures.push(`Unavailable report ${u.id} returned data`);
}

const ok = results.filter((r) => r.status === 'ok').length;
console.log(`Period: ${formatRangeLabel(period.from, period.to)} (${period.from} → ${period.to}), previous ${prev.from} → ${prev.to}`);
console.log(`Catalogue: ${CATALOG.length} reports — ${ok} available with data, ${unavailable.length} unavailable with dependency notes.`);
console.log(`Settled bills: ${totals.orders}, net ${totals.net}, gross ${totals.gross}, discounts ${totals.discount}, cancelled value ${totals.cancellationAmount}, collected ${totals.collected}`);
console.log(`Insights generated: ${runReport(ctx).insights?.length ?? 0}`);
if (failures.length) {
  console.error('\nFAILURES:');
  for (const f of failures) console.error(' - ' + f);
  process.exit(1);
}
const zero = results.filter((r) => r.status === 'ok' && r.charts === 0 && r.tables === 0);
if (zero.length) console.log('Reports with no chart/table:', zero.map((z) => z.id).join(', '));
console.log('\nAll report definitions executed successfully without errors.');
void today;
