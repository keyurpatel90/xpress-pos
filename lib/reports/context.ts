import type { Dataset, DsItem, DsOrder, DsPayment } from './dataset';
import { businessDate, dayOfWeek, enumerateDates, localParts } from './dates';
import { fmtMoney, fmtNumber, fmtPercent, changePct, hourLabel } from './format';
import type { AppliedFilterKey, FilterKey, Filters, Kpi, KpiKey, ReportMeta, ValueFormat } from './types';
import { FILTER_LABELS, ORDER_STATUS_LABEL, ORDER_TYPE_LABEL, PAYMENT_LABEL } from './types';

export type Fact = {
  order: DsOrder;
  items: DsItem[];
  allValidItems: DsItem[];
  cancelledItems: DsItem[];
  gross: number;
  discountAmount: number;
  loyaltyDiscount: number;
  discount: number;
  tax: number;
  service: number;
  roundOff: number;
  total: number;
  net: number;
  collected: number;
  itemQty: number;
  payments: DsPayment[];
  paid: boolean;
  open: boolean;
  cancelled: boolean;
  businessDate: string | null;
  hour: number;
  weekday: number;
  cycleMinutes: number | null;
  staffId: string;
  staffName: string;
  cancelledValue: number;
  cancelledQty: number;
  customerKey: string | null;
  customerName: string | null;
};

export type PeriodFacts = { all: Fact[]; paid: Fact[]; cancelled: Fact[]; open: Fact[] };

export type ReportContext = {
  def: ReportMeta;
  dataset: Dataset;
  filters: Filters;
  from: string;
  to: string;
  preset: string;
  compare: boolean;
  previousFrom: string | null;
  previousTo: string | null;
  current: PeriodFacts;
  previous: PeriodFacts | null;
  liveOpen: Fact[];
  tz: string;
  currency: string;
  closeMinutes: number;
  nowMs: number;
  truncated?: boolean;
};

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v) || 0);

export type StaffOption = { id: string; name: string };
export type FilterOptions = {
  orderType: { value: string; label: string }[];
  payment: { value: string; label: string }[];
  orderStatus: { value: string; label: string }[];
  staff: { value: string; label: string }[];
  station: { value: string; label: string }[];
  category: { value: string; label: string }[];
  item: { value: string; label: string }[];
};

export function filterOptions(dataset: Dataset): FilterOptions {
  const stations = new Set<string>();
  const items: { value: string; label: string }[] = [];
  for (const m of dataset.menu) {
    stations.add(m.station);
    items.push({ value: m.id, label: m.name });
  }
  for (const o of dataset.orders) for (const it of o.items) if (it.station) stations.add(it.station);
  const staff = Object.values(dataset.staff).map((s) => ({ value: s.id, label: s.name }));
  if (dataset.orders.some((o) => !o.created_by)) staff.push({ value: '__unknown__', label: 'Unknown / import' });
  return {
    orderType: Object.entries(ORDER_TYPE_LABEL).map(([value, label]) => ({ value, label })),
    payment: Object.entries(PAYMENT_LABEL).map(([value, label]) => ({ value, label })),
    orderStatus: Object.entries(ORDER_STATUS_LABEL).map(([value, label]) => ({ value, label })),
    staff: staff.sort((a, b) => a.label.localeCompare(b.label)),
    station: [...stations].sort().map((s) => ({ value: s, label: s })),
    category: Object.entries(dataset.categories).map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label)),
    item: items.sort((a, b) => a.label.localeCompare(b.label)),
  };
}

