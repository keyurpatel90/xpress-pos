import type { Fact, ReportContext } from './context';
import { buildKpis, derive, previousDerived, round2 } from './context';
import type { DsItem } from './dataset';
import { changePct, fmtMoney, fmtTime, hourLabel } from './format';
import { enumerateDates, formatRangeLabel, shortDate } from './dates';
import {
  buildBuckets, customKpi, DIMENSION_LABEL, makeTable, SERIES_META, seriesValue, statsOfFacts, ctxKpiHref,
  type BuilderOutput,
} from './shared';
import type {
  Builder, BreakdownDim, ChartSpec, ColorKey, ColumnSpec, DrillParam, Kpi, Row, SeriesKey, TableSpec, ValueFormat,
} from './types';
import { ORDER_STATUS_LABEL, ORDER_TYPE_LABEL, PAYMENT_LABEL } from './types';
import { kitchenOpsBuilder, kitchenTimeBuilder, customersBuilder, taxBuilder, inventoryBuilder } from './builders-domain';

export const DELAYED_ORDER_MINUTES = 45;

type Extract<B, K extends string> = B extends { kind: K } ? B : never;
type TimeseriesB = Extract<Builder, 'timeseries'>;
type BreakdownB = Extract<Builder, 'breakdown'>;
type CompareB = Extract<Builder, 'compare'>;
type MatrixB = Extract<Builder, 'matrix'>;
type OrdersB = Extract<Builder, 'orders'>;
type PaymentsB = Extract<Builder, 'payments'>;
type DiscountsB = Extract<Builder, 'discounts'>;

const num = (v: unknown) => Number(v ?? 0) || 0;
const money = (ctx: ReportContext) => (v: number) => fmtMoney(round2(v), ctx.currency);

export function runBuilder(ctx: ReportContext, builder: Builder): BuilderOutput {
  switch (builder.kind) {
    case 'timeseries': return timeseriesBuilder(ctx, builder);
    case 'breakdown': return breakdownBuilder(ctx, builder);
    case 'compare': return compareBuilder(ctx, builder);
    case 'matrix': return matrixBuilder(ctx, builder);
    case 'aov': return aovBuilder(ctx);
    case 'grossVsNet': return grossVsNetBuilder(ctx);
    case 'orders': return ordersBuilder(ctx, builder);
    case 'payments': return paymentsBuilder(ctx, builder);
    case 'discounts': return discountsBuilder(ctx, builder);
    case 'kitchenTime': return kitchenTimeBuilder(ctx, builder);
    case 'kitchenOps': return kitchenOpsBuilder(ctx, builder);
    case 'customers': return customersBuilder(ctx, builder);
    case 'tax': return taxBuilder(ctx, builder);
    case 'inventory': return inventoryBuilder(ctx, builder);
    default: return {};
  }
}

// =============================================================================================
// Time series
// =============================================================================================

const GROUP_LABEL: Record<string, string> = {
  day: 'day', week: 'week', month: 'month', year: 'year', hour: 'hour of day', weekday: 'day of week',
};

function timeseriesBuilder(ctx: ReportContext, b: TimeseriesB): BuilderOutput {
  const buckets = buildBuckets(b.groupBy, ctx.current.all, ctx.from, ctx.to, ctx.tz, ctx.closeMinutes);
  const stats = buckets.map((bk) => statsOfFacts(bk.facts));
  const categories = buckets.map((bk) => bk.label);
  const categoryValues = buckets.map((bk) => bk.key);
  const defs = b.series.map((k) => ({ key: k, ...SERIES_META[k], values: stats.map((s) => seriesValue(s, k)) }));
  const primaryFormat = defs[0]?.format ?? 'currency';
  const chartDefs = defs.filter((d) => d.format === primaryFormat).map((d) => ({ name: d.label, values: d.values, color: d.color }));
  if (ctx.compare && ctx.previous && ctx.previousFrom && ctx.previousTo && b.groupBy === 'day') {
    const prevBuckets = buildBuckets('day', ctx.previous.all, ctx.previousFrom, ctx.previousTo, ctx.tz, ctx.closeMinutes);
    const prevStats = prevBuckets.map((bk) => statsOfFacts(bk.facts));
    const primary = b.series[0];
    if (primary && prevStats.some((s) => seriesValue(s, primary) !== 0)) {
      chartDefs.push({ name: 'Previous period', values: categories.map((_, i) => (prevStats[i] ? seriesValue(prevStats[i], primary) : 0)), color: 'slate' });
    }
  }
  const chartTitle = b.title ?? `${defs[0]?.label ?? 'Sales'} by ${GROUP_LABEL[b.groupBy]}`;
  const drillParam: DrillParam | undefined = b.groupBy === 'day' ? 'date' : b.groupBy === 'hour' ? 'hour' : undefined;
  const chartType = b.chart === 'stacked' ? 'stacked' : b.chart;
  const chart: ChartSpec = {
    key: `trend_${b.groupBy}`,
    type: chartType,
    title: chartTitle,
    subtitle: ctx.compare && ctx.previous ? `Compared with ${formatRangeLabel(ctx.previousFrom ?? '', ctx.previousTo ?? '')}` : undefined,
    format: primaryFormat,
    categories,
    categoryValues,
    series: chartDefs,
    drill: drillParam ? { reportId: 'complete-order-register', param: drillParam } : undefined,
    empty: 'No matching sales in this period.',
  };
  const columns: ColumnSpec[] = [
    { key: 'bucket', label: b.groupBy === 'hour' ? 'Hour' : b.groupBy === 'weekday' ? 'Day' : b.groupBy === 'month' ? 'Month' : b.groupBy === 'year' ? 'Year' : 'Date', strong: true },
    ...defs.map((d) => ({ key: d.key, label: d.label, format: d.format, align: 'right' as const })),
  ];
  const rows: Row[] = buckets.map((bk, i) => {
    const row: Row = { bucket: bk.label };
    for (const k of b.series) row[k] = stats[i][k];
    return row;
  });
  const table = makeTable(`by_${b.groupBy}`, columns, rows, {
    title: `${defs.length === 1 ? defs[0].label : 'Sales'} by ${GROUP_LABEL[b.groupBy]}`,
    totals: 'auto',
  });
  return { charts: [chart], tables: [table] };
}

// =============================================================================================
// Breakdowns
// =============================================================================================

type Acc = {
  key: string; label: string; sub: string; qty: number; gross: number; discount: number; net: number; tax: number;
  orders: Set<string>; cancellations: number; voids: number; allOrders: number; cancelledOrders: number;
  priceSum: number; menuPrice: number | null; role: string; payments: number; amount: number;
};

function emptyAcc(key: string, label: string, sub = '', menuPrice: number | null = null, role = ''): Acc {
  return { key, label, sub, qty: 0, gross: 0, discount: 0, net: 0, tax: 0, orders: new Set(), cancellations: 0, voids: 0, allOrders: 0, cancelledOrders: 0, priceSum: 0, menuPrice, role, payments: 0, amount: 0 };
}

const METRIC_LABEL: Record<string, string> = {
  net: 'Net sales', qty: 'Qty sold', orders: 'Bills', allOrders: 'Orders', aov: 'Avg bill',
  discount: 'Discounts', cancellations: 'Cancellation value', voids: 'Voided value',
};

type BreakdownResult = {
  rows: Row[];
  columns: ColumnSpec[];
  metricKey: string;
  metricLabel: string;
  metricFormat: ValueFormat;
  chartType: 'hbar' | 'donut' | 'bar';
  categoryValues: string[];
  drill?: { reportId: string; param?: DrillParam };
  empty: string;
  notes: string[];
};

