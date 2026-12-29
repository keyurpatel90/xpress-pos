import type { Dataset } from './dataset';
import type { Fact, Fact as FactType, ReportContext } from './context';
import { round2 } from './context';
import {
  addDays, dayOfWeek, enumerateDates, formatRangeLabel, monthLabel, shortDate, startOfMonth, startOfWeek, WEEKDAYS_MON,
} from './dates';
import { changePct, fmtMinutes, hourLabel } from './format';
import type {
  ColorKey, ColumnSpec, Kpi, KpiKey, Row, SeriesKey, TableSpec, ValueFormat,
} from './types';

export const SERIES_META: Record<SeriesKey, { label: string; color: ColorKey; format: ValueFormat }> = {
  net: { label: 'Net sales', color: 'violet', format: 'currency' },
  gross: { label: 'Gross sales', color: 'sky', format: 'currency' },
  discount: { label: 'Discounts', color: 'amber', format: 'currency' },
  tax: { label: 'Tax', color: 'slate', format: 'currency' },
  service: { label: 'Service charge', color: 'slate', format: 'currency' },
  total: { label: 'Bill total', color: 'slate', format: 'currency' },
  orders: { label: 'Bills', color: 'violet', format: 'number' },
  collected: { label: 'Collections', color: 'emerald', format: 'currency' },
  cancellations: { label: 'Cancellations', color: 'rose', format: 'currency' },
  aov: { label: 'Avg order value', color: 'violet', format: 'currency' },
  items: { label: 'Items sold', color: 'sky', format: 'number' },
  cancelledOrders: { label: 'Cancelled orders', color: 'rose', format: 'number' },
};

export type Bucket = { key: string; label: string; facts: FactType[] };

export type BucketStats = {
  orders: number;
  allOrders: number;
  gross: number;
  discount: number;
  net: number;
  tax: number;
  service: number;
  total: number;
  collected: number;
  cancellations: number;
  cancelledOrders: number;
  items: number;
  aov: number;
  avgItems: number;
};

export function statsOfFacts(facts: FactType[]): BucketStats {
  const s: BucketStats = {
    orders: 0, allOrders: facts.length, gross: 0, discount: 0, net: 0, tax: 0, service: 0, total: 0,
    collected: 0, cancellations: 0, cancelledOrders: 0, items: 0, aov: 0, avgItems: 0,
  };
  for (const f of facts) {
    s.cancellations = round2(s.cancellations + f.cancelledValue);
    if (f.cancelled) s.cancelledOrders += 1;
    if (!f.paid) continue;
    s.orders += 1;
    s.gross = round2(s.gross + f.gross);
    s.discount = round2(s.discount + f.discount);
    s.net = round2(s.net + f.net);
    s.tax = round2(s.tax + f.tax);
    s.service = round2(s.service + f.service);
    s.total = round2(s.total + f.total);
    s.collected = round2(s.collected + f.collected);
    s.items += f.itemQty;
  }
  s.aov = s.orders > 0 ? round2(s.net / s.orders) : 0;
  s.avgItems = s.orders > 0 ? round2(s.items / s.orders) : 0;
  return s;
}

export function seriesValue(stats: BucketStats, key: SeriesKey): number {
  return stats[key] ?? 0;
}

export function buildBuckets(groupBy: 'day' | 'week' | 'month' | 'year' | 'hour' | 'weekday', facts: FactType[], from: string, to: string, tz: string, closeMinutes: number): Bucket[] {
  const byKey = new Map<string, FactType[]>();
  const keys: { key: string; label: string }[] = [];

  if (groupBy === 'day') {
    for (const d of enumerateDates(from, to)) keys.push({ key: d, label: shortDate(d) });
    for (const f of facts) {
      if (!f.businessDate) continue;
      const list = byKey.get(f.businessDate) ?? [];
      list.push(f);
      byKey.set(f.businessDate, list);
    }
    return keys.map((k) => ({ ...k, facts: byKey.get(k.key) ?? [] }));
  }

  if (groupBy === 'week') {
    const start = startOfWeek(from);
    let cursor = start;
    const last = startOfWeek(to);
    for (let i = 0; i < 400 && cursor <= last; i += 1) {
      keys.push({ key: cursor, label: shortDate(cursor) });
      cursor = addDays(cursor, 7);
    }
    for (const f of facts) {
      if (!f.businessDate) continue;
      const k = startOfWeek(f.businessDate);
      const list = byKey.get(k) ?? [];
      list.push(f);
      byKey.set(k, list);
    }
    return keys.map((k) => ({ ...k, facts: byKey.get(k.key) ?? [] }));
  }

  if (groupBy === 'month') {
    let cursor = startOfMonth(from);
    const last = from.slice(0, 7);
    void last;
    const endMonth = to.slice(0, 7);
    for (let i = 0; i < 240 && cursor.slice(0, 7) <= endMonth; i += 1) {
      const key = cursor.slice(0, 7);
      keys.push({ key, label: monthLabel(key) });
      const [y, m] = key.split('-').map(Number);
      cursor = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
    }
    for (const f of facts) {
      if (!f.businessDate) continue;
      const k = f.businessDate.slice(0, 7);
      const list = byKey.get(k) ?? [];
      list.push(f);
      byKey.set(k, list);
    }
    return keys.map((k) => ({ ...k, facts: byKey.get(k.key) ?? [] }));
  }

  if (groupBy === 'year') {
    const y1 = Number(from.slice(0, 4));
    const y2 = Number(to.slice(0, 4));
    for (let y = y1; y <= y2; y += 1) keys.push({ key: String(y), label: String(y) });
    for (const f of facts) {
      if (!f.businessDate) continue;
      const k = f.businessDate.slice(0, 4);
      const list = byKey.get(k) ?? [];
      list.push(f);
      byKey.set(k, list);
    }
    return keys.map((k) => ({ ...k, facts: byKey.get(k.key) ?? [] }));
  }

  if (groupBy === 'hour') {
    for (let h = 0; h < 24; h += 1) keys.push({ key: String(h), label: hourLabel(h) });
    for (const f of facts) {
      const k = String(f.hour);
      const list = byKey.get(k) ?? [];
      list.push(f);
      byKey.set(k, list);
    }
    return keys.map((k) => ({ ...k, facts: byKey.get(k.key) ?? [] }));
  }

  // weekday
  for (const dow of WEEKDAYS_MON) keys.push({ key: String(dow), label: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dow] });
  for (const f of facts) {
    if (!f.businessDate) continue;
    const k = String(dayOfWeek(f.businessDate));
    const list = byKey.get(k) ?? [];
    list.push(f);
    byKey.set(k, list);
  }
  return keys.map((k) => ({ ...k, facts: byKey.get(k.key) ?? [] }));
}