export function appliedFilters(ctx: { dataset: Dataset; filters: Filters }): { key: AppliedFilterKey; value: string; label: string }[] {
  const out: { key: AppliedFilterKey; value: string; label: string }[] = [];
  const f = ctx.filters;
  const push = (key: AppliedFilterKey, value: string | undefined, label: string | undefined) => {
    if (value) out.push({ key, value, label: label ?? value });
  };
  push('orderType', f.orderType, f.orderType ? ORDER_TYPE_LABEL[f.orderType] ?? f.orderType : undefined);
  push('payment', f.payment, f.payment ? PAYMENT_LABEL[f.payment] ?? f.payment : undefined);
  push('staff', f.staff, f.staff ? ctx.dataset.staff[f.staff]?.name ?? 'Unknown / import' : undefined);
  push('orderStatus', f.orderStatus, f.orderStatus ? ORDER_STATUS_LABEL[f.orderStatus] ?? f.orderStatus : undefined);
  push('station', f.station, f.station);
  push('category', f.category, f.category ? ctx.dataset.categories[f.category] ?? f.category : undefined);
  push('item', f.item, f.item ? ctx.dataset.menu.find((m) => m.id === f.item)?.name ?? f.item : undefined);
  push('date', f.date, f.date ? `Business date ${f.date}` : undefined);
  push('hour', f.hour, f.hour !== undefined && f.hour !== '' ? hourLabel(Number(f.hour)) : undefined);
  return out;
}