function buildBreakdown(ctx: ReportContext, dim: BreakdownDim, metricIn?: string): BreakdownResult {
  const { dataset } = ctx;
  const menuById = new Map(dataset.menu.map((m) => [m.id, m]));
  const paid = ctx.current.paid;
  const accMap = new Map<string, Acc>();
  const get = (key: string, label: string, sub = '', menuPrice: number | null = null, role = '') => {
    let a = accMap.get(key);
    if (!a) { a = emptyAcc(key, label, sub, menuPrice, role); accMap.set(key, a); }
    return a;
  };
  const lineOf = (it: DsItem) => (num(it.unit_price) + num(it.modifier_total)) * num(it.qty);
  const itemDims: BreakdownDim[] = ['item', 'category', 'station', 'menu_mix', 'item_price', 'item_pareto', 'item_discount_alloc'];
  const notes: string[] = [];

  if (itemDims.includes(dim)) {
    for (const f of paid) {
      for (const it of f.items) {
        const menu = it.menu_item_id ? menuById.get(it.menu_item_id) : undefined;
        const line = lineOf(it);
        const shareLine = f.gross > 0 ? line / f.gross : 0;
        const disc = round2(f.discount * shareLine);
        const tax = round2(f.tax * shareLine);
        let key = ''; let label = ''; let sub = ''; let menuPrice: number | null = null;
        if (dim === 'category') { key = menu?.category_id ?? 'none'; label = menu?.category ?? 'Uncategorised'; }
        else if (dim === 'station') { key = it.station; label = it.station; }
        else { key = it.menu_item_id ?? `name:${it.name}`; label = it.name; sub = menu?.category ?? 'Uncategorised'; menuPrice = menu?.price ?? null; }
        const a = get(key, label, sub, menuPrice);
        a.qty += num(it.qty);
        a.gross += line;
        a.priceSum += line;
        a.discount += disc;
        a.tax += tax;
        a.orders.add(f.order.id);
      }
    }
  } else if (dim === 'order_type') {
    for (const f of paid) {
      const t = f.order.order_type;
      const a = get(t, ORDER_TYPE_LABEL[t] ?? t);
      a.orders.add(f.order.id); a.allOrders += 1; a.qty += f.itemQty;
      a.gross += f.gross; a.discount += f.discount; a.net += f.net; a.tax += f.tax;
    }
  } else if (dim === 'payment') {
    for (const f of paid) {
      for (const p of f.payments) {
        const a = get(p.method, PAYMENT_LABEL[p.method] ?? p.method);
        a.payments += 1; a.amount += num(p.amount); a.orders.add(f.order.id);
      }
    }
  } else if (dim === 'staff') {
    for (const f of ctx.current.all) {
      const a = get(f.staffId, f.staffName, dataset.staff[f.staffId]?.role ?? 'Staff');
      a.allOrders += 1;
      if (f.cancelled) { a.cancelledOrders += 1; a.cancellations += f.cancelledValue; }
      if (f.paid) {
        a.orders.add(f.order.id); a.qty += f.itemQty;
        a.gross += f.gross; a.discount += f.discount; a.net += f.net;
        a.voids += f.cancelledValue;
      }
    }
  } else if (dim === 'discount_type') {
    for (const f of paid) {
      if (f.discountAmount > 0 && f.order.discount_type !== 'none') {
        const label = f.order.discount_type === 'percent' ? 'Percent discount' : 'Flat discount';
        const a = get(f.order.discount_type, label);
        a.discount += f.discountAmount; a.gross += f.gross; a.orders.add(f.order.id);
      }
      if (f.loyaltyDiscount > 0) {
        const a = get('loyalty', 'Loyalty points');
        a.discount += f.loyaltyDiscount; a.gross += f.gross; a.orders.add(f.order.id);
      }
    }
  } else if (dim === 'tax_rate') {
    for (const f of paid) {
      for (const it of f.items) {
        const line = lineOf(it);
        const shareLine = f.gross > 0 ? line / f.gross : 0;
        const rate = num(it.tax_rate);
        const a = get(String(rate), `${rate}%`);
        a.qty += num(it.qty); a.gross += line; a.discount += round2(f.discount * shareLine); a.tax += round2(f.tax * shareLine);
        a.orders.add(f.order.id);
      }
    }
  } else if (dim === 'modifier') {
    for (const f of paid) {
      for (const it of f.items) {
        for (const m of it.modifiers) {
          if (!m?.name) continue;
          const a = get(m.name, m.name);
          a.qty += num(it.qty); a.amount += round2(num(m.price) * num(it.qty)); a.orders.add(f.order.id);
        }
      }
    }
  } else if (dim === 'cancelled_item') {
    for (const f of ctx.current.all) {
      for (const it of f.cancelledItems) {
        const key = it.menu_item_id ?? `name:${it.name}`;
        const a = get(key, it.name);
        a.qty += num(it.qty); a.cancellations += lineOf(it); a.orders.add(f.order.id);
      }
    }
  } else if (dim === 'order_status') {
    for (const f of ctx.current.all) {
      const a = get(f.order.status, ORDER_STATUS_LABEL[f.order.status] ?? f.order.status);
      a.allOrders += 1;
      a.amount += f.cancelled ? f.cancelledValue : f.total;
      if (f.paid) { a.orders.add(f.order.id); a.net += f.net; }
    }
  } else if (dim === 'customer') {
    for (const f of paid) {
      if (!f.customerKey) continue;
      const a = get(f.customerKey, f.customerName ?? 'Customer');
      a.orders.add(f.order.id); a.net += f.net; a.qty += f.itemQty;
    }
  }

  // ---- shape rows & columns per dimension
  const base = [...accMap.values()];
  let rows: Row[] = [];
  let columns: ColumnSpec[] = [];
  let metricKey = 'net';
  let metricLabel = METRIC_LABEL[metricIn ?? 'net'] ?? 'Net sales';
  let metricFormat: ValueFormat = 'currency';
  let donutFriendly = false;
  let drill: BreakdownResult['drill'];
  let defaultSortDir: 'asc' | 'desc' = 'desc';

  const pct = (part: number, total: number) => (total > 0 ? round2((part / total) * 100) : 0);

  if (dim === 'item' || dim === 'category' || dim === 'station') {
    const totalNet = base.reduce((s, a) => s + (a.gross - a.discount), 0);
    const mapped = base.map((a) => ({
      key: a.key, label: a.label, sub: a.sub, qty: a.qty, gross: round2(a.gross), discount: round2(a.discount),
      net: round2(a.gross - a.discount), tax: round2(a.tax), orders: a.orders.size, share: pct(a.gross - a.discount, totalNet),
    }));
    if (dim === 'item') {
      columns = [
        { key: 'label', label: 'Menu item', strong: true }, { key: 'sub', label: 'Category', optional: true, hideOnMobile: true },
        { key: 'qty', label: 'Qty', format: 'number', align: 'right' }, { key: 'gross', label: 'Gross', format: 'currency', align: 'right' },
        { key: 'discount', label: 'Discounts', format: 'currency', align: 'right', optional: true },
        { key: 'net', label: 'Net sales', format: 'currency', align: 'right' }, { key: 'orders', label: 'Bills', format: 'number', align: 'right', optional: true },
        { key: 'share', label: 'Share', format: 'percent', align: 'right' },
      ];
      drill = { reportId: 'item-wise-sales', param: 'item' };
      metricKey = metricIn === 'qty' ? 'qty' : metricIn === 'orders' ? 'orders' : 'net';
    } else if (dim === 'category') {
      columns = [
        { key: 'label', label: 'Category', strong: true }, { key: 'qty', label: 'Qty', format: 'number', align: 'right' },
        { key: 'gross', label: 'Gross', format: 'currency', align: 'right', optional: true }, { key: 'discount', label: 'Discounts', format: 'currency', align: 'right', optional: true },
        { key: 'net', label: 'Net sales', format: 'currency', align: 'right' }, { key: 'orders', label: 'Bills', format: 'number', align: 'right', optional: true },
        { key: 'share', label: 'Share', format: 'percent', align: 'right' },
      ];
      drill = { reportId: 'item-wise-sales', param: 'category' };
      metricKey = 'net';
      donutFriendly = true;
    } else {
      columns = [
        { key: 'label', label: 'Kitchen station', strong: true }, { key: 'qty', label: 'Qty', format: 'number', align: 'right' },
        { key: 'gross', label: 'Gross', format: 'currency', align: 'right' }, { key: 'net', label: 'Net sales', format: 'currency', align: 'right' },
        { key: 'orders', label: 'Bills', format: 'number', align: 'right' }, { key: 'share', label: 'Share', format: 'percent', align: 'right' },
      ];
      drill = { reportId: 'station-wise-sales', param: 'station' };
      metricKey = metricIn === 'orders' ? 'orders' : metricIn === 'qty' ? 'qty' : 'net';
    }
    rows = mapped;
    donutFriendly = dim === 'category';
  } else if (dim === 'menu_mix') {
    const totalQty = base.reduce((s, a) => s + a.qty, 0);
    const totalNet = base.reduce((s, a) => s + (a.gross - a.discount), 0);
    const avgQty = base.length ? totalQty / base.length : 0;
    const avgNet = base.length ? totalNet / base.length : 0;
    rows = base.map((a) => {
      const net = round2(a.gross - a.discount);
      const menuClass = a.qty >= avgQty ? (net >= avgNet ? 'Star' : 'Plough-horse') : (net >= avgNet ? 'Puzzle' : 'Dog');
      return { key: a.key, label: a.label, sub: a.sub, qty: a.qty, qtyShare: pct(a.qty, totalQty), net, share: pct(net, totalNet), menuClass };
    });
    columns = [
      { key: 'label', label: 'Menu item', strong: true }, { key: 'sub', label: 'Category', optional: true, hideOnMobile: true },
      { key: 'qty', label: 'Qty', format: 'number', align: 'right' }, { key: 'qtyShare', label: 'Qty share', format: 'percent', align: 'right' },
      { key: 'net', label: 'Net sales', format: 'currency', align: 'right' }, { key: 'share', label: 'Revenue share', format: 'percent', align: 'right' },
      { key: 'menuClass', label: 'Class' },
    ];
    metricKey = 'qty'; metricLabel = 'Qty sold'; metricFormat = 'number';
    drill = { reportId: 'item-wise-sales', param: 'item' };
    notes.push('Menu engineering classes: Star = above average in popularity and revenue; Puzzle = popular enough but low revenue; Plough-horse = popular but low revenue per item; Dog = below average in both.');
  } else if (dim === 'item_price') {
    rows = base.map((a) => {
      const avgPrice = a.qty > 0 ? round2(a.gross / a.qty) : 0;
      return { key: a.key, label: a.label, sub: a.sub, qty: a.qty, revenue: round2(a.gross), avgPrice, menuPrice: a.menuPrice ?? 0, priceDiff: round2(avgPrice - (a.menuPrice ?? 0)) };
    });
    columns = [
      { key: 'label', label: 'Menu item', strong: true }, { key: 'sub', label: 'Category', optional: true, hideOnMobile: true },
      { key: 'qty', label: 'Qty', format: 'number', align: 'right' }, { key: 'revenue', label: 'Revenue', format: 'currency', align: 'right' },
      { key: 'avgPrice', label: 'Avg billed price', format: 'currency', align: 'right' }, { key: 'menuPrice', label: 'Menu price', format: 'currency', align: 'right' },
      { key: 'priceDiff', label: 'Difference', format: 'currency', align: 'right' },
    ];
    metricKey = 'qty'; metricLabel = 'Qty sold'; metricFormat = 'number';
    drill = { reportId: 'item-wise-sales', param: 'item' };
  } else if (dim === 'item_pareto') {
    const sorted = base.map((a) => ({ key: a.key, label: a.label, net: round2(a.gross - a.discount) })).sort((a, b2) => b2.net - a.net);
    const total = sorted.reduce((s, r) => s + r.net, 0);
    let running = 0;
    rows = sorted.map((r) => {
      const share = pct(r.net, total);
      running += share;
      return { ...r, share, cumulative: round2(Math.min(100, running)) };
    });
    columns = [
      { key: 'label', label: 'Menu item', strong: true }, { key: 'net', label: 'Net sales', format: 'currency', align: 'right' },
      { key: 'share', label: 'Share', format: 'percent', align: 'right' }, { key: 'cumulative', label: 'Cumulative share', format: 'percent', align: 'right' },
    ];
    metricKey = 'net';
    drill = { reportId: 'item-wise-sales', param: 'item' };
  } else if (dim === 'item_discount_alloc') {
    rows = base.map((a) => {
      const gross = round2(a.gross);
      const discount = round2(a.discount);
      return { key: a.key, label: a.label, qty: a.qty, gross, discount, discountRate: gross > 0 ? round2((discount / gross) * 100) : 0, net: round2(gross - discount), orders: a.orders.size };
    });
    columns = [
      { key: 'label', label: 'Menu item', strong: true }, { key: 'qty', label: 'Qty', format: 'number', align: 'right' },
      { key: 'gross', label: 'Gross', format: 'currency', align: 'right' }, { key: 'discount', label: 'Allocated discount', format: 'currency', align: 'right' },
      { key: 'discountRate', label: 'Discount %', format: 'percent', align: 'right' }, { key: 'net', label: 'Net sales', format: 'currency', align: 'right' },
    ];
    metricKey = 'discount'; metricLabel = 'Discounts'; metricFormat = 'currency';
    drill = { reportId: 'item-wise-sales', param: 'item' };
  } else if (dim === 'order_type') {
    rows = base.map((a) => {
      const count = a.orders.size;
      return { key: a.key, label: a.label, orders: count, allOrders: a.allOrders, gross: round2(a.gross), discount: round2(a.discount), net: round2(a.net), tax: round2(a.tax), aov: count > 0 ? round2(a.net / count) : 0, items: a.qty };
    });
    columns = [
      { key: 'label', label: 'Order type', strong: true }, { key: 'orders', label: 'Bills', format: 'number', align: 'right' },
      { key: 'gross', label: 'Gross', format: 'currency', align: 'right', optional: true }, { key: 'discount', label: 'Discounts', format: 'currency', align: 'right', optional: true },
      { key: 'net', label: 'Net sales', format: 'currency', align: 'right' }, { key: 'tax', label: 'Tax', format: 'currency', align: 'right', optional: true },
      { key: 'aov', label: 'Avg bill', format: 'currency', align: 'right' }, { key: 'items', label: 'Items', format: 'number', align: 'right', optional: true },
    ];
    metricKey = metricIn === 'discount' ? 'discount' : metricIn === 'orders' ? 'orders' : 'net';
    drill = { reportId: 'complete-order-register', param: 'orderType' };
    donutFriendly = true;
  } else if (dim === 'payment') {
    const total = base.reduce((s, a) => s + a.amount, 0);
    rows = base.map((a) => ({ key: a.key, label: a.label, payments: a.payments, orders: a.orders.size, collected: round2(a.amount), share: pct(a.amount, total) }));
    columns = [
      { key: 'label', label: 'Payment method', strong: true }, { key: 'payments', label: 'Payments', format: 'number', align: 'right' },
      { key: 'orders', label: 'Bills', format: 'number', align: 'right' }, { key: 'collected', label: 'Collected', format: 'currency', align: 'right' },
      { key: 'share', label: 'Share', format: 'percent', align: 'right' },
    ];
    metricKey = 'collected'; metricLabel = 'Collected'; metricFormat = 'currency';
    drill = { reportId: 'payment-transaction-register', param: 'payment' };
    donutFriendly = true;
  } else if (dim === 'staff') {
    rows = base.map((a) => {
      const count = a.orders.size;
      return {
        key: a.key, label: a.label, sub: a.role, orders: count, allOrders: a.allOrders, gross: round2(a.gross), discount: round2(a.discount),
        net: round2(a.net), aov: count > 0 ? round2(a.net / count) : 0, cancelledOrders: a.cancelledOrders,
        cancellations: round2(a.cancellations), voids: round2(a.voids),
      };
    });
    columns = [
      { key: 'label', label: 'Staff login', strong: true }, { key: 'sub', label: 'Role', optional: true, hideOnMobile: true },
      { key: 'orders', label: 'Bills settled', format: 'number', align: 'right' }, { key: 'allOrders', label: 'Orders raised', format: 'number', align: 'right', optional: true },
      { key: 'gross', label: 'Gross', format: 'currency', align: 'right', optional: true }, { key: 'discount', label: 'Discounts', format: 'currency', align: 'right', optional: true },
      { key: 'net', label: 'Net sales', format: 'currency', align: 'right' }, { key: 'aov', label: 'Avg bill', format: 'currency', align: 'right', optional: true },
      { key: 'cancelledOrders', label: 'Cancelled orders', format: 'number', align: 'right', optional: true },
      { key: 'cancellations', label: 'Cancellation value', format: 'currency', align: 'right', optional: true },
      { key: 'voids', label: 'Voided value', format: 'currency', align: 'right', optional: true },
    ];
    const map: Record<string, string> = { net: 'net', qty: 'net', orders: 'orders', allOrders: 'allOrders', aov: 'aov', discount: 'discount', cancellations: 'cancellations', voids: 'voids' };
    metricKey = map[metricIn ?? 'net'] ?? 'net';
    metricLabel = METRIC_LABEL[metricIn ?? 'net'] ?? 'Net sales';
    metricFormat = ['orders', 'allOrders'].includes(metricKey) ? 'number' : 'currency';
    drill = { reportId: 'complete-order-register', param: 'staff' };
  } else if (dim === 'discount_type') {
    const total = base.reduce((s, a) => s + a.discount, 0);
    rows = base.map((a) => {
      const gross = round2(a.gross);
      const discount = round2(a.discount);
      return { key: a.key, label: a.label, orders: a.orders.size, discount, share: pct(discount, total), discountRate: gross > 0 ? round2((discount / gross) * 100) : 0 };
    });
    columns = [
      { key: 'label', label: 'Discount type', strong: true }, { key: 'orders', label: 'Bills', format: 'number', align: 'right' },
      { key: 'discount', label: 'Discount', format: 'currency', align: 'right' }, { key: 'share', label: 'Share of discounts', format: 'percent', align: 'right' },
      { key: 'discountRate', label: 'Rate on gross', format: 'percent', align: 'right' },
    ];
    metricKey = 'discount'; metricLabel = 'Discounts'; metricFormat = 'currency';
    donutFriendly = true;
  } else if (dim === 'tax_rate') {
    rows = base.map((a) => {
      const gross = round2(a.gross);
      const discount = round2(a.discount);
      return { key: a.key, label: a.label, qty: a.qty, taxable: round2(gross - discount), tax: round2(a.tax), gross };
    });
    columns = [
      { key: 'label', label: 'Tax rate', strong: true }, { key: 'qty', label: 'Qty', format: 'number', align: 'right' },
      { key: 'taxable', label: 'Taxable value', format: 'currency', align: 'right' }, { key: 'tax', label: 'Tax', format: 'currency', align: 'right' },
      { key: 'gross', label: 'Gross', format: 'currency', align: 'right' },
    ];
    metricKey = 'taxable'; metricLabel = 'Taxable value'; metricFormat = 'currency';
  } else if (dim === 'modifier') {
    rows = base.map((a) => ({ key: a.key, label: a.label, qty: a.qty, orders: a.orders.size, revenue: round2(a.amount) }));
    columns = [
      { key: 'label', label: 'Modifier / add-on', strong: true }, { key: 'qty', label: 'Qty', format: 'number', align: 'right' },
      { key: 'orders', label: 'Bills', format: 'number', align: 'right', optional: true }, { key: 'revenue', label: 'Revenue', format: 'currency', align: 'right' },
    ];
    metricKey = metricIn === 'net' ? 'revenue' : 'qty';
    metricLabel = metricIn === 'net' ? 'Revenue' : 'Qty chosen';
    metricFormat = metricIn === 'net' ? 'currency' : 'number';
  } else if (dim === 'cancelled_item') {
    rows = base.map((a) => ({ key: a.key, label: a.label, qty: a.qty, value: round2(a.cancellations), orders: a.orders.size }));
    columns = [
      { key: 'label', label: 'Menu item', strong: true }, { key: 'qty', label: 'Qty cancelled', format: 'number', align: 'right' },
      { key: 'value', label: 'Value lost', format: 'currency', align: 'right' }, { key: 'orders', label: 'Orders affected', format: 'number', align: 'right' },
    ];
    metricKey = metricIn === 'qty' ? 'qty' : 'value';
    metricLabel = metricIn === 'qty' ? 'Qty cancelled' : 'Value lost';
    metricFormat = metricIn === 'qty' ? 'number' : 'currency';
  } else if (dim === 'order_status') {
    rows = base.map((a) => ({ key: a.key, label: a.label, orders: a.allOrders, value: round2(a.amount) }));
    columns = [
      { key: 'label', label: 'Order status', strong: true }, { key: 'orders', label: 'Orders', format: 'number', align: 'right' },
      { key: 'value', label: 'Value', format: 'currency', align: 'right' },
    ];
    metricKey = metricIn === 'net' ? 'value' : 'orders';
    metricLabel = metricIn === 'net' ? 'Value' : 'Orders';
    metricFormat = metricIn === 'net' ? 'currency' : 'number';
    drill = { reportId: 'complete-order-register', param: 'orderStatus' };
  } else if (dim === 'customer') {
    rows = base.map((a) => {
      const count = a.orders.size;
      return { key: a.key, label: a.label, orders: count, net: round2(a.net), aov: count > 0 ? round2(a.net / count) : 0 };
    });
    columns = [
      { key: 'label', label: 'Customer', strong: true }, { key: 'orders', label: 'Bills', format: 'number', align: 'right' },
      { key: 'net', label: 'Net sales', format: 'currency', align: 'right' }, { key: 'aov', label: 'Avg bill', format: 'currency', align: 'right' },
    ];
    metricKey = 'net';
  }

  return { rows, columns, metricKey, metricLabel, metricFormat, chartType: 'hbar', categoryValues: rows.map((r) => String(r.key ?? r.label)), drill, empty: 'No matching data in this period.', notes };
}