export const DIMENSION_LABEL: Record<string, string> = {
  item: 'Menu item', category: 'Menu category', station: 'Kitchen station', order_type: 'Order type',
  payment: 'Payment method', staff: 'Cashier', discount_type: 'Discount type', tax_rate: 'Tax rate',
  modifier: 'Modifier', cancelled_item: 'Item', item_price: 'Menu item', item_pareto: 'Menu item',
  menu_mix: 'Menu item', order_status: 'Order status', customer: 'Customer', item_discount_alloc: 'Menu item',
};

export function makeTable(
  key: string,
  columns: ColumnSpec[],
  rows: Row[],
  opts: { title?: string; description?: string; totals?: 'auto' | Row | null; defaultSort?: { key: string; dir: 'asc' | 'desc' }; pageSize?: number; note?: string; searchPlaceholder?: string; rowLink?: { key: string; base: string } } = {},
): TableSpec {
  let totals: Row | null = null;
  if (opts.totals === 'auto') {
    const t: Row = {};
    for (const c of columns) {
      if (c.format === 'currency' || c.format === 'number' || c.format === 'decimal' || c.format === 'minutes') {
        t[c.key] = round2(rows.reduce((s, r) => s + (Number(r[c.key]) || 0), 0));
      }
    }
    totals = t;
  } else if (opts.totals && typeof opts.totals === 'object') {
    totals = opts.totals;
  }
  return {
    key,
    title: opts.title,
    description: opts.description,
    columns,
    rows,
    totals,
    total: rows.length,
    page: 1,
    pageSize: opts.pageSize ?? 25,
    defaultSort: opts.defaultSort,
    note: opts.note,
    searchPlaceholder: opts.searchPlaceholder,
    rowLink: opts.rowLink,
  };
}

export function customKpi(
  key: string,
  label: string,
  format: ValueFormat,
  value: number | null,
  opts: { help?: string; previous?: number | null; higherIsBetter?: boolean; href?: string; unavailable?: string; compare?: boolean } = {},
): Kpi {
  const compare = opts.compare !== false;
  const previous = compare && opts.previous !== null && opts.previous !== undefined ? opts.previous : undefined;
  let delta: number | null = null;
  if (value !== null && previous !== undefined) delta = format === 'percent' ? round2(value - previous) : changePct(value, previous);
  return {
    key,
    label,
    help: opts.help ?? '',
    format,
    value,
    previous,
    delta: compare ? delta : null,
    deltaUnit: format === 'percent' ? 'pp' : 'percent',
    higherIsBetter: opts.higherIsBetter,
    href: opts.href,
    unavailable: opts.unavailable,
  };
}

export function ctxKpiHref(ctx: ReportContext, reportId: string) {
  const params = new URLSearchParams();
  params.set('preset', ctx.preset === 'custom' ? 'custom' : ctx.preset);
  params.set('from', ctx.from);
  params.set('to', ctx.to);
  if (ctx.compare) params.set('compare', '1');
  return `/app/reports/r/${reportId}?${params.toString()}`;
}

export function rangeLabelOf(ctx: ReportContext) {
  return formatRangeLabel(ctx.from, ctx.to);
}

export function isNumberLike(v: unknown) {
  return typeof v === 'number' && Number.isFinite(v);
}

export function prepText(value: number | null) {
  return value === null ? '-' : fmtMinutes(value);
}

export function datasetMenuMaps(dataset: Dataset) {
  const menuById = new Map(dataset.menu.map((m) => [m.id, m]));
  return { menuById };
}

export type BuilderOutput = {
  kpis?: Kpi[];
  charts?: import('./types').ChartSpec[];
  tables?: TableSpec[];
  notes?: string[];
  unavailable?: import('./types').ReportUnavailable;
  insights?: import('./types').Insight[];
  meta?: Record<string, string | number | null>;
};

export function defaultKpiKeys(keys: KpiKey[] | undefined): KpiKey[] {
  return keys && keys.length ? keys : ['net', 'orders', 'aov', 'gross', 'discount'];
}