function normalizePhone(phone: string | null | undefined) {
  const digits = (phone || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : null;
}

export function prepareFacts(dataset: Dataset, filters: Filters): Fact[] {
  const tz = dataset.restaurant.timezone;
  const close = dataset.settings.businessDayCloseMinutes;
  const menuById = new Map(dataset.menu.map((m) => [m.id, m]));
  const hasItemFilter = !!(filters.station || filters.category || filters.item);

  const matchesItem = (item: DsItem) => {
    if (filters.station && item.station !== filters.station) return false;
    if (filters.category || filters.item) {
      const menu = item.menu_item_id ? menuById.get(item.menu_item_id) : undefined;
      if (filters.category && menu?.category_id !== filters.category) return false;
      if (filters.item && item.menu_item_id !== filters.item) return false;
    }
    return true;
  };
  const matchesPayment = (method: string) => !filters.payment || method === filters.payment;

  const facts: Fact[] = [];
  for (const order of dataset.orders) {
    if (filters.orderType && order.order_type !== filters.orderType) continue;
    if (filters.orderStatus && order.status !== filters.orderStatus) continue;
    const staffId = order.created_by ?? '__unknown__';
    if (filters.staff && staffId !== filters.staff) continue;
    if (filters.payment && !order.payments.some((p) => matchesPayment(p.method))) continue;

    const allValidItems = order.items.filter((i) => i.status !== 'cancelled');
    const cancelledAll = order.items.filter((i) => i.status === 'cancelled');
    const items = hasItemFilter ? allValidItems.filter(matchesItem) : allValidItems;
    const cancelledItems = hasItemFilter ? cancelledAll.filter(matchesItem) : cancelledAll;
    if (hasItemFilter && items.length === 0 && cancelledItems.length === 0) continue;

    const lineValue = (i: DsItem) => (num(i.unit_price) + num(i.modifier_total)) * num(i.qty);
    const grossAll = allValidItems.reduce((s, i) => s + lineValue(i), 0);
    const gross = items.reduce((s, i) => s + lineValue(i), 0);
    const share = hasItemFilter ? (grossAll > 0 ? gross / grossAll : 0) : 1;

    const paid = order.status === 'paid';
    const cancelled = order.status === 'cancelled';
    const open = order.status === 'open';

    const discountAmount = round2(num(order.discount_amount) * share);
    const loyaltyDiscount = round2(num(order.loyalty_discount) * share);
    const discount = round2(discountAmount + loyaltyDiscount);
    const tax = round2(num(order.tax_amount) * share);
    const service = round2(num(order.service_charge) * share);
    const roundOff = round2(num(order.round_off) * share);
    const net = round2(gross - discount);
    const total = hasItemFilter ? round2(net + tax + service + roundOff) : round2(num(order.total));

    const payments = order.payments.filter((p) => matchesPayment(p.method));
    const collected = round2(payments.reduce((s, p) => s + num(p.amount), 0));

    const validatedAt = paid && order.paid_at ? order.paid_at : order.created_at;
    const bDate = businessDate(validatedAt, tz, close);
    const lp = localParts(validatedAt, tz);
    if (filters.hour !== undefined && filters.hour !== '' && String(lp?.hour ?? 0) !== String(filters.hour)) continue;
    const cycleMinutes = paid && order.paid_at
      ? Math.max(0, (new Date(order.paid_at).getTime() - new Date(order.created_at).getTime()) / 60000)
      : null;

    const cancelledValue = round2(cancelledItems.reduce((s, i) => s + lineValue(i), 0));
    const cancelledQty = cancelledItems.reduce((s, i) => s + num(i.qty), 0);

    const phone = normalizePhone(order.customer_phone) ?? normalizePhone(dataset.customers[order.customer_id ?? '']?.phone);
    const customerKey = order.customer_id ?? (phone ? `phone:${phone}` : null);
    const customerName = order.customer_id
      ? dataset.customers[order.customer_id]?.name ?? order.customer_name ?? null
      : order.customer_name ?? (phone ? `Guest ${phone.slice(-4)}` : null);

    const staff = dataset.staff[staffId];
    facts.push({
      order,
      items,
      allValidItems,
      cancelledItems,
      gross: round2(gross),
      discountAmount,
      loyaltyDiscount,
      discount,
      tax,
      service,
      roundOff,
      total,
      net,
      collected,
      itemQty: items.reduce((s, i) => s + num(i.qty), 0),
      payments,
      paid,
      open,
      cancelled,
      businessDate: bDate,
      hour: lp?.hour ?? 0,
      weekday: bDate ? dayOfWeek(bDate) : 0,
      cycleMinutes,
      staffId,
      staffName: staff?.name ?? 'Unknown / import',
      cancelledValue,
      cancelledQty,
      customerKey,
      customerName,
    });
  }
  return facts;
}

function splitFacts(all: Fact[]): PeriodFacts {
  return {
    all,
    paid: all.filter((f) => f.paid),
    cancelled: all.filter((f) => f.cancelled),
    open: all.filter((f) => f.open),
  };
}

function partition(facts: Fact[], from: string, to: string, date?: string): PeriodFacts {
  const all = facts.filter((f) => f.businessDate && f.businessDate >= from && f.businessDate <= to && (!date || f.businessDate === date));
  return splitFacts(all);
}

export function buildContext(args: {
  def: ReportMeta;
  dataset: Dataset;
  filters: Filters;
  from: string;
  to: string;
  preset: string;
  compare: boolean;
  previousFrom?: string | null;
  previousTo?: string | null;
  nowMs?: number;
  truncated?: boolean;
}): ReportContext {
  const { def, dataset, filters, from, to, preset, compare } = args;
  const facts = prepareFacts(dataset, filters);
  const current = partition(facts, from, to, filters.date);
  const wantPrevious = compare || def.builder.kind === 'dashboard'
    || (def.builder.kind === 'customers' && def.builder.mode === 'retention')
    || (def.builder.kind === 'inventory' && def.builder.mode === 'food_cost');
  const previous = wantPrevious && !filters.date && args.previousFrom && args.previousTo
    ? partition(facts, args.previousFrom, args.previousTo)
    : null;
  // Live open orders are not limited to the selected period.
  const liveOpen = facts.filter((f) => f.open);
  return {
    def,
    dataset,
    filters,
    from,
    to,
    preset,
    compare,
    previousFrom: previous ? args.previousFrom ?? null : null,
    previousTo: previous ? args.previousTo ?? null : null,
    current,
    previous,
    liveOpen,
    tz: dataset.restaurant.timezone,
    currency: dataset.restaurant.currency,
    closeMinutes: dataset.settings.businessDayCloseMinutes,
    nowMs: args.nowMs ?? Date.now(),
    truncated: args.truncated,
  };
}

// ---------------------------------------------------------------------------------------------
// Totals & derived metrics
// ---------------------------------------------------------------------------------------------

export type Totals = {
  orders: number;
  allOrders: number;
  gross: number;
  discountAmount: number;
  loyaltyDiscount: number;
  discount: number;
  net: number;
  tax: number;
  service: number;
  roundOff: number;
  total: number;
  collected: number;
  itemsSold: number;
  avgItems: number;
  aov: number;
  cancelledOrders: number;
  cancellationAmount: number;
  cancellationQty: number;
  cancellationRate: number;
  discountRate: number;
  openOrders: number;
  openValue: number;
};

export function totalsOf(period: PeriodFacts): Totals {
  const p = period.paid;
  const sum = (arr: Fact[], pick: (f: Fact) => number) => round2(arr.reduce((s, f) => s + pick(f), 0));
  const gross = sum(p, (f) => f.gross);
  const discount = sum(p, (f) => f.discount);
  const net = sum(p, (f) => f.net);
  const cancellationAmount = sum(period.all, (f) => f.cancelledValue);
  const orders = p.length;
  const itemsSold = p.reduce((s, f) => s + f.itemQty, 0);
  return {
    orders,
    allOrders: period.all.length,
    gross,
    discountAmount: sum(p, (f) => f.discountAmount),
    loyaltyDiscount: sum(p, (f) => f.loyaltyDiscount),
    discount,
    net,
    tax: sum(p, (f) => f.tax),
    service: sum(p, (f) => f.service),
    roundOff: sum(p, (f) => f.roundOff),
    total: sum(p, (f) => f.total),
    collected: sum(p, (f) => f.collected),
    itemsSold,
    avgItems: orders ? round2(itemsSold / orders) : 0,
    aov: orders ? round2(net / orders) : 0,
    cancelledOrders: period.cancelled.length,
    cancellationAmount,
    cancellationQty: period.all.reduce((s, f) => s + f.cancelledQty, 0),
    cancellationRate: gross + cancellationAmount > 0 ? round2((cancellationAmount / (gross + cancellationAmount)) * 100) : 0,
    discountRate: gross > 0 ? round2((discount / gross) * 100) : 0,
    openOrders: period.open.length,
    openValue: sum(period.open, (f) => f.total),
  };
}

export type KitchenMetric = { avgPrep: number | null; onTimeRate: number | null; count: number; late: number };

export function prepMinutesOf(item: DsItem): number | null {
  if (!item.ready_at) return null;
  const startIso = item.preparing_at || item.created_at;
  const start = new Date(startIso).getTime();
  const ready = new Date(item.ready_at).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(ready)) return null;
  return Math.max(0, (ready - start) / 60000);
}