function breakdownBuilder(ctx: ReportContext, b: BreakdownB): BuilderOutput {
  const res = buildBreakdown(ctx, b.dim, b.metric);
  const dir = b.sort ?? 'desc';
  const sorted = [...res.rows].sort((x, y) => {
    const a = num(x[res.metricKey]); const c = num(y[res.metricKey]);
    return dir === 'asc' ? a - c : c - a;
  });
  const chartType = b.chart === 'donut' && res.rows.length > 8 ? 'donut' : b.chart;
  const limit = b.top ?? (chartType === 'donut' ? 7 : 12);
  const top = sorted.slice(0, limit);
  const items = top.map((r) => ({ label: String(r.label), value: Math.max(0, num(r[res.metricKey])), raw: String(r.key ?? r.label) }));

  const baseValues = items.map((i) => i.value);
  const baseSum = baseValues.reduce((s, v) => s + v, 0);
  const chartValues = items.map((i) => round2(i.value));
  const chart = {
    key: `breakdown_${b.dim}`,
    type: chartType,
    title: `${res.metricLabel} by ${DIMENSION_LABEL[b.dim].toLowerCase()}`,
    format: res.metricFormat,
    categories: items.map((i) => i.label),
    categoryValues: items.map((i) => i.raw),
    series: [{ name: res.metricLabel, values: chartValues, color: (chartType === 'donut' ? 'violet' : 'violet') as ColorKey }],
    drill: res.drill,
    empty: res.empty,
  } as ChartSpec;
  void baseSum;

  const table = makeTable(
    `breakdown_${b.dim}`,
    res.columns,
    sorted,
    {
      title: `${res.metricLabel} by ${DIMENSION_LABEL[b.dim].toLowerCase()}`,
      totals: 'auto',
      defaultSort: { key: res.metricKey, dir },
    },
  );
  return { charts: [chart], tables: [table], notes: res.notes };
}

// =============================================================================================
// Period comparison
// =============================================================================================

