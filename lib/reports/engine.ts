import { runBuilder } from './builders';
import { appliedFilters, buildKpis, derive, previousDerived, round2, type ReportContext } from './context';
import { enumerateDates, formatRangeLabel, localParts, shortDate } from './dates';
import { buildInsights } from './insights';
import type { BuilderOutput } from './shared';
import { makeTable } from './shared';
import type {
  ChartSpec, ColorKey, Kpi, KpiKey, ReportQuery, ReportResult, Row, TableSpec,
} from './types';
import { ORDER_STATUS_LABEL, ORDER_TYPE_LABEL, PAYMENT_LABEL } from './types';

const num = (v: unknown) => Number(v ?? 0) || 0;

function cellText(v: unknown) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return String(v);
  return String(v);
}

export function finalizeTable(t: TableSpec, q: ReportQuery): TableSpec {
  let rows = [...t.rows];
  const needle = (q.q ?? '').trim().toLowerCase();
  if (needle) {
    rows = rows.filter((r) => t.columns.some((c) => cellText(r[c.key]).toLowerCase().includes(needle)));
  }
  const sortKey = q.sort || t.defaultSort?.key;
  const dir: 'asc' | 'desc' = q.dir || t.defaultSort?.dir || 'desc';
  if (sortKey && t.columns.some((c) => c.key === sortKey)) {
    rows.sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      if (typeof av === 'number' && typeof bv === 'number') return dir === 'asc' ? av - bv : bv - av;
      const as = cellText(av);
      const bs = cellText(bv);
      return dir === 'asc' ? as.localeCompare(bs, undefined, { numeric: true }) : bs.localeCompare(as, undefined, { numeric: true });
    });
  }
  let totals = t.totals ?? null;
  if (totals && needle) {
    const next: Row = {};
    for (const k of Object.keys(totals)) {
      const vals = rows.map((r) => r[k]).filter((v): v is number => typeof v === 'number');
      next[k] = vals.length ? round2(vals.reduce((s, v) => s + v, 0)) : totals[k];
    }
    totals = next;
  }
  const total = rows.length;
  const exportAll = q.pageSize === 0;
  if (exportAll) {
    return { ...t, rows, totals, total, page: 1, pageSize: Math.max(total, 1) };
  }
  const pageSize = Math.min(200, Math.max(5, q.pageSize ?? t.pageSize ?? 25));
  const maxPage = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, q.page ?? 1), maxPage);
  return {
    ...t,
    rows: rows.slice((page - 1) * pageSize, page * pageSize),
    totals,
    total,
    page,
    pageSize,
  };
}

// =============================================================================================
// Owner dashboard
// =============================================================================================