export function kitchenMetric(facts: Fact[], slaMinutes: number): KitchenMetric {
  let total = 0;
  let count = 0;
  let late = 0;
  for (const f of facts) {
    if (!f.paid) continue;
    for (const item of f.items) {
      const m = prepMinutesOf(item);
      if (m === null) continue;
      total += m;
      count += 1;
      if (m > slaMinutes) late += 1;
    }
  }
  return {
    avgPrep: count > 0 ? round2(total / count) : null,
    onTimeRate: count > 0 ? round2(((count - late) / count) * 100) : null,
    count,
    late,
  };
}

export type Derived = {
  totals: Totals;
  uniqueItems: number;
  avgCycle: number | null;
  kitchen: KitchenMetric;
  openLive: { count: number; value: number; oldestMinutes: number; paid: number };
  byDay: {
    dates: string[];
    net: number[];
    gross: number[];
    discount: number[];
    tax: number[];
    orders: number[];
    collected: number[];
    aov: number[];
    items: number[];
    cancellations: number[];
    cancelledOrders: number[];
  };
};

export function derive(period: PeriodFacts, ctx: ReportContext, liveOpen: Fact[]): Derived {
  const totals = totalsOf(period);
  const itemIds = new Set<string>();
  for (const f of period.paid) for (const it of f.items) if (it.menu_item_id) itemIds.add(it.menu_item_id);
  const dates = enumerateDates(ctx.from, ctx.to);
  const index = new Map(dates.map((d, i) => [d, i]));
  const arrays = {
    net: new Array(dates.length).fill(0), gross: new Array(dates.length).fill(0), discount: new Array(dates.length).fill(0),
    tax: new Array(dates.length).fill(0), orders: new Array(dates.length).fill(0), collected: new Array(dates.length).fill(0),
    items: new Array(dates.length).fill(0), cancellations: new Array(dates.length).fill(0), cancelledOrders: new Array(dates.length).fill(0),
  };
  for (const f of period.all) {
    if (!f.businessDate) continue;
    const i = index.get(f.businessDate);
    if (i === undefined) continue;
    arrays.cancellations[i] = round2(arrays.cancellations[i] + f.cancelledValue);
    if (f.cancelled) arrays.cancelledOrders[i] += 1;
    if (f.paid) {
      arrays.net[i] = round2(arrays.net[i] + f.net);
      arrays.gross[i] = round2(arrays.gross[i] + f.gross);
      arrays.discount[i] = round2(arrays.discount[i] + f.discount);
      arrays.tax[i] = round2(arrays.tax[i] + f.tax);
      arrays.collected[i] = round2(arrays.collected[i] + f.collected);
      arrays.items[i] += f.itemQty;
      arrays.orders[i] += 1;
    }
  }
  const aov = arrays.orders.map((n, i) => (n > 0 ? round2(arrays.net[i] / n) : 0));
  const oldest = liveOpen.reduce((max, f) => {
    const age = (ctx.nowMs - new Date(f.order.created_at).getTime()) / 60000;
    return Math.max(max, age);
  }, 0);
  const openLive = {
    count: liveOpen.length,
    value: round2(liveOpen.reduce((s, f) => s + f.total, 0)),
    oldestMinutes: round2(oldest),
    paid: 0,
  };
  const cycles = period.paid.map((f) => f.cycleMinutes).filter((v): v is number => v !== null);
  return {
    totals,
    uniqueItems: itemIds.size,
    avgCycle: cycles.length ? round2(cycles.reduce((s, v) => s + v, 0) / cycles.length) : null,
    kitchen: kitchenMetric(period.paid, ctx.dataset.settings.slaMinutes),
    openLive,
    byDay: { dates, net: arrays.net, gross: arrays.gross, discount: arrays.discount, tax: arrays.tax, orders: arrays.orders, collected: arrays.collected, aov, items: arrays.items, cancellations: arrays.cancellations, cancelledOrders: arrays.cancelledOrders },
  };
}