function compareBuilder(ctx: ReportContext, b: CompareB): BuilderOutput {
  const meta = SERIES_META[b.metric];
  const curDates = enumerateDates(ctx.from, ctx.to);
  const curMap = new Map<string, number>();
  for (const f of ctx.current.paid) {
    if (!f.businessDate) continue;
    const v = b.metric === 'net' ? f.net : b.metric === 'orders' ? 1 : b.metric === 'gross' ? f.gross : b.metric === 'collected' ? f.collected : f.net;
    curMap.set(f.businessDate, round2((curMap.get(f.businessDate) ?? 0) + v));
  }
  const prevDates = ctx.previous && ctx.previousFrom && ctx.previousTo ? enumerateDates(ctx.previousFrom, ctx.previousTo) : [];
  const prevMap = new Map<string, number>();
  if (ctx.previous) {
    for (const f of ctx.previous.paid) {
      if (!f.businessDate) continue;
      const v = b.metric === 'net' ? f.net : b.metric === 'orders' ? 1 : b.metric === 'gross' ? f.gross : b.metric === 'collected' ? f.collected : f.net;
      prevMap.set(f.businessDate, round2((prevMap.get(f.businessDate) ?? 0) + v));
    }
  }
  const curVals = curDates.map((d) => curMap.get(d) ?? 0);
  const prevVals = curDates.map((_, i) => (prevDates[i] ? prevMap.get(prevDates[i]) ?? 0 : 0));
  const rows: Row[] = curDates.map((d, i) => {
    const cur = curVals[i];
    const prev = prevVals[i];
    return {
      date: shortDate(d),
      previousDate: prevDates[i] ? shortDate(prevDates[i]) : '',
      current: cur,
      previous: prev,
      change: round2(cur - prev),
      changePct: prev !== 0 ? round2(changePct(cur, prev) ?? 0) : null,
    };
  });
  const chart: ChartSpec = {
    key: 'compare',
    type: 'line',
    title: `${meta.label}: this period vs previous period`,
    subtitle: ctx.previous ? `${formatRangeLabel(ctx.from, ctx.to)} against ${formatRangeLabel(ctx.previousFrom ?? '', ctx.previousTo ?? '')}` : undefined,
    format: meta.format,
    categories: curDates.map(shortDate),
    series: [
      { name: 'This period', values: curVals, color: 'violet' },
      { name: 'Previous period', values: prevVals, color: 'slate' },
    ],
    empty: 'No matching sales in either period.',
  };
  const table = makeTable('compare', [
    { key: 'date', label: 'Date', strong: true },
    { key: 'previousDate', label: 'Compared with', optional: true, hideOnMobile: true },
    { key: 'current', label: 'This period', format: meta.format, align: 'right' },
    { key: 'previous', label: 'Previous period', format: meta.format, align: 'right' },
    { key: 'change', label: 'Change', format: meta.format, align: 'right' },
    { key: 'changePct', label: 'Change %', format: 'percent', align: 'right' },
  ], rows, {
    title: `${meta.label} by day`,
    totals: { current: round2(curVals.reduce((s, v) => s + v, 0)), previous: round2(prevVals.reduce((s, v) => s + v, 0)), change: round2(curVals.reduce((s, v) => s + v, 0) - prevVals.reduce((s, v) => s + v, 0)) },
  });
  return { charts: [chart], tables: [table] };
}

// =============================================================================================
// Matrices (item × hour / item × day)
// =============================================================================================

function matrixBuilder(ctx: ReportContext, b: MatrixB): BuilderOutput {
  const facts = ctx.current.paid;
  const topN = b.top ?? 10;
  const itemTotals = new Map<string, { label: string; key: string; qty: number }>();
  for (const f of facts) {
    for (const it of f.items) {
      const key = it.menu_item_id ?? `name:${it.name}`;
      const cur = itemTotals.get(key) ?? { label: it.name, key, qty: 0 };
      cur.qty += it.qty;
      itemTotals.set(key, cur);
    }
  }
  const items = [...itemTotals.values()].sort((a, c) => c.qty - a.qty).slice(0, topN);
  const colKeys: string[] = [];
  const colLabels: string[] = [];
  if (b.dim === 'hour') {
    for (let h = 0; h < 24; h += 1) { colKeys.push(String(h)); colLabels.push(`${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'a' : 'p'}`); }
  } else {
    for (const d of enumerateDates(ctx.from, ctx.to)) { colKeys.push(d); colLabels.push(shortDate(d)); }
  }
  const colIndex = new Map(colKeys.map((k, i) => [k, i]));
  const itemIndex = new Map(items.map((it, i) => [it.key, i]));
  const values: number[][] = items.map(() => new Array(colKeys.length).fill(0));
  for (const f of facts) {
    for (const it of f.items) {
      const key = it.menu_item_id ?? `name:${it.name}`;
      const r = itemIndex.get(key);
      if (r === undefined) continue;
      const c = b.dim === 'hour' ? colIndex.get(String(f.hour)) : f.businessDate ? colIndex.get(f.businessDate) : undefined;
      if (c === undefined) continue;
      values[r][c] = round2(values[r][c] + it.qty);
    }
  }
  const chart: ChartSpec = {
    key: `matrix_${b.dim}`,
    type: 'heatmap',
    title: b.dim === 'hour' ? 'Top items by hour of day' : 'Top items by business day',
    subtitle: b.dim === 'hour' ? 'Quantity sold per item in each hour (local time)' : 'Quantity sold per item on each day',
    format: 'number',
    categories: items.map((i) => i.label),
    series: [],
    heat: { rows: items.map((i) => i.label), cols: colLabels, values, rowValues: items.map((i) => i.key), colValues: colKeys },
    drill: { reportId: 'item-wise-sales', param: 'item', second: b.dim === 'hour' ? 'hour' : 'date' },
    empty: 'No matching sales in this period.',
  };
  const rows: Row[] = items.map((it, i) => {
    const total = values[i].reduce((s, v) => s + v, 0);
    const peakIdx = values[i].reduce((best, v, idx) => (v > values[i][best] ? idx : best), 0);
    const peak = b.dim === 'hour' ? hourLabel(Number(colKeys[peakIdx] ?? 0)) : colLabels[peakIdx] ?? '-';
    return { label: it.label, qty: total, peak, key: it.key };
  });
  const table = makeTable(`matrix_${b.dim}`, [
    { key: 'label', label: 'Menu item', strong: true },
    { key: 'qty', label: 'Qty sold', format: 'number', align: 'right' },
    { key: 'peak', label: b.dim === 'hour' ? 'Peak hour' : 'Busiest day' },
  ], rows, { title: 'Items shown in the heatmap', totals: { qty: round2(rows.reduce((s, r) => s + num(r.qty), 0)) }, defaultSort: { key: 'qty', dir: 'desc' } });
  return { charts: [chart], tables: [table] };
}

function transpose(m: number[][]): number[][] {
  if (!m.length) return [];
  const rows = m.length;
  const cols = m[0].length;
  const out: number[][] = [];
  for (let c = 0; c < cols; c += 1) {
    const line: number[] = [];
    for (let r = 0; r < rows; r += 1) line.push(m[r][c]);
    out.push(line);
  }
  return out;
}
void transpose;

// =============================================================================================
// AOV & Gross vs Net
// =============================================================================================

function aovBuilder(ctx: ReportContext): BuilderOutput {
  const dates = enumerateDates(ctx.from, ctx.to);
  const idx = new Map(dates.map((d, i) => [d, i]));
  const net = new Array(dates.length).fill(0);
  const orders = new Array(dates.length).fill(0);
  for (const f of ctx.current.paid) {
    if (!f.businessDate) continue;
    const i = idx.get(f.businessDate);
    if (i === undefined) continue;
    net[i] += f.net;
    orders[i] += 1;
  }
  const aov = net.map((v, i) => (orders[i] > 0 ? round2(v / orders[i]) : 0));
  const byType = new Map<string, { orders: number; net: number; qty: number }>();
  for (const f of ctx.current.paid) {
    const cur = byType.get(f.order.order_type) ?? { orders: 0, net: 0, qty: 0 };
    cur.orders += 1; cur.net += f.net; cur.qty += f.itemQty;
    byType.set(f.order.order_type, cur);
  }
  const typeRows: Row[] = [...byType.entries()].map(([t, v]) => ({ key: t, label: ORDER_TYPE_LABEL[t] ?? t, orders: v.orders, net: round2(v.net), aov: v.orders > 0 ? round2(v.net / v.orders) : 0, items: v.qty })).sort((a, c) => num(c.net) - num(a.net));
  const dayRows: Row[] = dates.map((d, i) => ({ date: shortDate(d), orders: orders[i], net: round2(net[i]), aov: aov[i] }));
  const charts: ChartSpec[] = [
    {
      key: 'aov_trend', type: 'line', title: 'Average order value by day', format: 'currency',
      categories: dates.map(shortDate), categoryValues: dates,
      series: [{ name: 'Avg order value', values: aov, color: 'violet' }],
      drill: { reportId: 'complete-order-register', param: 'date' },
      empty: 'No settled bills in this period.',
    },
    {
      key: 'aov_type', type: 'hbar', title: 'Average order value by order type', format: 'currency',
      categories: typeRows.map((r) => String(r.label)), categoryValues: typeRows.map((r) => String(r.key)),
      series: [{ name: 'Avg order value', values: typeRows.map((r) => num(r.aov)), color: 'violet' }],
      empty: 'No settled bills in this period.',
    },
  ];
  const tables: TableSpec[] = [
    makeTable('aov_by_day', [
      { key: 'date', label: 'Date', strong: true }, { key: 'orders', label: 'Bills', format: 'number', align: 'right' },
      { key: 'net', label: 'Net sales', format: 'currency', align: 'right' }, { key: 'aov', label: 'Avg order value', format: 'currency', align: 'right' },
    ], dayRows, { title: 'Average order value by day', totals: { orders: round2(orders.reduce((s, v) => s + v, 0)), net: round2(net.reduce((s, v) => s + v, 0)) } }),
    makeTable('aov_by_type', [
      { key: 'label', label: 'Order type', strong: true }, { key: 'orders', label: 'Bills', format: 'number', align: 'right' },
      { key: 'items', label: 'Items', format: 'number', align: 'right', optional: true },
      { key: 'net', label: 'Net sales', format: 'currency', align: 'right' }, { key: 'aov', label: 'Avg order value', format: 'currency', align: 'right' },
    ], typeRows, { title: 'Average order value by order type', totals: { orders: round2(typeRows.reduce((s, r) => s + num(r.orders), 0)), net: round2(typeRows.reduce((s, r) => s + num(r.net), 0)) } }),
  ];
  return { charts, tables };
}