function dashboardBuilder(ctx: ReportContext): BuilderOutput {
  const cur = derive(ctx.current, ctx, ctx.liveOpen);
  const prev = previousDerived(ctx);
  const kpiKeys: KpiKey[] = ['gross', 'net', 'allOrders', 'orders', 'aov', 'discount', 'cancellationAmount', 'refunds', 'tax', 'collected', 'avgPrep', 'onTimeRate'];
  const kpis = buildKpis(ctx, kpiKeys, cur, prev);
  const dates = enumerateDates(ctx.from, ctx.to);
  const charts: ChartSpec[] = [];

  // 1. Daily sales trend (with previous period when available)
  const trendSeries: { name: string; values: number[]; color?: ColorKey }[] = [{ name: 'Net sales', values: cur.byDay.net, color: 'violet' }];
  if (prev && ctx.previous) {
    trendSeries.push({ name: 'Previous period', values: dates.map((_, i) => prev.byDay.net[i] ?? 0), color: 'slate' });
  }
  charts.push({
    key: 'dash_trend', type: 'line', title: 'Net sales by day', format: 'currency',
    subtitle: ctx.previous && ctx.previousFrom && ctx.previousTo ? `Against ${formatRangeLabel(ctx.previousFrom, ctx.previousTo)}` : undefined,
    categories: dates.map(shortDate), categoryValues: dates, series: trendSeries,
    drill: { reportId: 'complete-order-register', param: 'date' },
    empty: 'No settled bills in this period.',
  });

  // 2. Hourly distribution
  const hourNet = new Array(24).fill(0);
  const hourBills = new Array(24).fill(0);
  for (const f of ctx.current.paid) {
    hourNet[f.hour] = round2(hourNet[f.hour] + f.net);
    hourBills[f.hour] += 1;
  }
  charts.push({
    key: 'dash_hourly', type: 'bar', title: 'Hourly sales distribution', format: 'currency',
    categories: Array.from({ length: 24 }, (_, h) => {
      const suffix = h < 12 ? 'AM' : 'PM';
      const d = h % 12 === 0 ? 12 : h % 12;
      return `${d} ${suffix}`;
    }),
    categoryValues: Array.from({ length: 24 }, (_, h) => String(h)),
    series: [{ name: 'Net sales', values: hourNet, color: 'violet' }],
    drill: { reportId: 'hourly-sales-report', param: 'hour' },
    empty: 'No settled bills in this period.',
  });

  // 3. Orders by status
  const statusRows = [
    { key: 'paid', label: 'Paid', count: cur.totals.orders },
    { key: 'open', label: 'Open', count: ctx.current.open.length },
    { key: 'cancelled', label: 'Cancelled', count: cur.totals.cancelledOrders },
  ];
  charts.push({
    key: 'dash_status', type: 'donut', title: 'Orders by status', format: 'number',
    categories: statusRows.map((r) => r.label), categoryValues: statusRows.map((r) => r.key),
    series: [{ name: 'Orders', values: statusRows.map((r) => r.count), color: 'violet' }],
    drill: { reportId: 'complete-order-register', param: 'orderStatus' },
    empty: 'No orders in this period.',
  });

  // 4. Sales by order type
  const typeMap = new Map<string, { net: number; bills: number }>();
  for (const f of ctx.current.paid) {
    const t = f.order.order_type;
    const c = typeMap.get(t) ?? { net: 0, bills: 0 };
    c.net += f.net; c.bills += 1;
    typeMap.set(t, c);
  }
  const typeRows = [...typeMap.entries()].sort((a, c) => c[1].net - a[1].net);
  charts.push({
    key: 'dash_type', type: 'bar', title: 'Net sales by order type', format: 'currency',
    categories: typeRows.map(([t]) => ORDER_TYPE_LABEL[t] ?? t), categoryValues: typeRows.map(([t]) => t),
    series: [{ name: 'Net sales', values: typeRows.map(([, v]) => round2(v.net)), color: 'violet' }],
    drill: { reportId: 'complete-order-register', param: 'orderType' },
    empty: 'No settled bills in this period.',
  });

  // 5. Best-selling items
  const itemMap = new Map<string, { label: string; qty: number }>();
  for (const f of ctx.current.paid) {
    for (const it of f.items) {
      const key = it.menu_item_id ?? `name:${it.name}`;
      const c = itemMap.get(key) ?? { label: it.name, qty: 0 };
      c.qty += it.qty;
      itemMap.set(key, c);
    }
  }
  const topItems = [...itemMap.entries()].sort((a, c) => c[1].qty - a[1].qty).slice(0, 5);
  charts.push({
    key: 'dash_items', type: 'hbar', title: 'Best-selling items', format: 'number',
    categories: topItems.map(([, v]) => v.label), categoryValues: topItems.map(([k]) => k),
    series: [{ name: 'Qty sold', values: topItems.map(([, v]) => v.qty), color: 'violet' }],
    drill: { reportId: 'item-wise-sales', param: 'item' },
    empty: 'No items sold in this period.',
  });

  // 6. Sales by category
  const catMap = new Map<string, { label: string; net: number }>();
  const menuById = new Map(ctx.dataset.menu.map((m) => [m.id, m]));
  for (const f of ctx.current.paid) {
    for (const it of f.items) {
      const menu = it.menu_item_id ? menuById.get(it.menu_item_id) : undefined;
      const catId = menu?.category_id ?? 'none';
      const line = (it.unit_price + it.modifier_total) * it.qty;
      const share = f.gross > 0 ? line / f.gross : 0;
      const c = catMap.get(catId) ?? { label: menu?.category ?? 'Uncategorised', net: 0 };
      c.net = round2(c.net + line - f.discount * share);
      catMap.set(catId, c);
    }
  }
  const cats = [...catMap.entries()].sort((a, c) => c[1].net - a[1].net);
  const catTop = cats.slice(0, 7);
  const catOther = cats.slice(7).reduce((s, [, v]) => s + v.net, 0);
  charts.push({
    key: 'dash_category', type: 'donut', title: 'Net sales by category', format: 'currency',
    categories: [...catTop.map(([, v]) => v.label), ...(catOther > 0 ? ['Other'] : [])],
    categoryValues: [...catTop.map(([k]) => k), ...(catOther > 0 ? ['none'] : [])],
    series: [{ name: 'Net sales', values: [...catTop.map(([, v]) => v.net), ...(catOther > 0 ? [round2(catOther)] : [])], color: 'violet' }],
    drill: { reportId: 'item-wise-sales', param: 'category' },
    empty: 'No settled bills in this period.',
  });

  // 7. Payment-method distribution
  const payMap = new Map<string, number>();
  for (const f of ctx.current.paid) for (const p of f.order.payments) payMap.set(p.method, round2((payMap.get(p.method) ?? 0) + p.amount));
  const pays = [...payMap.entries()].sort((a, c) => c[1] - a[1]);
  charts.push({
    key: 'dash_payment', type: 'donut', title: 'Collections by payment method', format: 'currency',
    categories: pays.map(([m]) => PAYMENT_LABEL[m] ?? m), categoryValues: pays.map(([m]) => m),
    series: [{ name: 'Collected', values: pays.map(([, v]) => v), color: 'violet' }],
    drill: { reportId: 'payment-transaction-register', param: 'payment' },
    empty: 'No collections in this period.',
  });

  // 8. Kitchen preparation-time trend
  const sla = ctx.dataset.settings.slaMinutes;
  if (ctx.dataset.capabilities.kitchenTimestamps) {
    const dayAvg = dates.map((d) => {
      let total = 0; let count = 0;
      for (const f of ctx.current.paid) {
        if (f.businessDate !== d) continue;
        for (const it of f.items) {
          if (!it.ready_at) continue;
          const start = new Date(it.preparing_at || it.created_at).getTime();
          const end = new Date(it.ready_at).getTime();
          if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
          total += Math.max(0, (end - start) / 60000); count += 1;
        }
      }
      return count > 0 ? round2(total / count) : 0;
    });
    charts.push({
      key: 'dash_prep', type: 'line', title: 'Kitchen preparation time trend', format: 'minutes',
      categories: dates.map(shortDate), categoryValues: dates,
      series: [
        { name: 'Avg prep time', values: dayAvg, color: 'violet' },
        { name: `Target (${sla} min)`, values: dates.map(() => sla), color: 'slate' },
      ],
      empty: 'No items marked ready in this period yet.',
    });
  } else {
    charts.push({
      key: 'dash_prep', type: 'line', title: 'Kitchen preparation time trend', format: 'minutes',
      categories: [], series: [],
      empty: 'Preparation time needs kitchen timestamps. Run supabase/reporting.sql once to start capturing them.',
    });
  }

  // 9. Kitchen station workload (live)
  const stations = new Map<string, { waiting: number; preparing: number; ready: number }>();
  for (const f of ctx.liveOpen) {
    for (const it of f.items) {
      if (it.status !== 'new' && it.status !== 'preparing' && it.status !== 'ready') continue;
      const c = stations.get(it.station) ?? { waiting: 0, preparing: 0, ready: 0 };
      if (it.status === 'new') c.waiting += 1;
      else if (it.status === 'preparing') c.preparing += 1;
      else c.ready += 1;
      stations.set(it.station, c);
    }
  }
  const stationRows = [...stations.entries()].sort((a, c) => (c[1].waiting + c[1].preparing + c[1].ready) - (a[1].waiting + a[1].preparing + a[1].ready));
  charts.push({
    key: 'dash_station', type: 'stacked', title: 'Kitchen station workload (live)', format: 'number',
    categories: stationRows.map(([s]) => s),
    series: [
      { name: 'Waiting', values: stationRows.map(([, v]) => v.waiting), color: 'rose' },
      { name: 'Preparing', values: stationRows.map(([, v]) => v.preparing), color: 'amber' },
      { name: 'Ready to serve', values: stationRows.map(([, v]) => v.ready), color: 'emerald' },
    ],
    empty: 'No open kitchen items right now.',
  });

  // 10. Discounts and cancellations trend
  charts.push({
    key: 'dash_disc_cancel', type: 'stacked', title: 'Discounts and cancellations by day', format: 'currency',
    categories: dates.map(shortDate), categoryValues: dates,
    series: [
      { name: 'Discounts', values: cur.byDay.discount, color: 'amber' },
      { name: 'Cancellations', values: cur.byDay.cancellations, color: 'rose' },
    ],
    drill: { reportId: 'complete-order-register', param: 'date' },
    empty: 'No discounts or cancellations in this period.',
  });

  const insights = buildInsights(ctx);
  return {
    kpis, charts, insights, tables: [],
    notes: [
      'Net sales = gross item sales minus bill discounts and loyalty redemptions. Tax and service charge are reported separately.',
      'Cancellation amount is rebuilt from voided item lines because the order engine zeroes cancelled bills.',
    ],
  };
}