// ---------------------------------------------------------------------------------------------
// KPIs
// ---------------------------------------------------------------------------------------------

type KpiMeta = { label: string; help: string; format: ValueFormat; higherIsBetter?: boolean; href?: string; rate?: boolean };

export const KPI_META: Record<KpiKey, KpiMeta> = {
  gross: { label: 'Gross Sales', help: 'Value of items sold before discounts: (unit price + modifiers) × quantity on settled bills.', format: 'currency', higherIsBetter: true, href: '/app/reports/r/gross-vs-net-sales' },
  net: { label: 'Net Sales', help: 'Gross item sales minus bill discounts and loyalty redemptions. Tax and service charge are excluded.', format: 'currency', higherIsBetter: true, href: '/app/reports/r/daily-sales-summary' },
  orders: { label: 'Completed Orders', help: 'Bills settled (paid) in the selected period.', format: 'number', higherIsBetter: true, href: '/app/reports/r/complete-order-register' },
  allOrders: { label: 'Total Orders', help: 'Every order placed in the period, including open and cancelled orders.', format: 'number', higherIsBetter: true, href: '/app/reports/r/complete-order-register' },
  aov: { label: 'Average Order Value', help: 'Net sales ÷ completed orders.', format: 'currency', higherIsBetter: true, href: '/app/reports/r/average-order-value' },
  discount: { label: 'Total Discounts', help: 'Bill-level discounts plus loyalty point redemptions on settled bills.', format: 'currency', higherIsBetter: false, href: '/app/reports/r/discount-summary' },
  discountRate: { label: 'Discount Rate', help: 'Total discounts as a share of gross sales.', format: 'percent', higherIsBetter: false, rate: true, href: '/app/reports/r/discount-summary' },
  tax: { label: 'Total Tax Collected', help: 'Tax recorded on settled bills. Reported separately from net sales.', format: 'currency', href: '/app/reports/r/tax-gst-summary' },
  service: { label: 'Service Charge', help: 'Service charge billed on settled bills.', format: 'currency' },
  total: { label: 'Bill Total', help: 'Amount billed to guests on settled bills: net sales + service charge + tax, including round-off.', format: 'currency', href: '/app/reports/r/day-end-closing' },
  collected: { label: 'Net Payment Collections', help: 'Payment lines recorded at settlement across cash, UPI, card and other. Split payments are counted once per line.', format: 'currency', higherIsBetter: true, href: '/app/reports/r/payment-collection-by-method' },
  itemsSold: { label: 'Items Sold', help: 'Total quantity on settled bills, excluding cancelled items.', format: 'number', higherIsBetter: true, href: '/app/reports/r/item-wise-sales' },
  avgItems: { label: 'Average Items per Order', help: 'Items sold ÷ completed orders.', format: 'decimal', higherIsBetter: true, href: '/app/reports/r/average-items-per-order' },
  cancellationAmount: { label: 'Cancellation Amount', help: 'Pre-discount value of cancelled and voided items. Cancelled bills are zeroed by the order engine, so the value is rebuilt from the cancelled item lines.', format: 'currency', higherIsBetter: false, href: '/app/reports/r/cancelled-orders' },
  cancellationRate: { label: 'Cancellation Rate', help: 'Cancelled item value as a share of gross sales plus cancellations.', format: 'percent', higherIsBetter: false, rate: true, href: '/app/reports/r/item-cancellation' },
  cancelledOrders: { label: 'Cancelled Orders', help: 'Orders cancelled before settlement.', format: 'number', higherIsBetter: false, href: '/app/reports/r/cancelled-orders' },
  openOrders: { label: 'Open Orders', help: 'Orders still open right now and not yet settled.', format: 'number', higherIsBetter: false, href: '/app/reports/r/open-and-pending-orders' },
  avgCycle: { label: 'Average Order Time', help: 'Average time from opening an order to collecting payment on settled bills.', format: 'minutes', higherIsBetter: false, href: '/app/reports/r/order-completion-time' },
  avgPrep: { label: 'Avg Kitchen Preparation Time', help: 'Average time from kitchen start (preparing) to ready. Uses real timestamps captured on each item.', format: 'minutes', higherIsBetter: false, href: '/app/reports/r/average-food-preparation-time' },
  onTimeRate: { label: 'On-Time Completion Rate', help: 'Share of kitchen items marked ready within the configured target time.', format: 'percent', higherIsBetter: true, rate: true, href: '/app/reports/r/kitchen-sla-compliance' },
  uncollected: { label: 'Uncollected (Open Bills)', help: 'Bill value of orders that are still open right now.', format: 'currency', higherIsBetter: false, href: '/app/reports/r/paid-vs-pending-payments' },
  uniqueItems: { label: 'Distinct Items Sold', help: 'Number of different menu items that appear on settled bills in the period.', format: 'number', higherIsBetter: true, href: '/app/reports/r/item-wise-sales' },
  refunds: { label: 'Refund Amount', help: 'Refunds issued against bills. Refund records are not stored in the current schema.', format: 'currency', higherIsBetter: false },
};