function grossVsNetBuilder(ctx: ReportContext): BuilderOutput {
  const dates = enumerateDates(ctx.from, ctx.to);
  const idx = new Map(dates.map((d, i) => [d, i]));
  const gross = new Array(dates.length).fill(0);
  const discount = new Array(dates.length).fill(0);
  const tax = new Array(dates.length).fill(0);
  const total = new Array(dates.length).fill(0);
  const orders = new Array(dates.length).fill(0);
  for (const f of ctx.current.paid) {
    if (!f.businessDate) continue;
    const i = idx.get(f.businessDate);
    if (i === undefined) continue;
    gross[i] = round2(gross[i] + f.gross);
    discount[i] = round2(discount[i] + f.discount);
    tax[i] = round2(tax[i] + f.tax);
    total[i] = round2(total[i] + f.total);
    orders[i] += 1;
  }
  const net = gross.map((v, i) => round2(v - discount[i]));
  const chart: ChartSpec = {
    key: 'gross_net', type: 'line', title: 'Gross sales, discounts and net sales', format: 'currency',
    categories: dates.map(shortDate), categoryValues: dates,
    series: [
      { name: 'Gross sales', values: gross, color: 'sky' },
      { name: 'Net sales', values: net, color: 'violet' },
      { name: 'Discounts', values: discount, color: 'amber' },
    ],
    drill: { reportId: 'complete-order-register', param: 'date' },
    empty: 'No settled bills in this period.',
  };
  const rows: Row[] = dates.map((d, i) => ({
    date: shortDate(d), orders: orders[i], gross: gross[i], discount: discount[i], net: net[i], tax: tax[i], total: total[i],
    discountRate: gross[i] > 0 ? round2((discount[i] / gross[i]) * 100) : 0,
  }));
  const table = makeTable('gross_net_table', [
    { key: 'date', label: 'Date', strong: true }, { key: 'orders', label: 'Bills', format: 'number', align: 'right' },
    { key: 'gross', label: 'Gross sales', format: 'currency', align: 'right' }, { key: 'discount', label: 'Discounts', format: 'currency', align: 'right' },
    { key: 'discountRate', label: 'Discount %', format: 'percent', align: 'right', optional: true },
    { key: 'net', label: 'Net sales', format: 'currency', align: 'right' }, { key: 'tax', label: 'Tax', format: 'currency', align: 'right', optional: true },
    { key: 'total', label: 'Bill total', format: 'currency', align: 'right' },
  ], rows, { title: 'Gross vs net sales by day', totals: 'auto' });
  return { charts: [chart], tables: [table] };
}

// =============================================================================================
// Orders
// =============================================================================================

function orderPaymentsText(f: Fact) {
  if (!f.order.payments.length) return '-';
  return f.order.payments.map((p) => `${PAYMENT_LABEL[p.method] ?? p.method} ${round2(p.amount)}`).join(' + ');
}