// =============================================================================================
// Public runner
// =============================================================================================

export function runReport(ctx: ReportContext, query: ReportQuery = {}): ReportResult {
  const def = ctx.def;
  const cur = derive(ctx.current, ctx, ctx.liveOpen);
  const prev = previousDerived(ctx);

  let out: BuilderOutput;
  if (def.builder.kind === 'dashboard') {
    out = dashboardBuilder(ctx);
  } else if (def.builder.kind === 'unavailable') {
    out = {
      unavailable: {
        dependency: 'Not available with the current data model',
        message: def.builder.dependency,
        needsScript: def.builder.needsScript,
      },
    };
  } else {
    out = runBuilder(ctx, def.builder);
  }

  const previousInfo = ctx.previous && ctx.previousFrom && ctx.previousTo
    ? { from: ctx.previousFrom, to: ctx.previousTo, label: formatRangeLabel(ctx.previousFrom, ctx.previousTo) }
    : null;
  const filters = appliedFilters({ dataset: ctx.dataset, filters: ctx.filters });
  const notes = [
    ...(def.notes ?? []),
    ...(out.notes ?? []),
  ];
  if (ctx.truncated) notes.push('This period has an unusually large number of orders; the dataset was capped. Narrow the date range for complete figures.');
  notes.push('Data reflects the latest synchronised cloud records. Offline orders are only counted once the cloud order engine stores them.');

  const base = {
    id: def.id,
    title: def.title,
    description: def.description,
    section: def.section,
    generatedAt: new Date().toISOString(),
    period: { from: ctx.from, to: ctx.to, label: formatRangeLabel(ctx.from, ctx.to), preset: ctx.preset, tz: ctx.tz },
    previous: previousInfo,
    compare: ctx.compare,
    filters,
    notes,
    freshness: {
      latestPaidAt: ctx.dataset.latestPaidAt,
      note: 'Revenue counts settled (paid) bills only.',
    },
    capabilities: {
      kitchenTimestamps: ctx.dataset.capabilities.kitchenTimestamps,
      recipes: ctx.dataset.capabilities.recipes,
      inventory: ctx.dataset.capabilities.inventory,
      savedReports: ctx.dataset.capabilities.savedReports,
      refunds: ctx.dataset.capabilities.refunds,
    },
    currency: ctx.currency,
  } satisfies Partial<ReportResult>;

  if (out.unavailable) {
    return {
      ...base,
      kpis: [],
      charts: [],
      tables: [],
      insights: out.insights,
      unavailable: out.unavailable,
    };
  }

  const kpis: Kpi[] = out.kpis ?? buildKpis(ctx, def.kpis ?? ['net', 'orders', 'aov', 'gross', 'discount'], cur, prev);
  const tables = (out.tables ?? []).map((t) => finalizeTable(t, query));
  return {
    ...base,
    kpis,
    charts: out.charts ?? [],
    tables,
    insights: out.insights,
    meta: out.meta,
  };
}

export { makeTable, ORDER_STATUS_LABEL };
export const engineInternals = { num, cellText };