export function deriveFor(period: PeriodFacts, ctx: ReportContext, liveOpen: Fact[]): Derived {
  return derive(period, ctx, liveOpen);
}

function kpiValue(key: KpiKey, d: Derived, ctx: ReportContext): { value: number | null; unavailable?: string } {
  const t = d.totals;
  switch (key) {
    case 'gross': return { value: t.gross };
    case 'net': return { value: t.net };
    case 'orders': return { value: t.orders };
    case 'allOrders': return { value: t.allOrders };
    case 'aov': return { value: t.aov };
    case 'discount': return { value: t.discount };
    case 'discountRate': return { value: t.discountRate };
    case 'tax': return { value: t.tax };
    case 'service': return { value: t.service };
    case 'total': return { value: t.total };
    case 'collected': return { value: t.collected };
    case 'itemsSold': return { value: t.itemsSold };
    case 'avgItems': return { value: t.avgItems };
    case 'cancellationAmount': return { value: t.cancellationAmount };
    case 'cancellationRate': return { value: t.cancellationRate };
    case 'cancelledOrders': return { value: t.cancelledOrders };
    case 'openOrders': return { value: d.openLive.count };
    case 'uncollected': return { value: d.openLive.value };
    case 'avgCycle': return { value: d.avgCycle };
    case 'uniqueItems': return { value: d.uniqueItems };
    case 'avgPrep': {
      if (!ctx.dataset.capabilities.kitchenTimestamps) return { value: null, unavailable: 'Needs kitchen timestamps — run supabase/reporting.sql' };
      if (d.kitchen.avgPrep === null) return { value: null, unavailable: 'No items marked ready in this period yet' };
      return { value: d.kitchen.avgPrep };
    }
    case 'onTimeRate': {
      if (!ctx.dataset.capabilities.kitchenTimestamps) return { value: null, unavailable: 'Needs kitchen timestamps — run supabase/reporting.sql' };
      if (d.kitchen.onTimeRate === null) return { value: null, unavailable: 'No items marked ready in this period yet' };
      return { value: d.kitchen.onTimeRate };
    }
    case 'refunds': return { value: null, unavailable: 'Refunds are not recorded in the current schema' };
    default: return { value: null };
  }
}