function ordersBuilder(ctx: ReportContext, b: OrdersB): BuilderOutput {
  const tz = ctx.tz;
  const $ = money(ctx);

  if (b.mode === 'type_performance') {
    return breakdownBuilder(ctx, { kind: 'breakdown', dim: 'order_type', chart: 'donut', metric: 'net' });
  }

  if (b.mode === 'register') {
    const facts = [...ctx.current.all].sort((a, c) => {
      const ka = a.order.paid_at ?? a.order.created_at;
      const kc = c.order.paid_at ?? c.order.created_at;
      return kc.localeCompare(ka);
    });
    const rows: Row[] = facts.map((f) => ({
      date: f.businessDate ?? '',
      time: fmtTime(f.order.paid_at ?? f.order.created_at, tz),
      invoice: f.order.invoice_no ?? '-',
      orderNo: `#${f.order.order_no}`,
      type: ORDER_TYPE_LABEL[f.order.order_type] ?? f.order.order_type,
      status: ORDER_STATUS_LABEL[f.order.status] ?? f.order.status,
      items: f.paid ? f.itemQty : f.cancelledQty,
      gross: f.gross,
      discount: f.discount,
      net: f.net,
      tax: f.tax,
      total: f.total,
      collected: f.collected,
      payment: orderPaymentsText(f),
      customer: f.customerName ?? '-',
      staff: f.staffName,
    }));
    const table = makeTable('orders', [
      { key: 'date', label: 'Date', strong: true }, { key: 'time', label: 'Time' }, { key: 'invoice', label: 'Invoice' },
      { key: 'orderNo', label: 'Order' }, { key: 'type', label: 'Type' }, { key: 'status', label: 'Status' },
      { key: 'items', label: 'Items', format: 'number', align: 'right' },
      { key: 'gross', label: 'Gross', format: 'currency', align: 'right', optional: true },
      { key: 'discount', label: 'Discounts', format: 'currency', align: 'right', optional: true },
      { key: 'net', label: 'Net sales', format: 'currency', align: 'right' }, { key: 'tax', label: 'Tax', format: 'currency', align: 'right', optional: true },
      { key: 'total', label: 'Bill total', format: 'currency', align: 'right' }, { key: 'collected', label: 'Collected', format: 'currency', align: 'right', optional: true },
      { key: 'payment', label: 'Payments', optional: true, hideOnMobile: true }, { key: 'customer', label: 'Customer', optional: true, hideOnMobile: true },
      { key: 'staff', label: 'Staff login' },
    ], rows, { title: 'Orders', totals: 'auto', searchPlaceholder: 'Search invoice, customer, status…' });
    const dayBranch = facts.filter((f) => f.paid).reduce((s, f) => s + f.total, 0);
    return { tables: [table], charts: [], notes: [`${facts.length} orders in the period; settled bill value ${$(dayBranch)}.`] };
  }

  if (b.mode === 'volume_trend') {
    const buckets = buildBuckets('day', ctx.current.all, ctx.from, ctx.to, tz, ctx.closeMinutes);
    const stats = buckets.map((bk) => statsOfFacts(bk.facts));
    const rows: Row[] = buckets.map((bk, i) => ({ date: bk.label, raw: bk.key, paid: stats[i].orders, cancelled: stats[i].cancelledOrders, total: stats[i].orders + stats[i].cancelledOrders }));
    const chart: ChartSpec = {
      key: 'orders_trend', type: 'bar', title: 'Orders per day', format: 'number',
      categories: buckets.map((bk) => bk.label), categoryValues: buckets.map((bk) => bk.key),
      series: [
        { name: 'Settled bills', values: stats.map((s) => s.orders), color: 'violet' },
        { name: 'Cancelled orders', values: stats.map((s) => s.cancelledOrders), color: 'rose' },
      ],
      drill: { reportId: 'complete-order-register', param: 'date' },
      empty: 'No orders in this period.',
    };
    const table = makeTable('orders_by_day', [
      { key: 'date', label: 'Date', strong: true }, { key: 'paid', label: 'Settled bills', format: 'number', align: 'right' },
      { key: 'cancelled', label: 'Cancelled', format: 'number', align: 'right' }, { key: 'total', label: 'Total orders', format: 'number', align: 'right' },
    ], rows, { title: 'Orders by day', totals: 'auto' });
    return { charts: [chart], tables: [table] };
  }

  if (b.mode === 'status_summary') {
    const paid = ctx.current.paid.length;
    const cancelled = ctx.current.cancelled.length;
    const open = ctx.current.open.length;
    const paidValue = ctx.current.paid.reduce((s, f) => s + f.total, 0);
    const cancelledValue = ctx.current.cancelled.reduce((s, f) => s + f.cancelledValue, 0);
    const openValue = ctx.current.open.reduce((s, f) => s + f.total, 0);
    const rows: Row[] = [
      { key: 'paid', label: 'Paid', orders: paid, value: round2(paidValue) },
      { key: 'open', label: 'Open', orders: open, value: round2(openValue) },
      { key: 'cancelled', label: 'Cancelled', orders: cancelled, value: round2(cancelledValue) },
    ];
    const chart: ChartSpec = {
      key: 'order_status', type: 'donut', title: 'Orders by status', format: 'number',
      categories: rows.map((r) => String(r.label)), categoryValues: rows.map((r) => String(r.key)),
      series: [{ name: 'Orders', values: rows.map((r) => num(r.orders)), color: 'violet' }],
      drill: { reportId: 'complete-order-register', param: 'orderStatus' },
      empty: 'No orders in this period.',
    };
    const table = makeTable('order_status', [
      { key: 'label', label: 'Status', strong: true }, { key: 'orders', label: 'Orders', format: 'number', align: 'right' },
      { key: 'value', label: 'Value', format: 'currency', align: 'right' },
    ], rows, { title: 'Orders by status', totals: 'auto' });
    return { charts: [chart], tables: [table], notes: ['Cancelled order value is the pre-discount value of its voided items; the order engine zeroes cancelled bills.'] };
  }

  if (b.mode === 'completion_time') {
    const dates = enumerateDates(ctx.from, ctx.to);
    const idx = new Map(dates.map((d, i) => [d, i]));
    const sum = new Array(dates.length).fill(0);
    const count = new Array(dates.length).fill(0);
    const max = new Array(dates.length).fill(0);
    for (const f of ctx.current.paid) {
      if (f.cycleMinutes === null || !f.businessDate) continue;
      const i = idx.get(f.businessDate);
      if (i === undefined) continue;
      sum[i] += f.cycleMinutes; count[i] += 1; max[i] = Math.max(max[i], f.cycleMinutes);
    }
    const avg = sum.map((s, i) => (count[i] > 0 ? round2(s / count[i]) : 0));
    const chart: ChartSpec = {
      key: 'cycle_trend', type: 'line', title: 'Average time from opening to payment', format: 'minutes',
      categories: dates.map(shortDate), categoryValues: dates,
      series: [
        { name: 'Average', values: avg, color: 'violet' },
        { name: 'Longest', values: max.map((v) => round2(v)), color: 'slate' },
      ],
      empty: 'No settled bills in this period.',
    };
    const rows: Row[] = dates.map((d, i) => ({ date: shortDate(d), bills: count[i], avg: avg[i], longest: round2(max[i]) }));
    const totalAvg = count.reduce((s, v) => s + v, 0) > 0 ? round2(sum.reduce((s, v) => s + v, 0) / count.reduce((s, v) => s + v, 0)) : 0;
    const table = makeTable('cycle_by_day', [
      { key: 'date', label: 'Date', strong: true }, { key: 'bills', label: 'Bills', format: 'number', align: 'right' },
      { key: 'avg', label: 'Avg minutes', format: 'minutes', align: 'right' }, { key: 'longest', label: 'Longest (min)', format: 'minutes', align: 'right' },
    ], rows, { title: 'Order completion time by day', totals: { bills: count.reduce((s, v) => s + v, 0), avg: totalAvg } });
    return { charts: [chart], tables: [table], notes: ['Completion time is paid_at − created_at for settled bills: it covers the whole visit from opening the order to taking payment, not only kitchen time.'] };
  }

  if (b.mode === 'delayed') {
    const delayed = ctx.current.paid.filter((f) => f.cycleMinutes !== null && f.cycleMinutes > DELAYED_ORDER_MINUTES).sort((a, c) => (c.cycleMinutes ?? 0) - (a.cycleMinutes ?? 0));
    const rows: Row[] = delayed.map((f) => ({
      invoice: f.order.invoice_no ?? '-', date: f.businessDate ?? '', time: fmtTime(f.order.paid_at ?? f.order.created_at, tz),
      type: ORDER_TYPE_LABEL[f.order.order_type] ?? f.order.order_type, items: f.itemQty, total: f.total,
      minutes: round2(f.cycleMinutes ?? 0), staff: f.staffName, opened: fmtTime(f.order.created_at, tz),
    }));
    const byDay = new Map<string, number>();
    for (const f of delayed) if (f.businessDate) byDay.set(f.businessDate, (byDay.get(f.businessDate) ?? 0) + 1);
    const days = [...byDay.entries()].sort((a, c) => a[0].localeCompare(c[0]));
    const chart: ChartSpec = {
      key: 'delayed_orders', type: 'bar', title: `Bills taking more than ${DELAYED_ORDER_MINUTES} minutes`, format: 'number',
      categories: days.map(([d]) => shortDate(d)), categoryValues: days.map(([d]) => d),
      series: [{ name: 'Delayed bills', values: days.map(([, v]) => v), color: 'rose' }],
      drill: { reportId: 'complete-order-register', param: 'date' },
      empty: `No settled bill took longer than ${DELAYED_ORDER_MINUTES} minutes in this period.`,
    };
    const table = makeTable('delayed_orders', [
      { key: 'invoice', label: 'Invoice', strong: true }, { key: 'date', label: 'Date' }, { key: 'opened', label: 'Opened' }, { key: 'time', label: 'Settled' },
      { key: 'type', label: 'Type' }, { key: 'items', label: 'Items', format: 'number', align: 'right' },
      { key: 'total', label: 'Bill total', format: 'currency', align: 'right' }, { key: 'minutes', label: 'Minutes', format: 'minutes', align: 'right' },
      { key: 'staff', label: 'Staff login' },
    ], rows, { title: 'Delayed bills', totals: { total: round2(delayed.reduce((s, f) => s + f.total, 0)) }, defaultSort: { key: 'minutes', dir: 'desc' } });
    return { charts: [chart], tables: [table], notes: [`"Delayed" means the bill took longer than ${DELAYED_ORDER_MINUTES} minutes from opening the order to collecting payment.`] };
  }

  if (b.mode === 'cancelled') {
    const cancelled = [...ctx.current.cancelled].sort((a, c) => (c.order.created_at ?? '').localeCompare(a.order.created_at ?? ''));
    const dates = enumerateDates(ctx.from, ctx.to);
    const idx = new Map(dates.map((d, i) => [d, i]));
    const values = new Array(dates.length).fill(0);
    const counts = new Array(dates.length).fill(0);
    for (const f of ctx.current.all) {
      if (!f.businessDate) continue;
      const i = idx.get(f.businessDate);
      if (i === undefined) continue;
      values[i] = round2(values[i] + f.cancelledValue);
      counts[i] += f.cancelled ? 1 : 0;
    }
    const chart: ChartSpec = {
      key: 'cancelled_trend', type: 'bar', title: 'Cancellation value by day', format: 'currency',
      categories: dates.map(shortDate), categoryValues: dates,
      series: [
        { name: 'Cancellation value', values: values, color: 'rose' },
        { name: 'Cancelled orders', values: counts.map((v) => v), color: 'slate' },
      ],
      drill: { reportId: 'complete-order-register', param: 'date' },
      empty: 'No cancellations in this period.',
    };
    // The mixed unit series above would mislead: keep the chart to value only.
    chart.series = [{ name: 'Cancellation value', values, color: 'rose' }];
    void counts;
    const rows: Row[] = cancelled.map((f) => ({
      date: f.businessDate ?? '', time: fmtTime(f.order.created_at, tz), orderNo: `#${f.order.order_no}`,
      type: ORDER_TYPE_LABEL[f.order.order_type] ?? f.order.order_type, items: f.cancelledItems.reduce((s, i) => s + i.qty, 0),
      value: f.cancelledValue, staff: f.staffName, itemList: f.cancelledItems.map((i) => `${i.name} ×${i.qty}`).join(', ') || '-',
    }));
    const table = makeTable('cancelled_orders', [
      { key: 'date', label: 'Date', strong: true }, { key: 'time', label: 'Time' }, { key: 'orderNo', label: 'Order' }, { key: 'type', label: 'Type' },
      { key: 'items', label: 'Items cancelled', format: 'number', align: 'right' }, { key: 'value', label: 'Value lost', format: 'currency', align: 'right' },
      { key: 'itemList', label: 'Items', optional: true, hideOnMobile: true }, { key: 'staff', label: 'Staff login' },
    ], rows, { title: 'Cancelled orders', totals: { items: cancelled.reduce((s, f) => s + f.cancelledItems.reduce((x, i) => x + i.qty, 0), 0), value: round2(cancelled.reduce((s, f) => s + f.cancelledValue, 0)) } });
    return { charts: [chart], tables: [table], notes: ['The order engine zeroes a cancelled bill, so the value lost is rebuilt from its cancelled item lines. Cancellations of single items on settled bills are included in the dashboard cancellation amount and in the Item Cancellation Report.'] };
  }

  if (b.mode === 'open') {
    const open = [...ctx.liveOpen].sort((a, c) => a.order.created_at.localeCompare(c.order.created_at));
    const rows: Row[] = open.map((f) => {
      const age = round2(Math.max(0, (ctx.nowMs - new Date(f.order.created_at).getTime()) / 60000));
      const statuses = new Map<string, number>();
      for (const it of f.items) statuses.set(it.status, (statuses.get(it.status) ?? 0) + 1);
      const statusText = ['new', 'preparing', 'ready', 'served'].filter((s) => statuses.get(s)).map((s) => `${statuses.get(s)} ${s}`).join(', ') || '-';
      return {
        orderNo: `#${f.order.order_no}`, opened: `${f.businessDate ?? ''} ${fmtTime(f.order.created_at, tz)}`, age,
        type: ORDER_TYPE_LABEL[f.order.order_type] ?? f.order.order_type, items: f.itemQty, value: f.total,
        kitchen: statusText, staff: f.staffName, customer: f.customerName ?? '-',
      };
    });
    const byType = new Map<string, number>();
    for (const f of open) byType.set(f.order.order_type, round2((byType.get(f.order.order_type) ?? 0) + f.total));
    const chart: ChartSpec = {
      key: 'open_value', type: 'donut', title: 'Open bill value by order type', format: 'currency',
      categories: [...byType.keys()].map((t) => ORDER_TYPE_LABEL[t] ?? t), categoryValues: [...byType.keys()],
      series: [{ name: 'Open value', values: [...byType.values()], color: 'amber' }],
      drill: { reportId: 'open-and-pending-orders', param: 'orderType' },
      empty: 'No open orders right now.',
    };
    const table = makeTable('open_orders', [
      { key: 'orderNo', label: 'Order', strong: true }, { key: 'opened', label: 'Opened' }, { key: 'age', label: 'Age (min)', format: 'minutes', align: 'right' },
      { key: 'type', label: 'Type' }, { key: 'items', label: 'Items', format: 'number', align: 'right' },
      { key: 'value', label: 'Bill value', format: 'currency', align: 'right' }, { key: 'kitchen', label: 'Kitchen status', optional: true, hideOnMobile: true },
      { key: 'customer', label: 'Customer', optional: true, hideOnMobile: true }, { key: 'staff', label: 'Staff login' },
    ], rows, { title: 'Open orders (live)', totals: { value: round2(open.reduce((s, f) => s + f.total, 0)) }, defaultSort: { key: 'age', dir: 'desc' } });
    return { charts: [chart], tables: [table], notes: ['Open orders are live: they are listed regardless of the selected dates. They are not counted in sales until payment is collected.'] };
  }

  if (b.mode === 'avg_items') {
    const dates = enumerateDates(ctx.from, ctx.to);
    const idx = new Map(dates.map((d, i) => [d, i]));
    const items = new Array(dates.length).fill(0);
    const orders = new Array(dates.length).fill(0);
    for (const f of ctx.current.paid) {
      if (!f.businessDate) continue;
      const i = idx.get(f.businessDate);
      if (i === undefined) continue;
      items[i] += f.itemQty; orders[i] += 1;
    }
    const avg = items.map((v, i) => (orders[i] > 0 ? round2(v / orders[i]) : 0));
    const byType = new Map<string, { orders: number; items: number }>();
    for (const f of ctx.current.paid) {
      const cur = byType.get(f.order.order_type) ?? { orders: 0, items: 0 };
      cur.orders += 1; cur.items += f.itemQty;
      byType.set(f.order.order_type, cur);
    }
    const typeRows: Row[] = [...byType.entries()].map(([t, v]) => ({ key: t, label: ORDER_TYPE_LABEL[t] ?? t, orders: v.orders, items: v.items, avg: v.orders > 0 ? round2(v.items / v.orders) : 0 }));
    const chart: ChartSpec = {
      key: 'avg_items', type: 'line', title: 'Average items per order by day', format: 'decimal',
      categories: dates.map(shortDate), categoryValues: dates,
      series: [{ name: 'Avg items per order', values: avg, color: 'violet' }],
      drill: { reportId: 'complete-order-register', param: 'date' },
      empty: 'No settled bills in this period.',
    };
    const tables: TableSpec[] = [
      makeTable('avg_items_day', [
        { key: 'date', label: 'Date', strong: true }, { key: 'orders', label: 'Bills', format: 'number', align: 'right' },
        { key: 'items', label: 'Items', format: 'number', align: 'right' }, { key: 'avg', label: 'Avg items', format: 'decimal', align: 'right' },
      ], dates.map((d, i) => ({ date: shortDate(d), orders: orders[i], items: items[i], avg: avg[i] })), { title: 'Items per order by day', totals: { orders: orders.reduce((s, v) => s + v, 0), items: items.reduce((s, v) => s + v, 0) } }),
      makeTable('avg_items_type', [
        { key: 'label', label: 'Order type', strong: true }, { key: 'orders', label: 'Bills', format: 'number', align: 'right' },
        { key: 'items', label: 'Items', format: 'number', align: 'right' }, { key: 'avg', label: 'Avg items', format: 'decimal', align: 'right' },
      ], typeRows, { title: 'Items per order by order type', totals: 'auto' }),
    ];
    return { charts: [chart], tables };
  }

  // repeat
  const cust = new Map<string, { name: string; orders: number; net: number; items: number; last: string }>();
  for (const f of ctx.current.paid) {
    if (!f.customerKey) continue;
    const cur = cust.get(f.customerKey) ?? { name: f.customerName ?? 'Customer', orders: 0, net: 0, items: 0, last: '' };
    cur.orders += 1; cur.net += f.net; cur.items += f.itemQty;
    const d = f.businessDate ?? '';
    if (d > cur.last) cur.last = d;
    cust.set(f.customerKey, cur);
  }
  const list = [...cust.values()].sort((a, c) => c.orders - a.orders || c.net - a.net);
  const buckets = [
    { label: 'One bill', count: list.filter((c) => c.orders === 1).length },
    { label: '2–3 bills', count: list.filter((c) => c.orders >= 2 && c.orders <= 3).length },
    { label: '4+ bills', count: list.filter((c) => c.orders >= 4).length },
  ];
  const repeatCustomers = list.filter((c) => c.orders >= 2).length;
  const repeatRate = list.length > 0 ? round2((repeatCustomers / list.length) * 100) : 0;
  const rows: Row[] = list.slice(0, 100).map((c) => ({ customer: c.name, bills: c.orders, net: round2(c.net), aov: round2(c.net / c.orders), items: c.items, last: shortDate(c.last) }));
  const charts: ChartSpec[] = [
    {
      key: 'repeat_buckets', type: 'donut', title: 'Identified customers by visit count', format: 'number',
      categories: buckets.map((bk) => bk.label), categoryValues: buckets.map((bk) => bk.label),
      series: [{ name: 'Customers', values: buckets.map((bk) => bk.count), color: 'violet' }],
      empty: 'No identified customers in this period.',
    },
    {
      key: 'repeat_top', type: 'hbar', title: 'Most frequent customers', format: 'number',
      categories: list.slice(0, 8).map((c) => c.name), categoryValues: list.slice(0, 8).map((c) => c.name),
      series: [{ name: 'Bills', values: list.slice(0, 8).map((c) => c.orders), color: 'violet' }],
      empty: 'No identified customers in this period.',
    },
  ];
  const table = makeTable('repeat_customers', [
    { key: 'customer', label: 'Customer', strong: true }, { key: 'bills', label: 'Bills', format: 'number', align: 'right' },
    { key: 'items', label: 'Items', format: 'number', align: 'right', optional: true },
    { key: 'net', label: 'Net sales', format: 'currency', align: 'right' }, { key: 'aov', label: 'Avg bill', format: 'currency', align: 'right' },
    { key: 'last', label: 'Last order' },
  ], rows, { title: 'Customers by visit frequency', totals: { bills: list.reduce((s, c) => s + c.orders, 0), net: round2(list.reduce((s, c) => s + c.net, 0)) }, defaultSort: { key: 'bills', dir: 'desc' } });
  const kpis: Kpi[] = [
    customKpi('repeat_rate', 'Repeat customer rate', 'percent', repeatRate, { help: 'Identified customers with 2 or more settled bills ÷ all identified customers in the period.', higherIsBetter: true, href: ctxKpiHref(ctx, 'repeat-order-frequency') }),
    customKpi('repeat_customers', 'Repeat customers', 'number', repeatCustomers, { help: 'Customers attached to 2 or more settled bills in the period.', higherIsBetter: true }),
    customKpi('identified_customers', 'Identified customers', 'number', list.length, { help: 'Customers linked to at least one settled bill in the period.' }),
    customKpi('identified_net', 'Spend by identified customers', 'currency', round2(list.reduce((s, c) => s + c.net, 0)), { help: 'Net sales from bills that carry a customer.' }),
  ];
  return {
    kpis, charts, tables: [table],
    notes: ['Repeat frequency only counts bills that carry a customer (customer_id or phone). Walk-in bills without a customer cannot be matched across visits.'],
  };
}