export function previousDerived(ctx: ReportContext): Derived | null {
  if (!ctx.previous || !ctx.previousFrom || !ctx.previousTo) return null;
  return derive(ctx.previous, { ...ctx, from: ctx.previousFrom, to: ctx.previousTo }, []);
}

export function buildKpis(ctx: ReportContext, keys: KpiKey[], curDerived: Derived, prevDerived: Derived | null): Kpi[] {
  const link = (href?: string) => {
    if (!href) return undefined;
    const params = new URLSearchParams();
    params.set('preset', ctx.preset === 'custom' ? 'custom' : ctx.preset);
    params.set('from', ctx.from);
    params.set('to', ctx.to);
    if (ctx.compare) params.set('compare', '1');
    return `${href}?${params.toString()}`;
  };
  return keys.map((key) => {
    const meta = KPI_META[key];
    const cur = kpiValue(key, curDerived, ctx);
    const prev = prevDerived ? kpiValue(key, prevDerived, { ...ctx, from: ctx.previousFrom ?? ctx.from, to: ctx.previousTo ?? ctx.to }) : null;
    const prevVal = prev?.value ?? null;
    let delta: number | null = null;
    if (!cur.unavailable && cur.value !== null && prevVal !== null && ctx.previous) {
      delta = meta.rate ? round2(cur.value - prevVal) : changePct(cur.value, prevVal);
    }
    let spark: number[] | undefined;
    if (['net', 'gross', 'discount', 'tax', 'orders', 'collected', 'aov'].includes(key)) {
      const map: Record<string, number[]> = {
        net: curDerived.byDay.net, gross: curDerived.byDay.gross, discount: curDerived.byDay.discount,
        tax: curDerived.byDay.tax, orders: curDerived.byDay.orders, collected: curDerived.byDay.collected, aov: curDerived.byDay.aov,
      };
      const arr = map[key];
      if (arr && arr.some((v) => v > 0)) spark = arr;
    }
    return {
      key,
      label: meta.label,
      help: meta.help,
      format: meta.format,
      value: cur.unavailable ? null : cur.value,
      previous: ctx.previous ? prevVal : undefined,
      delta,
      deltaUnit: meta.rate ? 'pp' : 'percent',
      higherIsBetter: meta.higherIsBetter,
      unavailable: cur.unavailable,
      href: link(meta.href),
      spark,
    };
  });
}

export function filterLabel(key: FilterKey) {
  return FILTER_LABELS[key];
}

// ---------------------------------------------------------------------------------------------
// Shared formatting helpers used by insight / ask text
// ---------------------------------------------------------------------------------------------

export function moneyText(value: number, currency: string) {
  return fmtMoney(round2(value), currency);
}

export function plainText(value: number) {
  return fmtNumber(round2(value));
}

export function pctText(value: number) {
  return fmtPercent(round2(value));
}