// =============================================================================================
// Payments
// =============================================================================================

function paymentsBuilder(ctx: ReportContext, b: PaymentsB): BuilderOutput {
  const tz = ctx.tz;
  const paid = ctx.current.paid;
  const dates = enumerateDates(ctx.from, ctx.to);
  const idx = new Map(dates.map((d, i) => [d, i]));
  const methods = ['cash', 'upi', 'card', 'other'];
  const methodColors: Record<string, ColorKey> = { cash: 'emerald', upi: 'violet', card: 'sky', other: 'slate' };

  const collectionsChart = (): ChartSpec => {
    const perMethod: Record<string, number[]> = { cash: [], upi: [], card: [], other: [] };
    for (const m of methods) perMethod[m] = new Array(dates.length).fill(0);
    for (const f of paid) {
      if (!f.businessDate) continue;
      const i = idx.get(f.businessDate);
      if (i === undefined) continue;
      for (const p of f.order.payments) {
        const key = methods.includes(p.method) ? p.method : 'other';
        perMethod[key][i] = round2(perMethod[key][i] + p.amount);
      }
    }
    const active = methods.filter((m) => perMethod[m].some((v) => v > 0));
    return {
      key: 'collections_by_method', type: 'stacked', title: 'Collections by payment method per day', format: 'currency',
      categories: dates.map(shortDate), categoryValues: dates,
      series: (active.length ? active : ['cash']).map((m) => ({ name: PAYMENT_LABEL[m] ?? m, values: perMethod[m], color: methodColors[m] })),
      empty: 'No collections in this period.',
    };
  };

  if (b.mode === 'method') {
    const res = buildBreakdown(ctx, 'payment', 'net');
    const sorted = [...res.rows].sort((a, c) => num(c.collected) - num(a.collected));
    const chart: ChartSpec = {
      key: 'payment_method', type: 'donut', title: 'Net collections by payment method', format: 'currency',
      categories: sorted.map((r) => String(r.label)), categoryValues: sorted.map((r) => String(r.key)),
      series: [{ name: 'Collected', values: sorted.map((r) => num(r.collected)), color: 'violet' }],
      drill: { reportId: 'payment-transaction-register', param: 'payment' },
      empty: 'No collections in this period.',
    };
    const table = makeTable('payment_method', res.columns, sorted, { title: 'Collections by payment method', totals: 'auto', defaultSort: { key: 'collected', dir: 'desc' } });
    return { charts: [chart, collectionsChart()], tables: [table] };
  }

  if (b.mode === 'register') {
    const rows: Row[] = [];
    for (const f of paid) {
      for (const p of f.order.payments) {
        rows.push({
          date: f.businessDate ?? '', time: fmtTime(p.created_at || f.order.paid_at, tz), invoice: f.order.invoice_no ?? '-',
          orderNo: `#${f.order.order_no}`, type: ORDER_TYPE_LABEL[f.order.order_type] ?? f.order.order_type,
          method: PAYMENT_LABEL[p.method] ?? p.method, amount: round2(p.amount), staff: f.staffName,
        });
      }
    }
    rows.sort((a, c) => String(c.date).localeCompare(String(a.date)) || String(c.time).localeCompare(String(a.time)));
    const table = makeTable('payment_register', [
      { key: 'date', label: 'Date', strong: true }, { key: 'time', label: 'Time' }, { key: 'invoice', label: 'Invoice' },
      { key: 'orderNo', label: 'Order' }, { key: 'type', label: 'Type', optional: true, hideOnMobile: true },
      { key: 'method', label: 'Method' }, { key: 'amount', label: 'Amount', format: 'currency', align: 'right' },
      { key: 'staff', label: 'Staff login' },
    ], rows, { title: 'Payment transactions', totals: 'auto', searchPlaceholder: 'Search invoice, method, staff…' });
    return { charts: [collectionsChart()], tables: [table], notes: ['Each row is one payment line recorded at settlement. A split bill appears once per line — summing the Amount column gives the actual collections exactly once.'] };
  }

  if (b.mode === 'split') {
    const split = paid.filter((f) => f.order.payments.length > 1);
    const single = paid.length - split.length;
    const rows: Row[] = split.map((f) => ({
      invoice: f.order.invoice_no ?? '-', date: f.businessDate ?? '', time: fmtTime(f.order.paid_at, tz),
      type: ORDER_TYPE_LABEL[f.order.order_type] ?? f.order.order_type, total: f.total, lines: f.order.payments.length,
      methods: [...new Set(f.order.payments.map((p) => PAYMENT_LABEL[p.method] ?? p.method))].join(' + '),
      detail: f.order.payments.map((p) => `${PAYMENT_LABEL[p.method] ?? p.method} ${round2(p.amount)}`).join(' · '),
      staff: f.staffName,
    }));
    const chart: ChartSpec = {
      key: 'split_donut', type: 'donut', title: 'Split-paid vs single-payment bills', format: 'number',
      categories: ['Split payment', 'Single payment'], categoryValues: ['split', 'single'],
      series: [{ name: 'Bills', values: [split.length, single], color: 'violet' }],
      empty: 'No settled bills in this period.',
    };
    const table = makeTable('split_payments', [
      { key: 'invoice', label: 'Invoice', strong: true }, { key: 'date', label: 'Date' }, { key: 'time', label: 'Time' },
      { key: 'type', label: 'Type', optional: true, hideOnMobile: true }, { key: 'total', label: 'Bill total', format: 'currency', align: 'right' },
      { key: 'lines', label: 'Lines', format: 'number', align: 'right' }, { key: 'methods', label: 'Methods', optional: true },
      { key: 'detail', label: 'Payment lines' }, { key: 'staff', label: 'Staff login', optional: true },
    ], rows, { title: 'Split payments', totals: { total: round2(split.reduce((s, f) => s + f.total, 0)), lines: split.reduce((s, f) => s + f.order.payments.length, 0) } });
    const kpis: Kpi[] = [
      ...standardKpis(ctx, ['collected', 'net', 'orders', 'aov']),
      customKpi('split_bills', 'Split-paid bills', 'number', split.length, { help: 'Bills settled with more than one payment line.' }),
    ];
    return { kpis, charts: [chart], tables: [table] };
  }

  if (b.mode === 'settled_vs_open') {
    const collected = round2(paid.reduce((s, f) => s + f.collected, 0));
    const openValue = round2(ctx.liveOpen.reduce((s, f) => s + f.total, 0));
    const chart: ChartSpec = {
      key: 'settled_open', type: 'donut', title: 'Collected vs pending collection', format: 'currency',
      categories: ['Collected', 'Open bills (pending)'], categoryValues: ['collected', 'open'],
      series: [{ name: 'Value', values: [collected, openValue], color: 'violet' }],
      empty: 'No collections or open bills.',
    };
    const rows: Row[] = ctx.liveOpen.map((f) => ({
      orderNo: `#${f.order.order_no}`, opened: `${f.businessDate ?? ''} ${fmtTime(f.order.created_at, tz)}`,
      age: round2(Math.max(0, (ctx.nowMs - new Date(f.order.created_at).getTime()) / 60000)),
      type: ORDER_TYPE_LABEL[f.order.order_type] ?? f.order.order_type, value: f.total, staff: f.staffName,
    }));
    const table = makeTable('open_bills', [
      { key: 'orderNo', label: 'Order', strong: true }, { key: 'opened', label: 'Opened' }, { key: 'age', label: 'Age (min)', format: 'minutes', align: 'right' },
      { key: 'type', label: 'Type' }, { key: 'value', label: 'Pending value', format: 'currency', align: 'right' }, { key: 'staff', label: 'Staff login' },
    ], rows, { title: 'Bills pending collection (live)', totals: { value: openValue }, defaultSort: { key: 'age', dir: 'desc' } });
    return { charts: [chart], tables: [table], notes: ['Xpress POS records payments only when a bill is settled; partial payments before settlement are not stored, so "pending" is the value of open bills.'] };
  }

  if (b.mode === 'reconcile') {
    const exceptions: Row[] = [];
    let matched = 0;
    for (const f of paid) {
      const paidSum = round2(f.order.payments.reduce((s, p) => s + p.amount, 0));
      const diff = round2(paidSum - f.order.total);
      if (Math.abs(diff) > 0.02) {
        exceptions.push({
          invoice: f.order.invoice_no ?? '-', date: f.businessDate ?? '', billTotal: f.order.total, paymentsTotal: paidSum, difference: diff,
          detail: f.order.payments.map((p) => `${PAYMENT_LABEL[p.method] ?? p.method} ${round2(p.amount)}`).join(' · ') || 'No payment lines',
          staff: f.staffName,
        });
      } else {
        matched += 1;
      }
    }
    const chart: ChartSpec = {
      key: 'reconcile', type: 'donut', title: 'Bills matched against payments', format: 'number',
      categories: ['Reconciled', 'Exceptions'], categoryValues: ['ok', 'exception'],
      series: [{ name: 'Bills', values: [matched, exceptions.length], color: 'violet' }],
      empty: 'No settled bills in this period.',
    };
    const table = makeTable('reconcile_exceptions', [
      { key: 'invoice', label: 'Invoice', strong: true }, { key: 'date', label: 'Date' },
      { key: 'billTotal', label: 'Bill total', format: 'currency', align: 'right' }, { key: 'paymentsTotal', label: 'Payments recorded', format: 'currency', align: 'right' },
      { key: 'difference', label: 'Difference', format: 'currency', align: 'right' }, { key: 'detail', label: 'Payment lines' }, { key: 'staff', label: 'Staff login', optional: true },
    ], exceptions, { title: 'Exceptions', totals: { billTotal: round2(exceptions.reduce((s, r) => s + num(r.billTotal), 0)), paymentsTotal: round2(exceptions.reduce((s, r) => s + num(r.paymentsTotal), 0)), difference: round2(exceptions.reduce((s, r) => s + num(r.difference), 0)) } });
    const kpis: Kpi[] = [
      ...standardKpis(ctx, ['collected', 'net', 'orders']),
      customKpi('exceptions', 'Exceptions', 'number', exceptions.length, { help: 'Settled bills where recorded payments do not add up to the bill total.', higherIsBetter: false }),
    ];
    return { kpis, charts: [chart], tables: [table], notes: [`${matched} of ${paid.length} settled bills reconcile exactly. Exceptions are bills where the payment lines differ from the bill total by more than 0.02.`] };
  }

  // sales_vs_collected
  const settledByDay = new Array(dates.length).fill(0);
  const collectedByDay = new Array(dates.length).fill(0);
  const methodByDay: Record<string, number[]> = { cash: new Array(dates.length).fill(0), upi: new Array(dates.length).fill(0), card: new Array(dates.length).fill(0), other: new Array(dates.length).fill(0) };
  for (const f of paid) {
    if (!f.businessDate) continue;
    const i = idx.get(f.businessDate);
    if (i === undefined) continue;
    settledByDay[i] = round2(settledByDay[i] + f.total);
    collectedByDay[i] = round2(collectedByDay[i] + f.collected);
    for (const p of f.order.payments) {
      const key = methods.includes(p.method) ? p.method : 'other';
      methodByDay[key][i] = round2(methodByDay[key][i] + p.amount);
    }
  }
  const chart: ChartSpec = {
    key: 'sales_collected', type: 'bar', title: 'Bills settled vs money collected', format: 'currency',
    categories: dates.map(shortDate), categoryValues: dates,
    series: [
      { name: 'Bills settled', values: settledByDay, color: 'slate' },
      { name: 'Collected', values: collectedByDay, color: 'violet' },
    ],
    drill: { reportId: 'complete-order-register', param: 'date' },
    empty: 'No settled bills in this period.',
  };
  const rows: Row[] = dates.map((d, i) => ({
    date: shortDate(d), settled: settledByDay[i], collected: collectedByDay[i], difference: round2(settledByDay[i] - collectedByDay[i]),
    cash: methodByDay.cash[i], upi: methodByDay.upi[i], card: methodByDay.card[i], other: methodByDay.other[i],
  }));
  const table = makeTable('sales_collected', [
    { key: 'date', label: 'Date', strong: true }, { key: 'settled', label: 'Bills settled', format: 'currency', align: 'right' },
    { key: 'collected', label: 'Collected', format: 'currency', align: 'right' }, { key: 'difference', label: 'Difference', format: 'currency', align: 'right' },
    { key: 'cash', label: 'Cash', format: 'currency', align: 'right', optional: true }, { key: 'upi', label: 'UPI', format: 'currency', align: 'right', optional: true },
    { key: 'card', label: 'Card', format: 'currency', align: 'right', optional: true }, { key: 'other', label: 'Other', format: 'currency', align: 'right', optional: true },
  ], rows, { title: 'Settled bills vs collections by day', totals: 'auto' });
  return { charts: [chart], tables: [table], notes: ['Settled bill value includes tax and service charge. Collections are the payment lines recorded at settlement, so the two normally match for settled bills.'] };
}

function standardKpis(ctx: ReportContext, keys: import('./types').KpiKey[]): Kpi[] {
  const cur = derive(ctx.current, ctx, ctx.liveOpen);
  return buildKpis(ctx, keys, cur, previousDerived(ctx));
}

// =============================================================================================
// Discounts
// =============================================================================================

function discountsBuilder(ctx: ReportContext, b: DiscountsB): BuilderOutput {
  const paid = ctx.current.paid;

  if (b.mode === 'type') return breakdownBuilder(ctx, { kind: 'breakdown', dim: 'discount_type', chart: 'donut', metric: 'discount' });
  if (b.mode === 'item_alloc') return breakdownBuilder(ctx, { kind: 'breakdown', dim: 'item_discount_alloc', chart: 'hbar', metric: 'discount', top: 20 });
  if (b.mode === 'order_type') return breakdownBuilder(ctx, { kind: 'breakdown', dim: 'order_type', chart: 'donut', metric: 'discount' });
  if (b.mode === 'staff') return breakdownBuilder(ctx, { kind: 'breakdown', dim: 'staff', chart: 'hbar', metric: 'discount', top: 25 });
  if (b.mode === 'trend') {
    const out = timeseriesBuilder(ctx, { kind: 'timeseries', groupBy: 'day', series: ['gross', 'discount', 'net'], chart: 'line' });
    return out;
  }

  // summary
  const dates = enumerateDates(ctx.from, ctx.to);
  const idx = new Map(dates.map((d, i) => [d, i]));
  const rows0 = dates.map((d) => ({ date: d, orders: 0, gross: 0, discountAmount: 0, loyaltyDiscount: 0, discount: 0, net: 0 }));
  for (const f of paid) {
    if (!f.businessDate) continue;
    const i = idx.get(f.businessDate);
    if (i === undefined) continue;
    const r = rows0[i];
    r.orders += 1; r.gross = round2(r.gross + f.gross);
    r.discountAmount = round2(r.discountAmount + f.discountAmount);
    r.loyaltyDiscount = round2(r.loyaltyDiscount + f.loyaltyDiscount);
    r.discount = round2(r.discount + f.discount);
    r.net = round2(r.net + f.net);
  }
  const rows: Row[] = rows0.map((r) => ({
    date: shortDate(r.date), orders: r.orders, gross: r.gross, discountAmount: r.discountAmount, loyaltyDiscount: r.loyaltyDiscount,
    discount: r.discount, discountRate: r.gross > 0 ? round2((r.discount / r.gross) * 100) : 0, net: r.net,
  }));
  const chart: ChartSpec = {
    key: 'discount_trend', type: 'bar', title: 'Discounts by day', format: 'currency',
    categories: dates.map(shortDate), categoryValues: dates,
    series: [{ name: 'Discounts', values: rows0.map((r) => r.discount), color: 'amber' }],
    drill: { reportId: 'complete-order-register', param: 'date' },
    empty: 'No settled bills in this period.',
  };
  const table = makeTable('discount_summary', [
    { key: 'date', label: 'Date', strong: true }, { key: 'orders', label: 'Bills', format: 'number', align: 'right' },
    { key: 'gross', label: 'Gross sales', format: 'currency', align: 'right' }, { key: 'discountAmount', label: 'Bill discounts', format: 'currency', align: 'right' },
    { key: 'loyaltyDiscount', label: 'Loyalty redemptions', format: 'currency', align: 'right', optional: true },
    { key: 'discount', label: 'Total discounts', format: 'currency', align: 'right' }, { key: 'discountRate', label: 'Discount %', format: 'percent', align: 'right' },
    { key: 'net', label: 'Net sales', format: 'currency', align: 'right' },
  ], rows, { title: 'Discount summary by day', totals: 'auto' });
  const kpis = standardKpis(ctx, ['discount', 'discountRate', 'net', 'orders', 'cancellationAmount', 'gross']);
  return {
    kpis, charts: [chart], tables: [table],
    notes: ['Discounts are bill-level (percent or flat) plus loyalty point redemptions. Xpress POS does not store item-level discounts or coupons.'],
  };
}

export { breakdownBuilder, timeseriesBuilder, standardKpis };
