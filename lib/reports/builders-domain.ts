import { calculateGst } from '@/lib/gst';
import type { DsItem, InvItem, StockMove } from './dataset';
import type { Fact, ReportContext } from './context';
import { buildKpis, derive, prepMinutesOf, previousDerived, round2 } from './context';
import { businessDate, enumerateDates, localParts, shortDate } from './dates';
import { fmtTime, hourLabel } from './format';
import { itemRecipeCostMap, recipeCostByItem, theoreticalFoodCost } from './recipes';
import { customKpi, makeTable } from './shared';
import type { Builder, ChartSpec, ColorKey, Kpi, KpiKey, Row, TableSpec } from './types';
import { ORDER_STATUS_LABEL, ORDER_TYPE_LABEL, PAYMENT_LABEL } from './types';

type Extract<B, K extends string> = B extends { kind: K } ? B : never;
type KitchenTimeB = Extract<Builder, 'kitchenTime'>;
type KitchenOpsB = Extract<Builder, 'kitchenOps'>;
type CustomersB = Extract<Builder, 'customers'>;
type TaxB = Extract<Builder, 'tax'>;
type InventoryB = Extract<Builder, 'inventory'>;

const num = (v: unknown) => Number(v ?? 0) || 0;

function kpisFor(ctx: ReportContext, keys: KpiKey[]): Kpi[] {
  const cur = derive(ctx.current, ctx, ctx.liveOpen);
  return buildKpis(ctx, keys, cur, previousDerived(ctx));
}

function maskPhone(phone: string | null | undefined) {
  const digits = (phone || '').replace(/\D/g, '');
  if (digits.length < 4) return '—';
  return `${'•'.repeat(Math.max(2, digits.length - 4))}${digits.slice(-4)}`;
}

// =============================================================================================
// Kitchen preparation time (requires kitchen timestamps)
// =============================================================================================

const TS_UNAVAILABLE = {
  dependency: 'Kitchen timestamps',
  message: 'Preparation times need real kitchen timestamps (preparing → ready). Run supabase/reporting.sql once in Supabase: it adds the timestamp columns and a trigger that records them from the next status change onwards. This report switches on automatically as soon as items have been marked ready.',
  needsScript: true,
};

type PrepEntry = { fact: Fact; item: DsItem; prep: number; name: string; station: string; hour: number; date: string; onTime: boolean; kotNo: number };

export function kitchenTimeBuilder(ctx: ReportContext, b: KitchenTimeB) {
  if (!ctx.dataset.capabilities.kitchenTimestamps) return { unavailable: TS_UNAVAILABLE };
  const sla = ctx.dataset.settings.slaMinutes;
  const entries: PrepEntry[] = [];
  for (const f of ctx.current.paid) {
    for (const it of f.items) {
      const m = prepMinutesOf(it);
      if (m === null) continue;
      const lp = localParts(it.created_at, ctx.tz);
      entries.push({ fact: f, item: it, prep: round2(m), name: it.name, station: it.station, hour: lp?.hour ?? 0, date: f.businessDate ?? '', onTime: m <= sla, kotNo: it.kot_no });
    }
  }
  const kpis = kpisFor(ctx, ['orders', 'itemsSold', 'avgPrep', 'onTimeRate', 'avgCycle']);
  const notes = [`Preparation time = ready_at − preparing_at (or item creation time when the item was never moved to Preparing). Target: ${sla} minutes, configurable in Saved Reports & Preferences.`];

  if (entries.length === 0) {
    return {
      kpis, notes,
      charts: [{ key: 'prep_empty', type: 'line' as const, title: 'Preparation time', format: 'minutes' as const, categories: [], series: [], empty: 'No items have been marked ready with timestamps in this period yet.' }],
      tables: [makeTable('prep_empty', [{ key: 'label', label: 'Station', strong: true }], [], { title: 'Preparation time by station' })],
    };
  }

  const group = (keyOf: (e: PrepEntry) => string, labelOf: (e: PrepEntry) => string) => {
    const map = new Map<string, { label: string; items: number; total: number; max: number; onTime: number }>();
    for (const e of entries) {
      const k = keyOf(e);
      const cur = map.get(k) ?? { label: labelOf(e), items: 0, total: 0, max: 0, onTime: 0 };
      cur.items += 1; cur.total += e.prep; cur.max = Math.max(cur.max, e.prep); if (e.onTime) cur.onTime += 1;
      map.set(k, cur);
    }
    return [...map.entries()].map(([key, v]) => ({
      key, label: v.label, items: v.items, avg: round2(v.total / v.items), slowest: round2(v.max),
      onTimeRate: v.items > 0 ? round2((v.onTime / v.items) * 100) : 0, late: v.items - v.onTime,
    }));
  };

  if (b.mode === 'summary' || b.mode === 'sla') {
    const dates = enumerateDates(ctx.from, ctx.to);
    const byDay = dates.map((d) => {
      const list = entries.filter((e) => e.date === d);
      return { date: d, items: list.length, avg: list.length ? round2(list.reduce((s, e) => s + e.prep, 0) / list.length) : 0, onTime: list.length ? round2((list.filter((e) => e.onTime).length / list.length) * 100) : 0 };
    });
    const stations = group((e) => e.station, (e) => e.station).sort((a, c) => c.avg - a.avg);
    const charts: ChartSpec[] = [
      {
        key: 'prep_trend', type: 'line', title: 'Average preparation time by day', format: 'minutes',
        categories: dates.map(shortDate), categoryValues: dates,
        series: [
          { name: 'Avg prep time', values: byDay.map((d) => d.avg), color: 'violet' },
          { name: `Target (${sla} min)`, values: dates.map(() => sla), color: 'slate' },
        ],
        empty: 'No items marked ready in this period.',
      },
    ];
    if (b.mode === 'sla') {
      const within = entries.filter((e) => e.onTime).length;
      charts.unshift({
        key: 'sla_donut', type: 'donut', title: `Items ready within ${sla} minutes`, format: 'number',
        categories: ['Within target', 'Late'], categoryValues: ['ok', 'late'],
        series: [{ name: 'Items', values: [within, entries.length - within], color: 'violet' }],
      });
    } else {
      charts.push({
        key: 'prep_station', type: 'hbar', title: 'Average preparation time by station', format: 'minutes',
        categories: stations.map((s) => s.label), series: [{ name: 'Avg prep time', values: stations.map((s) => s.avg), color: 'violet' }],
        empty: 'No items marked ready in this period.',
      });
    }
    const stationTable = makeTable('prep_station', [
      { key: 'label', label: 'Station', strong: true }, { key: 'items', label: 'Items ready', format: 'number', align: 'right' },
      { key: 'avg', label: 'Avg prep', format: 'minutes', align: 'right' }, { key: 'slowest', label: 'Slowest', format: 'minutes', align: 'right' },
      { key: 'onTimeRate', label: 'Within target', format: 'percent', align: 'right' }, { key: 'late', label: 'Late items', format: 'number', align: 'right' },
    ], stations, { title: 'Preparation time by station', defaultSort: { key: 'avg', dir: 'desc' } });
    return { kpis, charts, tables: [stationTable], notes };
  }

  if (b.mode === 'item') {
    const items = group((e) => e.item.menu_item_id ?? `name:${e.name}`, (e) => e.name).sort((a, c) => c.avg - a.avg);
    const chart: ChartSpec = {
      key: 'prep_item', type: 'hbar', title: 'Slowest items by average preparation time', format: 'minutes',
      categories: items.slice(0, 15).map((i) => i.label), series: [{ name: 'Avg prep time', values: items.slice(0, 15).map((i) => i.avg), color: 'violet' }],
      empty: 'No items marked ready in this period.',
    };
    const table = makeTable('prep_item', [
      { key: 'label', label: 'Menu item', strong: true }, { key: 'items', label: 'Times prepared', format: 'number', align: 'right' },
      { key: 'avg', label: 'Avg prep', format: 'minutes', align: 'right' }, { key: 'slowest', label: 'Slowest', format: 'minutes', align: 'right' },
      { key: 'onTimeRate', label: 'Within target', format: 'percent', align: 'right' },
    ], items, { title: 'Preparation time by item', defaultSort: { key: 'avg', dir: 'desc' } });
    return { kpis, charts: [chart], tables: [table], notes };
  }

  if (b.mode === 'hour') {
    const hours = Array.from({ length: 24 }, (_, h) => {
      const list = entries.filter((e) => e.hour === h);
      return { hour: h, items: list.length, avg: list.length ? round2(list.reduce((s, e) => s + e.prep, 0) / list.length) : 0, late: list.filter((e) => !e.onTime).length };
    });
    const chart: ChartSpec = {
      key: 'prep_hour', type: 'bar', title: 'Average preparation time by hour of day', format: 'minutes',
      categories: hours.map((h) => hourLabel(h.hour)), series: [{ name: 'Avg prep time', values: hours.map((h) => h.avg), color: 'violet' }],
      empty: 'No items marked ready in this period.',
    };
    const table = makeTable('prep_hour', [
      { key: 'label', label: 'Hour', strong: true }, { key: 'items', label: 'Items ready', format: 'number', align: 'right' },
      { key: 'avg', label: 'Avg prep', format: 'minutes', align: 'right' }, { key: 'late', label: 'Late items', format: 'number', align: 'right' },
    ], hours.map((h) => ({ label: hourLabel(h.hour), items: h.items, avg: h.avg, late: h.late })), { title: 'Preparation time by hour' });
    return { kpis, charts: [chart], tables: [table], notes };
  }

  // delayed
  const late = entries.filter((e) => e.prep > sla).sort((a, c) => c.prep - a.prep);
  const byStation = new Map<string, number>();
  for (const e of late) byStation.set(e.station, (byStation.get(e.station) ?? 0) + 1);
  const stationRows = [...byStation.entries()].sort((a, c) => c[1] - a[1]);
  const chart: ChartSpec = {
    key: 'prep_late', type: 'bar', title: `Items taking longer than ${sla} minutes`, format: 'number',
    categories: stationRows.map(([s]) => s), series: [{ name: 'Late items', values: stationRows.map(([, v]) => v), color: 'rose' }],
    empty: `No item took longer than ${sla} minutes to prepare in this period.`,
  };
  const rows: Row[] = late.slice(0, 1000).map((e) => ({
    invoice: e.fact.order.invoice_no ?? '-', date: e.date, item: e.name, station: e.station, kotNo: e.kotNo,
    prep: e.prep, target: sla, staff: e.fact.staffName,
  }));
  const table = makeTable('prep_late', [
    { key: 'invoice', label: 'Invoice', strong: true }, { key: 'date', label: 'Date' }, { key: 'item', label: 'Item' },
    { key: 'station', label: 'Station' }, { key: 'kotNo', label: 'KOT', format: 'number', align: 'right' },
    { key: 'prep', label: 'Prep time', format: 'minutes', align: 'right' }, { key: 'target', label: 'Target', format: 'minutes', align: 'right' },
    { key: 'staff', label: 'Staff login', optional: true, hideOnMobile: true },
  ], rows, { title: 'Delayed items', defaultSort: { key: 'prep', dir: 'desc' }, totals: { prep: round2(late.reduce((s, e) => s + e.prep, 0)) } });
  return { kpis, charts: [chart], tables: [table], notes };
}

// =============================================================================================
// Kitchen operations (available without timestamps)
// =============================================================================================

type Kot = {
  key: string; fact: Fact; kotNo: number; station: string; qty: number; lines: number; createdAt: string;
  status: 'New' | 'Preparing' | 'Ready' | 'Served' | 'Mixed' | 'Cancelled'; open: boolean; ageMin: number | null;
  statusText: string; date: string;
};

function buildKots(facts: Fact[], nowMs: number): Kot[] {
  const out: Kot[] = [];
  for (const fact of facts) {
    const groups = new Map<number, DsItem[]>();
    for (const it of fact.order.items) {
      const list = groups.get(it.kot_no) ?? [];
      list.push(it);
      groups.set(it.kot_no, list);
    }
    for (const [kotNo, list] of groups) {
      const nonCancelled = list.filter((i) => i.status !== 'cancelled');
      const stale = nonCancelled.length === 0;
      const created = list.reduce((min, i) => (i.created_at && i.created_at < min ? i.created_at : min), list[0]?.created_at ?? fact.order.created_at);
      const stations = [...new Set(list.map((i) => i.station))];
      const statuses = new Set(nonCancelled.map((i) => i.status));
      let status: Kot['status'] = 'Served';
      if (stale) status = 'Cancelled';
      else if (statuses.has('new')) status = 'New';
      else if (statuses.has('preparing')) status = 'Preparing';
      else if (statuses.has('ready')) status = 'Ready';
      else if (nonCancelled.every((i) => i.status === 'served')) status = 'Served';
      else status = 'Mixed';
      const ageMin = fact.open ? round2(Math.max(0, (nowMs - new Date(created).getTime()) / 60000)) : null;
      out.push({
        key: `${fact.order.id}:${kotNo}`, fact, kotNo, station: stations.join(' + ') || 'Kitchen',
        qty: list.reduce((s, i) => s + num(i.qty), 0), lines: list.length, createdAt: created,
        status, open: fact.open, ageMin, statusText: list.map((i) => `${i.name} ×${i.qty}`).join(', '),
        date: fact.businessDate ?? '',
      });
    }
  }
  return out;
}

const LIVE_KPI_KEYS: KpiKey[] = ['openOrders', 'uncollected', 'orders', 'net'];
const OPS_KPI_KEYS: KpiKey[] = ['orders', 'itemsSold', 'avgCycle', 'cancellationAmount', 'net'];

export function kitchenOpsBuilder(ctx: ReportContext, b: KitchenOpsB) {
  const tz = ctx.tz;
  const dedupe = new Map<string, Fact>();
  for (const f of [...ctx.current.all, ...ctx.liveOpen]) dedupe.set(f.order.id, f);
  const allFacts = [...dedupe.values()];
  const kots = buildKots(allFacts, ctx.nowMs);
  const paid = ctx.current.paid;
  const nowTime = (iso: string) => {
    try { return new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: tz }); } catch { return ''; }
  };

  if (b.mode === 'kot_summary') {
    const dates = enumerateDates(ctx.from, ctx.to);
    const counts = new Map<string, number>();
    for (const k of kots) if (k.date) counts.set(k.date, (counts.get(k.date) ?? 0) + 1);
    const chart: ChartSpec = {
      key: 'kot_day', type: 'bar', title: 'Kitchen tickets per day', format: 'number',
      categories: dates.map(shortDate), categoryValues: dates,
      series: [{ name: 'KOTs', values: dates.map((d) => counts.get(d) ?? 0), color: 'violet' }],
      drill: { reportId: 'complete-order-register', param: 'date' },
      empty: 'No kitchen tickets in this period.',
    };
    const rows: Row[] = [...kots].sort((a, c) => c.createdAt.localeCompare(a.createdAt)).map((k) => ({
      date: k.date || 'Older open', time: nowTime(k.createdAt), orderNo: `#${k.fact.order.order_no}`, kotNo: k.kotNo,
      type: ORDER_TYPE_LABEL[k.fact.order.order_type] ?? k.fact.order.order_type, station: k.station, lines: k.lines, qty: k.qty,
      status: k.status, age: k.ageMin === null ? '—' : k.ageMin, bill: ORDER_STATUS_LABEL[k.fact.order.status] ?? k.fact.order.status,
      items: k.statusText,
    }));
    const table = makeTable('kot_summary', [
      { key: 'date', label: 'Business date', strong: true }, { key: 'time', label: 'Sent' }, { key: 'orderNo', label: 'Order' },
      { key: 'kotNo', label: 'KOT', format: 'number', align: 'right' }, { key: 'type', label: 'Type', optional: true, hideOnMobile: true },
      { key: 'station', label: 'Station' }, { key: 'lines', label: 'Lines', format: 'number', align: 'right' },
      { key: 'qty', label: 'Qty', format: 'number', align: 'right' }, { key: 'status', label: 'Kitchen status' },
      { key: 'age', label: 'Age (min)', format: 'minutes', align: 'right' }, { key: 'bill', label: 'Bill status', optional: true, hideOnMobile: true },
      { key: 'items', label: 'Items', optional: true, hideOnMobile: true },
    ], rows, { title: 'Kitchen order tickets', totals: { lines: kots.reduce((s, k) => s + k.lines, 0), qty: kots.reduce((s, k) => s + k.qty, 0) }, searchPlaceholder: 'Search order, item, station…' });
    return { kpis: kpisFor(ctx, OPS_KPI_KEYS), charts: [chart], tables: [table], notes: ['A ticket (KOT) is one send to the kitchen. Adding items to an open order creates a new KOT number. Open tickets are live, including tickets older than the selected period.'] };
  }

  if (b.mode === 'kot_station') {
    const map = new Map<string, { kots: number; orders: Set<string>; lines: number; qty: number; open: number; oldest: number }>();
    for (const k of kots) {
      const cur = map.get(k.station) ?? { kots: 0, orders: new Set<string>(), lines: 0, qty: 0, open: 0, oldest: 0 };
      cur.kots += 1; cur.orders.add(k.fact.order.id); cur.lines += k.lines; cur.qty += k.qty;
      if (k.open && k.status !== 'Served' && k.status !== 'Cancelled') { cur.open += 1; cur.oldest = Math.max(cur.oldest, k.ageMin ?? 0); }
      map.set(k.station, cur);
    }
    const rows: Row[] = [...map.entries()].map(([station, v]) => ({ station, kots: v.kots, orders: v.orders.size, lines: v.lines, qty: v.qty, open: v.open, oldest: round2(v.oldest) })).sort((a, c) => num(c.kots) - num(a.kots));
    const chart: ChartSpec = {
      key: 'kot_station', type: 'hbar', title: 'Kitchen tickets by station', format: 'number',
      categories: rows.map((r) => String(r.station)), series: [{ name: 'KOTs', values: rows.map((r) => num(r.kots)), color: 'violet' }],
      empty: 'No kitchen tickets in this period.',
    };
    const table = makeTable('kot_station', [
      { key: 'station', label: 'Station', strong: true }, { key: 'kots', label: 'KOTs', format: 'number', align: 'right' },
      { key: 'orders', label: 'Bills', format: 'number', align: 'right' }, { key: 'lines', label: 'Lines', format: 'number', align: 'right', optional: true },
      { key: 'qty', label: 'Qty', format: 'number', align: 'right' }, { key: 'open', label: 'Open tickets', format: 'number', align: 'right' },
      { key: 'oldest', label: 'Oldest open', format: 'minutes', align: 'right' },
    ], rows, { title: 'KOTs by station', totals: 'auto', defaultSort: { key: 'kots', dir: 'desc' } });
    return { kpis: kpisFor(ctx, OPS_KPI_KEYS), charts: [chart], tables: [table] };
  }

  if (b.mode === 'station_workload') {
    const live = new Map<string, { new: number; preparing: number; ready: number; oldest: number }>();
    for (const f of ctx.liveOpen) {
      for (const it of f.items) {
        const cur = live.get(it.station) ?? { new: 0, preparing: 0, ready: 0, oldest: 0 };
        if (it.status === 'new') cur.new += 1;
        else if (it.status === 'preparing') cur.preparing += 1;
        else if (it.status === 'ready') cur.ready += 1;
        if (it.status === 'new' || it.status === 'preparing') {
          cur.oldest = Math.max(cur.oldest, (ctx.nowMs - new Date(it.created_at).getTime()) / 60000);
        }
        live.set(it.station, cur);
      }
    }
    const periodByStation = new Map<string, { finished: number; revenue: number }>();
    for (const f of paid) {
      for (const it of f.items) {
        const cur = periodByStation.get(it.station) ?? { finished: 0, revenue: 0 };
        if (it.status === 'ready' || it.status === 'served') cur.finished += 1;
        cur.revenue += (num(it.unit_price) + num(it.modifier_total)) * num(it.qty);
        periodByStation.set(it.station, cur);
      }
    }
    const stations = [...new Set([...live.keys(), ...periodByStation.keys()])].sort();
    const rows: Row[] = stations.map((s) => {
      const l = live.get(s) ?? { new: 0, preparing: 0, ready: 0, oldest: 0 };
      const p = periodByStation.get(s) ?? { finished: 0, revenue: 0 };
      return { station: s, waiting: l.new, preparing: l.preparing, ready: l.ready, pending: l.new + l.preparing, oldest: round2(l.oldest), finished: p.finished, revenue: round2(p.revenue) };
    }).sort((a, c) => num(c.pending) - num(a.pending) || num(c.revenue) - num(a.revenue));
    const chart: ChartSpec = {
      key: 'station_workload', type: 'stacked', title: 'Live station load (open tickets)', format: 'number',
      categories: rows.map((r) => String(r.station)),
      series: [
        { name: 'Waiting', values: rows.map((r) => num(r.waiting)), color: 'rose' },
        { name: 'Preparing', values: rows.map((r) => num(r.preparing)), color: 'amber' },
        { name: 'Ready to serve', values: rows.map((r) => num(r.ready)), color: 'emerald' },
      ],
      empty: 'No open kitchen items right now.',
    };
    const table = makeTable('station_workload', [
      { key: 'station', label: 'Station', strong: true }, { key: 'waiting', label: 'Waiting', format: 'number', align: 'right' },
      { key: 'preparing', label: 'Preparing', format: 'number', align: 'right' }, { key: 'ready', label: 'Ready', format: 'number', align: 'right' },
      { key: 'oldest', label: 'Oldest waiting', format: 'minutes', align: 'right' },
      { key: 'finished', label: 'Items finished in period', format: 'number', align: 'right' },
      { key: 'revenue', label: 'Revenue in period', format: 'currency', align: 'right' },
    ], rows, { title: 'Station workload', defaultSort: { key: 'pending', dir: 'desc' }, totals: { waiting: rows.reduce((s, r) => s + num(r.waiting), 0), preparing: rows.reduce((s, r) => s + num(r.preparing), 0), ready: rows.reduce((s, r) => s + num(r.ready), 0), revenue: round2(rows.reduce((s, r) => s + num(r.revenue), 0)) } });
    return { kpis: kpisFor(ctx, LIVE_KPI_KEYS), charts: [chart], tables: [table], notes: ['Waiting / Preparing / Ready are live counts across all open tickets. "Items finished" counts items marked ready or served on settled bills in the selected period.'] };
  }

  if (b.mode === 'pending_ageing') {
    const buckets = [
      { label: '0–5 min', min: 0, max: 5 }, { label: '5–15 min', min: 5, max: 15 }, { label: '15–30 min', min: 15, max: 30 },
      { label: '30–60 min', min: 30, max: 60 }, { label: '60+ min', min: 60, max: Infinity },
    ];
    const ticketMap = new Map<string, { fact: Fact; kotNo: number; station: string; statuses: Set<string>; lines: number; qty: number; oldest: string; age: number }>();
    for (const f of ctx.liveOpen) {
      for (const it of f.items) {
        if (it.status !== 'new' && it.status !== 'preparing') continue;
        const key = `${f.order.id}:${it.kot_no}`;
        const cur = ticketMap.get(key) ?? { fact: f, kotNo: it.kot_no, station: it.station, statuses: new Set<string>(), lines: 0, qty: 0, oldest: it.created_at, age: 0 };
        cur.station = cur.station === it.station ? cur.station : [...new Set([...cur.station.split(' + '), it.station])].join(' + ');
        cur.statuses.add(it.status); cur.lines += 1; cur.qty += num(it.qty);
        if (it.created_at < cur.oldest) cur.oldest = it.created_at;
        cur.age = Math.max(0, (ctx.nowMs - new Date(cur.oldest).getTime()) / 60000);
        ticketMap.set(key, cur);
      }
    }
    const tickets = [...ticketMap.values()].sort((a, c) => c.age - a.age);
    const bucketCounts = buckets.map((bk) => tickets.filter((t) => t.age >= bk.min && t.age < bk.max).length);
    const chart: ChartSpec = {
      key: 'ageing', type: 'bar', title: 'Pending tickets by age', format: 'number',
      categories: buckets.map((bk) => bk.label), series: [{ name: 'Pending tickets', values: bucketCounts, color: 'rose' }],
      empty: 'No kitchen items are waiting right now.',
    };
    const rows: Row[] = tickets.map((t) => ({
      orderNo: `#${t.fact.order.order_no}`, kotNo: t.kotNo, station: t.station, status: [...t.statuses].map((s) => s === 'new' ? 'New' : 'Preparing').join(' + '),
      lines: t.lines, qty: t.qty, opened: nowTime(t.oldest), age: round2(t.age), staff: t.fact.staffName,
    }));
    const table = makeTable('ageing', [
      { key: 'orderNo', label: 'Order', strong: true }, { key: 'kotNo', label: 'KOT', format: 'number', align: 'right' },
      { key: 'station', label: 'Station' }, { key: 'status', label: 'Status' }, { key: 'lines', label: 'Lines', format: 'number', align: 'right' },
      { key: 'qty', label: 'Qty', format: 'number', align: 'right' }, { key: 'opened', label: 'Sent at' },
      { key: 'age', label: 'Age', format: 'minutes', align: 'right' }, { key: 'staff', label: 'Staff login', optional: true, hideOnMobile: true },
    ], rows, { title: 'Pending tickets by age (live)', defaultSort: { key: 'age', dir: 'desc' }, totals: { lines: tickets.reduce((s, t) => s + t.lines, 0), qty: tickets.reduce((s, t) => s + t.qty, 0) } });
    return { kpis: kpisFor(ctx, LIVE_KPI_KEYS), charts: [chart], tables: [table], notes: ['Lists open items in New or Preparing, grouped by kitchen ticket and sorted by how long they have been waiting. Items marked Ready are waiting for service, not for the kitchen.'] };
  }

  if (b.mode === 'kot_status') {
    const statuses = ['new', 'preparing', 'ready', 'served'] as const;
    const labels = ['New', 'Preparing', 'Ready', 'Served'];
    const map = new Map<string, Record<string, number>>();
    for (const it of ctx.liveOpen.flatMap((f) => f.items)) {
      if (it.status === 'cancelled') continue;
      const cur = map.get(it.station) ?? { new: 0, preparing: 0, ready: 0, served: 0 };
      cur[it.status] = (cur[it.status] ?? 0) + 1;
      map.set(it.station, cur);
    }
    const rows: Row[] = [...map.entries()].map(([station, v]) => ({ station, ...v, total: statuses.reduce((s, k) => s + (v[k] ?? 0), 0) })).sort((a, c) => num(c.total) - num(a.total));
    const chart: ChartSpec = {
      key: 'kot_status', type: 'stacked', title: 'Live kitchen items by status', format: 'number',
      categories: rows.map((r) => String(r.station)),
      series: statuses.map((s, i) => ({ name: labels[i], values: rows.map((r) => num(r[s])), color: (['rose', 'amber', 'emerald', 'slate'] as ColorKey[])[i] })),
      empty: 'No items are open in the kitchen right now.',
    };
    const table = makeTable('kot_status', [
      { key: 'station', label: 'Station', strong: true },
      ...statuses.map((s, i) => ({ key: s, label: labels[i], format: 'number' as const, align: 'right' as const })),
      { key: 'total', label: 'Total open', format: 'number' as const, align: 'right' as const },
    ], rows, { title: 'Items by kitchen status (live)', totals: 'auto', defaultSort: { key: 'total', dir: 'desc' } });
    return { kpis: kpisFor(ctx, LIVE_KPI_KEYS), charts: [chart], tables: [table] };
  }

  if (b.mode === 'throughput') {
    const dates = enumerateDates(ctx.from, ctx.to);
    const idx = new Map(dates.map((d, i) => [d, i]));
    const bills = new Array(dates.length).fill(0);
    const dishes = new Array(dates.length).fill(0);
    const items = new Array(dates.length).fill(0);
    const kotSets: Set<string>[] = dates.map(() => new Set<string>());
    for (const f of paid) {
      if (!f.businessDate) continue;
      const i = idx.get(f.businessDate);
      if (i === undefined) continue;
      bills[i] += 1;
      items[i] += f.itemQty;
      for (const it of f.order.items) {
        if (it.status === 'cancelled') continue;
        kotSets[i].add(`${f.order.id}:${it.kot_no}`);
        if (it.status === 'ready' || it.status === 'served') dishes[i] += 1;
      }
    }
    const chart: ChartSpec = {
      key: 'throughput', type: 'line', title: 'Kitchen throughput by day', format: 'number',
      categories: dates.map(shortDate), categoryValues: dates,
      series: [
        { name: 'Dishes finished', values: dishes, color: 'violet' },
        { name: 'Bills settled', values: bills, color: 'slate' },
      ],
      drill: { reportId: 'complete-order-register', param: 'date' },
      empty: 'No settled bills in this period.',
    };
    const rows: Row[] = dates.map((d, i) => ({
      date: shortDate(d), kots: kotSets[i].size, dishes: dishes[i], items: items[i], bills: bills[i],
      avgItems: bills[i] > 0 ? round2(items[i] / bills[i]) : 0,
    }));
    const table = makeTable('throughput', [
      { key: 'date', label: 'Date', strong: true }, { key: 'kots', label: 'KOTs', format: 'number', align: 'right' },
      { key: 'dishes', label: 'Dishes finished', format: 'number', align: 'right' }, { key: 'items', label: 'Items sold', format: 'number', align: 'right' },
      { key: 'bills', label: 'Bills settled', format: 'number', align: 'right' }, { key: 'avgItems', label: 'Avg items/bill', format: 'decimal', align: 'right' },
    ], rows, { title: 'Kitchen throughput by day', totals: 'auto' });
    return { kpis: kpisFor(ctx, ['orders', 'itemsSold', 'avgCycle', 'net']), charts: [chart], tables: [table], notes: ['A dish counts as finished when its kitchen status reached Ready or Served on a settled bill. Preparation-time reports need kitchen timestamps (see Average Food Preparation Time).'] };
  }

  // orders_per_hour
  const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, bills: 0, dishes: 0, items: 0 }));
  for (const f of paid) {
    const h = hours[f.hour];
    if (!h) continue;
    h.bills += 1; h.items += f.itemQty;
    for (const it of f.order.items) if (it.status !== 'cancelled' && (it.status === 'ready' || it.status === 'served')) h.dishes += 1;
  }
  const chart: ChartSpec = {
    key: 'orders_hour', type: 'bar', title: 'Bills settled by hour of day', format: 'number',
    categories: hours.map((h) => hourLabel(h.hour)),
    series: [
      { name: 'Bills settled', values: hours.map((h) => h.bills), color: 'violet' },
      { name: 'Dishes finished', values: hours.map((h) => h.dishes), color: 'sky' },
    ],
    empty: 'No settled bills in this period.',
  };
  const table = makeTable('orders_hour', [
    { key: 'label', label: 'Hour', strong: true }, { key: 'bills', label: 'Bills settled', format: 'number', align: 'right' },
    { key: 'dishes', label: 'Dishes finished', format: 'number', align: 'right' }, { key: 'items', label: 'Items sold', format: 'number', align: 'right' },
  ], hours.map((h) => ({ label: hourLabel(h.hour), bills: h.bills, dishes: h.dishes, items: h.items })), { title: 'Completed orders and dishes by hour', totals: 'auto' });
  return { kpis: kpisFor(ctx, ['orders', 'itemsSold', 'avgCycle', 'net']), charts: [chart], tables: [table] };
}

// =============================================================================================
// Customer analytics
// =============================================================================================

type CustAgg = { key: string; name: string; phone: string | null; orders: number; net: number; items: number; dates: string[]; isNew: boolean; identified: boolean };

function customerAggregates(ctx: ReportContext): CustAgg[] {
  const map = new Map<string, CustAgg>();
  for (const f of ctx.current.paid) {
    if (!f.customerKey) continue;
    const record = f.order.customer_id ? ctx.dataset.customers[f.order.customer_id] : undefined;
    const createdDate = record ? businessDate(record.created_at, ctx.tz, ctx.closeMinutes) : null;
    const isNew = !!(record && createdDate && createdDate >= ctx.from && createdDate <= ctx.to);
    const cur = map.get(f.customerKey) ?? {
      key: f.customerKey, name: record?.name ?? f.customerName ?? 'Customer', phone: record?.phone ?? f.order.customer_phone ?? null,
      orders: 0, net: 0, items: 0, dates: [], isNew: false, identified: true,
    };
    cur.orders += 1; cur.net += f.net; cur.items += f.itemQty;
    if (f.businessDate) cur.dates.push(f.businessDate);
    if (isNew) cur.isNew = true;
    map.set(f.customerKey, cur);
  }
  return [...map.values()];
}

const CUST_KPI_KEYS: KpiKey[] = ['orders', 'net', 'aov', 'uniqueItems'];

export function customersBuilder(ctx: ReportContext, b: CustomersB) {
  const agg = customerAggregates(ctx);

  if (b.mode === 'new_vs_repeat') {
    const newC = agg.filter((c) => c.isNew);
    const repC = agg.filter((c) => !c.isNew);
    const walkIn = ctx.current.paid.filter((f) => !f.customerKey);
    const rows: Row[] = [
      { key: 'new', segment: 'New customers', customers: newC.length, bills: newC.reduce((s, c) => s + c.orders, 0), net: round2(newC.reduce((s, c) => s + c.net, 0)) },
      { key: 'repeat', segment: 'Repeat customers', customers: repC.length, bills: repC.reduce((s, c) => s + c.orders, 0), net: round2(repC.reduce((s, c) => s + c.net, 0)) },
      { key: 'walkin', segment: 'Walk-in / unidentified', customers: 0, bills: walkIn.length, net: round2(walkIn.reduce((s, f) => s + f.net, 0)) },
    ].map((r) => ({ ...r, aov: num(r.bills) > 0 ? round2(num(r.net) / num(r.bills)) : 0 }));
    const chart: ChartSpec = {
      key: 'new_repeat', type: 'donut', title: 'Settled bills by customer segment', format: 'number',
      categories: rows.map((r) => String(r.segment)), categoryValues: rows.map((r) => String(r.key)),
      series: [{ name: 'Bills', values: rows.map((r) => num(r.bills)), color: 'violet' }],
      empty: 'No settled bills in this period.',
    };
    const table = makeTable('new_repeat', [
      { key: 'segment', label: 'Segment', strong: true }, { key: 'customers', label: 'Customers', format: 'number', align: 'right' },
      { key: 'bills', label: 'Bills', format: 'number', align: 'right' }, { key: 'net', label: 'Net sales', format: 'currency', align: 'right' },
      { key: 'aov', label: 'Avg bill', format: 'currency', align: 'right' },
    ], rows, { title: 'New vs repeat customers', totals: 'auto' });
    const kpis: Kpi[] = [
      customKpi('new_customers', 'New customers', 'number', newC.length, { help: 'Customer records created during the selected period that placed at least one bill.', higherIsBetter: true }),
      customKpi('repeat_customers', 'Repeat customers', 'number', repC.length, { help: 'Identified customers whose record already existed before the period and who placed at least one bill.', higherIsBetter: true }),
      ...kpisFor(ctx, ['orders', 'net', 'aov']),
    ];
    return { kpis, charts: [chart], tables: [table], notes: ['"New" means the customer record was created during the selected period (customers.created_at). Bills without a linked customer are grouped as walk-in / unidentified.'] };
  }

  if (b.mode === 'top' || b.mode === 'spending') {
    const sorted = [...agg].sort((a, c) => c.net - a.net);
    const limit = b.mode === 'top' ? 20 : sorted.length;
    const list = sorted.slice(0, limit);
    const rows: Row[] = list.map((c) => ({
      customer: c.name, phone: maskPhone(c.phone), bills: c.orders, items: c.items, net: round2(c.net),
      aov: c.orders > 0 ? round2(c.net / c.orders) : 0, last: c.dates.length ? shortDate([...c.dates].sort().slice(-1)[0]) : '—',
    }));
    const chart: ChartSpec = {
      key: 'top_customers', type: 'hbar', title: 'Top customers by net spend', format: 'currency',
      categories: list.slice(0, 8).map((c) => c.name), series: [{ name: 'Net spend', values: list.slice(0, 8).map((c) => round2(c.net)), color: 'violet' }],
      empty: 'No identified customers in this period.',
    };
    const table = makeTable('customers_spend', [
      { key: 'customer', label: 'Customer', strong: true }, { key: 'phone', label: 'Phone' },
      { key: 'bills', label: 'Bills', format: 'number', align: 'right' }, { key: 'items', label: 'Items', format: 'number', align: 'right', optional: true },
      { key: 'net', label: 'Net sales', format: 'currency', align: 'right' }, { key: 'aov', label: 'Avg bill', format: 'currency', align: 'right' },
      { key: 'last', label: 'Last order' },
    ], rows, { title: b.mode === 'top' ? 'Top 20 customers by spending' : 'Customer-wise spending', totals: 'auto', defaultSort: { key: 'net', dir: 'desc' }, searchPlaceholder: 'Search customer…' });
    return { kpis: kpisFor(ctx, CUST_KPI_KEYS), charts: [chart], tables: [table], notes: ['Phone numbers are masked here. Customer identity uses the customer attached to the bill or, when none is linked, the phone number entered on the order.'] };
  }

  if (b.mode === 'frequency') {
    const buckets = [
      { label: '1 bill', count: agg.filter((c) => c.orders === 1).length },
      { label: '2–3 bills', count: agg.filter((c) => c.orders >= 2 && c.orders <= 3).length },
      { label: '4–6 bills', count: agg.filter((c) => c.orders >= 4 && c.orders <= 6).length },
      { label: '7+ bills', count: agg.filter((c) => c.orders >= 7).length },
    ];
    const chart: ChartSpec = {
      key: 'visit_frequency', type: 'donut', title: 'Customers by number of visits', format: 'number',
      categories: buckets.map((bk) => bk.label), series: [{ name: 'Customers', values: buckets.map((bk) => bk.count), color: 'violet' }],
      empty: 'No identified customers in this period.',
    };
    const rows: Row[] = [...agg].sort((a, c) => c.orders - a.orders || c.net - a.net).map((c) => ({
      customer: c.name, bills: c.orders, net: round2(c.net), aov: c.orders > 0 ? round2(c.net / c.orders) : 0,
      first: c.dates.length ? shortDate([...c.dates].sort()[0]) : '—', last: c.dates.length ? shortDate([...c.dates].sort().slice(-1)[0]) : '—',
    }));
    const table = makeTable('visit_frequency', [
      { key: 'customer', label: 'Customer', strong: true }, { key: 'bills', label: 'Bills', format: 'number', align: 'right' },
      { key: 'net', label: 'Net sales', format: 'currency', align: 'right' }, { key: 'aov', label: 'Avg bill', format: 'currency', align: 'right' },
      { key: 'first', label: 'First order' }, { key: 'last', label: 'Last order' },
    ], rows, { title: 'Customer visit frequency', totals: 'auto', defaultSort: { key: 'bills', dir: 'desc' }, searchPlaceholder: 'Search customer…' });
    const repeatRate = agg.length ? round2((agg.filter((c) => c.orders >= 2).length / agg.length) * 100) : 0;
    const kpis: Kpi[] = [
      customKpi('identified', 'Identified customers', 'number', agg.length, { help: 'Customers linked to at least one settled bill in the period.' }),
      customKpi('repeat_rate', 'Repeat customer rate', 'percent', repeatRate, { help: 'Identified customers with 2 or more settled bills ÷ all identified customers.', higherIsBetter: true }),
      ...kpisFor(ctx, ['orders', 'net', 'aov']),
    ];
    return { kpis, charts: [chart], tables: [table] };
  }

  if (b.mode === 'retention') {
    if (!ctx.previous) return { unavailable: { dependency: 'Previous period', message: 'Retention needs the period before the selected range to compare against.' } };
    const prevMap = new Map<string, { name: string; net: number }>();
    for (const f of ctx.previous.paid) {
      if (!f.customerKey) continue;
      const cur = prevMap.get(f.customerKey) ?? { name: f.customerName ?? 'Customer', net: 0 };
      cur.net += f.net;
      prevMap.set(f.customerKey, cur);
    }
    const curMap = new Map(agg.map((c) => [c.key, c]));
    const retained = agg.filter((c) => prevMap.has(c.key));
    const fresh = agg.filter((c) => !prevMap.has(c.key));
    const lapsed = [...prevMap.entries()].filter(([k]) => !curMap.has(k)).map(([, v]) => v);
    const totalCurNet = agg.reduce((s, c) => s + c.net, 0);
    const rows: Row[] = [
      { key: 'retained', segment: 'Retained (ordered in both periods)', customers: retained.length, net: round2(retained.reduce((s, c) => s + c.net, 0)) },
      { key: 'new', segment: 'New in this period', customers: fresh.length, net: round2(fresh.reduce((s, c) => s + c.net, 0)) },
      { key: 'lapsed', segment: 'Lapsed (ordered previously, not now)', customers: lapsed.length, net: round2(lapsed.reduce((s, c) => s + c.net, 0)) },
    ].map((r) => ({ ...r, share: totalCurNet > 0 && r.key !== 'lapsed' ? round2((num(r.net) / totalCurNet) * 100) : 0 }));
    const retentionRate = prevMap.size > 0 ? round2((retained.length / prevMap.size) * 100) : 0;
    const chart: ChartSpec = {
      key: 'retention', type: 'hbar', title: 'Customers by retention segment', format: 'number',
      categories: rows.map((r) => String(r.segment)), series: [{ name: 'Customers', values: rows.map((r) => num(r.customers)), color: 'violet' }],
      empty: 'No identified customers in either period.',
    };
    const table = makeTable('retention', [
      { key: 'segment', label: 'Segment', strong: true }, { key: 'customers', label: 'Customers', format: 'number', align: 'right' },
      { key: 'net', label: 'Net sales (this period, or previous spend for lapsed)', format: 'currency', align: 'right' },
      { key: 'share', label: 'Share of this period', format: 'percent', align: 'right' },
    ], rows, { title: 'Customer retention', totals: { customers: rows.reduce((s, r) => s + num(r.customers), 0) } });
    const kpis: Kpi[] = [
      customKpi('retention_rate', 'Retention rate', 'percent', retentionRate, { help: 'Identified customers from the previous period who ordered again in this period ÷ identified customers in the previous period.', higherIsBetter: true }),
      customKpi('retained', 'Returning customers', 'number', retained.length, { help: 'Customers who ordered in both the previous period and this period.', higherIsBetter: true }),
      customKpi('new_in_period', 'New in this period', 'number', fresh.length, { help: 'Identified customers in this period who did not order in the previous period.', higherIsBetter: true }),
      customKpi('lapsed', 'Lapsed customers', 'number', lapsed.length, { help: 'Customers from the previous period who did not order in this period. Of those, ' + agg.filter((c) => !prevMap.has(c.key) && c.isNew).length + ' are truly new; the rest were absent last period too.', higherIsBetter: false }),
      ...kpisFor(ctx, ['orders', 'net']),
    ];
    return { kpis, charts: [chart], tables: [table], notes: ['Retention compares identified customers in the selected period with the immediately preceding period of the same length.'] };
  }

  if (b.mode === 'gap') {
    const rows0 = agg.filter((c) => c.orders >= 2).map((c) => {
      const dates = [...c.dates].sort();
      const gaps: number[] = [];
      for (let i = 1; i < dates.length; i += 1) {
        const a = Date.parse(`${dates[i - 1]}T00:00:00Z`);
        const b2 = Date.parse(`${dates[i]}T00:00:00Z`);
        gaps.push(Math.max(0, Math.round((b2 - a) / 86400000)));
      }
      return { customer: c.name, bills: c.orders, avgGap: gaps.length ? round2(gaps.reduce((s, g) => s + g, 0) / gaps.length) : 0, shortest: Math.min(...gaps), longest: Math.max(...gaps), last: shortDate(dates[dates.length - 1]), gaps };
    }).sort((a, c) => c.avgGap - a.avgGap);
    const allGaps = rows0.flatMap((r) => r.gaps);
    const overall = allGaps.length ? round2(allGaps.reduce((s, g) => s + g, 0) / allGaps.length) : 0;
    const chart: ChartSpec = {
      key: 'gap', type: 'hbar', title: 'Longest average gaps between visits', format: 'decimal',
      categories: rows0.slice(0, 10).map((r) => r.customer), series: [{ name: 'Avg days between bills', values: rows0.slice(0, 10).map((r) => r.avgGap), color: 'violet' }],
      empty: 'No customers with 2 or more bills in this period.',
    };
    const table = makeTable('gap', [
      { key: 'customer', label: 'Customer', strong: true }, { key: 'bills', label: 'Bills', format: 'number', align: 'right' },
      { key: 'avgGap', label: 'Avg days between', format: 'decimal', align: 'right' },
      { key: 'shortest', label: 'Shortest (days)', format: 'number', align: 'right', optional: true },
      { key: 'longest', label: 'Longest (days)', format: 'number', align: 'right', optional: true },
      { key: 'last', label: 'Last order' },
    ], rows0.map(({ gaps: _gaps, ...r }) => r), { title: 'Average time between orders', defaultSort: { key: 'avgGap', dir: 'desc' }, searchPlaceholder: 'Search customer…' });
    const kpis: Kpi[] = [
      customKpi('avg_gap', 'Average days between bills', 'decimal', overall, { help: 'Mean number of days between consecutive settled bills for customers with 2 or more bills.', higherIsBetter: false }),
      customKpi('returning', 'Customers with 2+ bills', 'number', rows0.length, { help: 'Identified customers who placed two or more settled bills in the period.' }),
      ...kpisFor(ctx, ['orders', 'net', 'aov']),
    ];
    return { kpis, charts: [chart], tables: [table], notes: ['Gaps are measured in calendar days between business dates of consecutive bills.'] };
  }

  // preferences
  const top = [...agg].sort((a, c) => c.orders - a.orders || c.net - a.net).slice(0, 15);
  const topKeys = new Set(top.map((c) => c.key));
  const itemByCustomer = new Map<string, Map<string, number>>();
  for (const f of ctx.current.paid) {
    if (!f.customerKey || !topKeys.has(f.customerKey)) continue;
    const map = itemByCustomer.get(f.customerKey) ?? new Map<string, number>();
    for (const it of f.items) map.set(it.name, (map.get(it.name) ?? 0) + it.qty);
    itemByCustomer.set(f.customerKey, map);
  }
  const rows: Row[] = top.map((c) => {
    const items = itemByCustomer.get(c.key);
    const fav = items ? [...items.entries()].sort((a, b2) => b2[1] - a[1])[0]?.[0] ?? '—' : '—';
    return { customer: c.name, bills: c.orders, favourite: fav, items: c.items, net: round2(c.net), avg: c.orders > 0 ? round2(c.net / c.orders) : 0 };
  });
  const favCounts = new Map<string, number>();
  for (const r of rows) favCounts.set(String(r.favourite), (favCounts.get(String(r.favourite)) ?? 0) + 1);
  const favRows = [...favCounts.entries()].sort((a, c) => c[1] - a[1]).slice(0, 8);
  const chart: ChartSpec = {
    key: 'preferences', type: 'hbar', title: 'Favourite items of top customers', format: 'number',
    categories: favRows.map(([name]) => name), series: [{ name: 'Customers', values: favRows.map(([, v]) => v), color: 'violet' }],
    empty: 'No identified customers in this period.',
  };
  const table = makeTable('preferences', [
    { key: 'customer', label: 'Customer', strong: true }, { key: 'bills', label: 'Bills', format: 'number', align: 'right' },
    { key: 'favourite', label: 'Favourite item' }, { key: 'items', label: 'Items', format: 'number', align: 'right', optional: true },
    { key: 'net', label: 'Net sales', format: 'currency', align: 'right' }, { key: 'avg', label: 'Avg bill', format: 'currency', align: 'right' },
  ], rows, { title: 'Top customers and their favourite items', totals: { bills: top.reduce((s, c) => s + c.orders, 0), net: round2(top.reduce((s, c) => s + c.net, 0)) } });
  return { kpis: kpisFor(ctx, CUST_KPI_KEYS), charts: [chart], tables: [table] };
}

// =============================================================================================
// Tax & accounting
// =============================================================================================

type GstRow = { rate: number; taxable: number; cgst: number; sgst: number; igst: number; tax: number; gross: number; orders: Set<string> };

function gstRows(ctx: ReportContext) {
  const map = new Map<number, GstRow>();
  for (const f of ctx.current.paid) {
    if (f.items.length === 0) continue;
    const lines = f.items.map((it) => ({ unitPrice: it.unit_price + it.modifier_total, quantity: it.qty, taxRate: it.tax_rate }));
    const orderType = f.order.order_type === 'delivery' ? 'delivery' : f.order.order_type === 'takeaway' ? 'takeaway' : 'dine_in';
    const res = calculateGst(lines, orderType, f.discount);
    for (const line of res.lines) {
      const cur = map.get(line.taxRate) ?? { rate: line.taxRate, taxable: 0, cgst: 0, sgst: 0, igst: 0, tax: 0, gross: 0, orders: new Set<string>() };
      cur.taxable = round2(cur.taxable + line.taxableValue);
      cur.cgst = round2(cur.cgst + line.cgst);
      cur.sgst = round2(cur.sgst + line.sgst);
      cur.igst = round2(cur.igst + line.igst);
      cur.tax = round2(cur.tax + line.tax);
      cur.gross = round2(cur.gross + line.gross);
      cur.orders.add(f.order.id);
      map.set(line.taxRate, cur);
    }
  }
  return [...map.values()].sort((a, c) => a.rate - c.rate);
}

export function taxBuilder(ctx: ReportContext, b: TaxB) {
  const tz = ctx.tz;
  const paid = ctx.current.paid;
  const kpis = kpisFor(ctx, ['gross', 'discount', 'net', 'tax', 'total', 'orders']);

  if (b.mode === 'summary' || b.mode === 'slab') {
    const gst = gstRows(ctx);
    const rows: Row[] = gst.map((g) => ({
      rate: `${g.rate}%`, taxable: g.taxable, cgst: g.cgst, sgst: g.sgst, igst: g.igst, tax: g.tax, gross: g.gross, orders: g.orders.size,
    }));
    if (b.mode === 'summary') {
      const chart: ChartSpec = {
        key: 'gst_summary', type: 'hbar', title: 'Tax by rate slab', format: 'currency',
        categories: rows.map((r) => String(r.rate)), series: [{ name: 'Tax', values: rows.map((r) => num(r.tax)), color: 'violet' }],
        empty: 'No settled bills in this period.',
      };
      const table = makeTable('gst_summary', [
        { key: 'rate', label: 'Tax rate', strong: true }, { key: 'taxable', label: 'Taxable value', format: 'currency', align: 'right' },
        { key: 'cgst', label: 'CGST', format: 'currency', align: 'right' }, { key: 'sgst', label: 'SGST', format: 'currency', align: 'right' },
        { key: 'igst', label: 'IGST', format: 'currency', align: 'right' }, { key: 'tax', label: 'Total tax', format: 'currency', align: 'right' },
        { key: 'gross', label: 'Gross value', format: 'currency', align: 'right' },
      ], rows, { title: 'GST summary', totals: 'auto' });
      return { kpis, charts: [chart], tables: [table], notes: ['Uses the app’s GST rules: bill discount is allocated across items, dine-in and takeaway split tax into CGST/SGST and delivery bills are treated as IGST.'] };
    }
    // slab
    const qtyByRate = new Map<number, number>();
    for (const f of paid) for (const it of f.items) qtyByRate.set(it.tax_rate, (qtyByRate.get(it.tax_rate) ?? 0) + it.qty);
    const slabRows: Row[] = gst.map((g) => ({ rate: `${g.rate}%`, qty: qtyByRate.get(g.rate) ?? 0, taxable: g.taxable, tax: g.tax, gross: g.gross }));
    const chart: ChartSpec = {
      key: 'tax_slab', type: 'hbar', title: 'Taxable value by tax slab', format: 'currency',
      categories: slabRows.map((r) => String(r.rate)), series: [{ name: 'Taxable value', values: slabRows.map((r) => num(r.taxable)), color: 'violet' }],
      empty: 'No settled bills in this period.',
    };
    const table = makeTable('tax_slab', [
      { key: 'rate', label: 'Tax slab', strong: true }, { key: 'qty', label: 'Items qty', format: 'number', align: 'right' },
      { key: 'taxable', label: 'Taxable value', format: 'currency', align: 'right' }, { key: 'tax', label: 'Tax', format: 'currency', align: 'right' },
      { key: 'gross', label: 'Gross value', format: 'currency', align: 'right' },
    ], slabRows, { title: 'Tax slab-wise report', totals: 'auto' });
    return { kpis, charts: [chart], tables: [table] };
  }

  if (b.mode === 'invoice') {
    const facts = [...paid].sort((a, c) => (c.order.paid_at ?? '').localeCompare(a.order.paid_at ?? ''));
    const rows: Row[] = facts.map((f) => ({
      invoice: f.order.invoice_no ?? '-', date: f.businessDate ?? '', time: fmtTime(f.order.paid_at, tz),
      orderNo: `#${f.order.order_no}`, type: ORDER_TYPE_LABEL[f.order.order_type] ?? f.order.order_type,
      customer: f.customerName ?? '-', taxable: f.net, tax: f.tax, total: f.total,
      payment: f.order.payments.map((p) => PAYMENT_LABEL[p.method] ?? p.method).join(' + ') || '-', staff: f.staffName,
    }));
    const table = makeTable('invoice_register', [
      { key: 'invoice', label: 'Invoice no.', strong: true }, { key: 'date', label: 'Date' }, { key: 'time', label: 'Time' },
      { key: 'orderNo', label: 'Order' }, { key: 'type', label: 'Type', optional: true, hideOnMobile: true },
      { key: 'customer', label: 'Customer', optional: true, hideOnMobile: true },
      { key: 'taxable', label: 'Taxable value', format: 'currency', align: 'right' }, { key: 'tax', label: 'Tax', format: 'currency', align: 'right' },
      { key: 'total', label: 'Invoice total', format: 'currency', align: 'right' }, { key: 'payment', label: 'Payment' },
      { key: 'staff', label: 'Staff login', optional: true, hideOnMobile: true },
    ], rows, { title: 'Invoice register', totals: 'auto', searchPlaceholder: 'Search invoice, customer…' });
    return { kpis, charts: [], tables: [table], notes: ['Invoice numbers are assigned at settlement by the order engine; only settled bills have an invoice number.'] };
  }

  if (b.mode === 'day_end') {
    const dates = enumerateDates(ctx.from, ctx.to);
    const idx = new Map(dates.map((d, i) => [d, i]));
    const rows0 = dates.map((d) => ({
      date: d, bills: 0, gross: 0, discount: 0, net: 0, service: 0, tax: 0, roundOff: 0, total: 0, cancellations: 0,
      cash: 0, upi: 0, card: 0, other: 0, collected: 0,
    }));
    for (const f of ctx.current.all) {
      if (!f.businessDate) continue;
      const i = idx.get(f.businessDate);
      if (i === undefined) continue;
      const r = rows0[i];
      r.cancellations = round2(r.cancellations + f.cancelledValue);
      if (!f.paid) continue;
      r.bills += 1;
      r.gross = round2(r.gross + f.gross); r.discount = round2(r.discount + f.discount); r.net = round2(r.net + f.net);
      r.service = round2(r.service + f.service); r.tax = round2(r.tax + f.tax); r.roundOff = round2(r.roundOff + f.roundOff);
      r.total = round2(r.total + f.total);
      for (const p of f.order.payments) {
        const k = p.method === 'cash' ? 'cash' : p.method === 'upi' ? 'upi' : p.method === 'card' ? 'card' : 'other';
        r[k] = round2(r[k] + p.amount);
        r.collected = round2(r.collected + p.amount);
      }
    }
    const chart: ChartSpec = {
      key: 'day_end', type: 'stacked', title: 'Collections by payment method per day', format: 'currency',
      categories: dates.map(shortDate), categoryValues: dates,
      series: [
        { name: 'Cash', values: rows0.map((r) => r.cash), color: 'emerald' },
        { name: 'UPI', values: rows0.map((r) => r.upi), color: 'violet' },
        { name: 'Card', values: rows0.map((r) => r.card), color: 'sky' },
        { name: 'Other', values: rows0.map((r) => r.other), color: 'slate' },
      ],
      empty: 'No settled bills in this period.',
    };
    const rows: Row[] = rows0.map((r) => ({ ...r, date: shortDate(r.date), difference: round2(r.total - r.collected) }));
    const table = makeTable('day_end', [
      { key: 'date', label: 'Business date', strong: true }, { key: 'bills', label: 'Bills', format: 'number', align: 'right' },
      { key: 'gross', label: 'Gross', format: 'currency', align: 'right' }, { key: 'discount', label: 'Discounts', format: 'currency', align: 'right' },
      { key: 'net', label: 'Net sales', format: 'currency', align: 'right' }, { key: 'service', label: 'Service charge', format: 'currency', align: 'right', optional: true },
      { key: 'tax', label: 'Tax', format: 'currency', align: 'right' }, { key: 'roundOff', label: 'Round off', format: 'currency', align: 'right', optional: true },
      { key: 'total', label: 'Bill total', format: 'currency', align: 'right' }, { key: 'cancellations', label: 'Cancellations', format: 'currency', align: 'right', optional: true },
      { key: 'cash', label: 'Cash', format: 'currency', align: 'right' }, { key: 'upi', label: 'UPI', format: 'currency', align: 'right' },
      { key: 'card', label: 'Card', format: 'currency', align: 'right' }, { key: 'other', label: 'Other', format: 'currency', align: 'right', optional: true },
      { key: 'collected', label: 'Collected', format: 'currency', align: 'right' },
    ], rows, { title: 'Day-end closing', totals: 'auto' });
    return { kpis, charts: [chart], tables: [table], notes: ['A business day is counted using the restaurant timezone and the configured day-closing time. Cancellations are the value of voided items.'] };
  }

  if (b.mode === 'zero_rated') {
    const map = new Map<string, { label: string; sub: string; qty: number; gross: number; net: number; orders: Set<string> }>();
    for (const f of paid) {
      for (const it of f.items) {
        if (num(it.tax_rate) !== 0) continue;
        const menu = ctx.dataset.menu.find((m) => m.id === it.menu_item_id);
        const key = it.menu_item_id ?? `name:${it.name}`;
        const line = (it.unit_price + it.modifier_total) * it.qty;
        const cur = map.get(key) ?? { label: it.name, sub: menu?.category ?? 'Uncategorised', qty: 0, gross: 0, net: 0, orders: new Set<string>() };
        cur.qty += it.qty; cur.gross += line; cur.net += line; cur.orders.add(f.order.id);
        map.set(key, cur);
      }
    }
    const rows: Row[] = [...map.values()].map((v) => ({ label: v.label, sub: v.sub, qty: v.qty, gross: round2(v.gross), net: round2(v.net), orders: v.orders.size })).sort((a, c) => num(c.net) - num(a.net));
    const chart: ChartSpec = {
      key: 'zero_rated', type: 'hbar', title: 'Zero-tax item sales', format: 'currency',
      categories: rows.slice(0, 12).map((r) => String(r.label)), series: [{ name: 'Net sales', values: rows.slice(0, 12).map((r) => num(r.net)), color: 'violet' }],
      empty: 'No items with a 0% tax rate were sold in this period.',
    };
    const table = makeTable('zero_rated', [
      { key: 'label', label: 'Menu item', strong: true }, { key: 'sub', label: 'Category', optional: true, hideOnMobile: true },
      { key: 'qty', label: 'Qty', format: 'number', align: 'right' }, { key: 'gross', label: 'Gross', format: 'currency', align: 'right' },
      { key: 'net', label: 'Net sales', format: 'currency', align: 'right' }, { key: 'orders', label: 'Bills', format: 'number', align: 'right' },
    ], rows, { title: 'Items billed at 0% tax', totals: 'auto' });
    return { kpis, charts: [chart], tables: [table], notes: ['Items with a 0% tax rate are listed together. The schema does not distinguish tax-exempt from zero-rated supplies.'] };
  }

  // reconcile
  const dates = enumerateDates(ctx.from, ctx.to);
  const idx = new Map(dates.map((d, i) => [d, i]));
  const settled = new Array(dates.length).fill(0);
  const collected = new Array(dates.length).fill(0);
  const exceptions: Row[] = [];
  for (const f of paid) {
    if (!f.businessDate) continue;
    const i = idx.get(f.businessDate);
    if (i !== undefined) {
      settled[i] = round2(settled[i] + f.total);
      collected[i] = round2(collected[i] + f.order.payments.reduce((s, p) => s + p.amount, 0));
    }
    const pSum = round2(f.order.payments.reduce((s, p) => s + p.amount, 0));
    const payDates = new Set(f.order.payments.map((p) => businessDate(p.created_at, tz, ctx.closeMinutes)));
    const dateMismatch = [...payDates].some((d) => d && f.businessDate && d !== f.businessDate);
    if (Math.abs(pSum - f.order.total) > 0.02 || dateMismatch) {
      exceptions.push({
        invoice: f.order.invoice_no ?? '-', date: f.businessDate ?? '', billTotal: f.order.total, collected: pSum,
        difference: round2(pSum - f.order.total), paymentDate: [...payDates].filter(Boolean).join(', ') || '-',
        detail: f.order.payments.map((p) => `${PAYMENT_LABEL[p.method] ?? p.method} ${round2(p.amount)}`).join(' · ') || 'No payment lines', staff: f.staffName,
      });
    }
  }
  const chart: ChartSpec = {
    key: 'reconcile_trend', type: 'line', title: 'Settled bills vs collections by day', format: 'currency',
    categories: dates.map(shortDate), categoryValues: dates,
    series: [
      { name: 'Bills settled', values: settled, color: 'slate' },
      { name: 'Collected', values: collected, color: 'violet' },
    ],
    empty: 'No settled bills in this period.',
  };
  const dayRows: Row[] = dates.map((d, i) => ({ date: shortDate(d), settled: settled[i], collected: collected[i], difference: round2(settled[i] - collected[i]) }));
  const tables: TableSpec[] = [
    makeTable('reconcile_days', [
      { key: 'date', label: 'Date', strong: true }, { key: 'settled', label: 'Bills settled', format: 'currency', align: 'right' },
      { key: 'collected', label: 'Collected', format: 'currency', align: 'right' }, { key: 'difference', label: 'Difference', format: 'currency', align: 'right' },
    ], dayRows, { title: 'Daily reconciliation', totals: 'auto' }),
    makeTable('reconcile_exceptions', [
      { key: 'invoice', label: 'Invoice', strong: true }, { key: 'date', label: 'Bill date' }, { key: 'paymentDate', label: 'Payment date' },
      { key: 'billTotal', label: 'Bill total', format: 'currency', align: 'right' }, { key: 'collected', label: 'Payments recorded', format: 'currency', align: 'right' },
      { key: 'difference', label: 'Difference', format: 'currency', align: 'right' }, { key: 'detail', label: 'Payment lines' },
      { key: 'staff', label: 'Staff login', optional: true, hideOnMobile: true },
    ], exceptions, { title: 'Reconciliation exceptions', totals: 'auto' }),
  ];
  const reconcileKpis: Kpi[] = [
    ...kpis,
    customKpi('exceptions', 'Reconciliation exceptions', 'number', exceptions.length, { help: 'Settled bills whose payment lines differ from the bill total, or where a payment was recorded on another business date.', higherIsBetter: false }),
  ];
  return { kpis: reconcileKpis, charts: [chart], tables, notes: ['Exceptions list settled bills where the recorded payment lines differ from the bill total by more than 0.02, or where a payment timestamp falls on another business date.'] };
}

// =============================================================================================
// Inventory, recipes & food cost
// =============================================================================================

const INV_UNAVAILABLE = {
  dependency: 'Inventory module',
  message: 'No inventory items are available for this restaurant. Add stock items in the Inventory module (a subscription feature) to unlock this report.',
};
const RECIPE_UNAVAILABLE = {
  dependency: 'Recipe costing',
  message: 'Recipes are required for this report. Link ingredients to menu items in the Recipes module (a subscription feature) to unlock it.',
};

function maskDate(iso: string | null | undefined, tz: string, close: number) {
  return businessDate(iso, tz, close);
}

export function inventoryBuilder(ctx: ReportContext, b: InventoryB) {
  const { dataset } = ctx;
  const inv = dataset.inventory;
  const invById = new Map<string, InvItem>(inv.map((i) => [i.id, i]));
  const needsInv = b.mode !== 'theoretical' && b.mode !== 'food_cost' && b.mode !== 'recipe_margin';
  if (needsInv && !dataset.capabilities.inventory) return { unavailable: INV_UNAVAILABLE };
  const needsRecipes = ['theoretical', 'variance', 'food_cost', 'recipe_margin'].includes(b.mode);
  if (needsRecipes && !dataset.capabilities.recipes) return { unavailable: RECIPE_UNAVAILABLE };

  const movesInPeriod = (): StockMove[] => dataset.movements.filter((m) => {
    const d = maskDate(m.created_at, ctx.tz, ctx.closeMinutes);
    return !!d && d >= ctx.from && d <= ctx.to;
  });
  const stockValue = round2(inv.reduce((s, i) => s + i.quantity * i.cost_per_unit, 0));
  const lowItems = inv.filter((i) => i.reorder_level > 0 && i.quantity <= i.reorder_level);

  if (b.mode === 'current' || b.mode === 'low') {
    const list = b.mode === 'low' ? lowItems : inv;
    const rows: Row[] = [...list].sort((a, c) => c.quantity * c.cost_per_unit - a.quantity * a.cost_per_unit).map((i) => ({
      item: i.name, unit: i.unit, qty: round2(i.quantity), reorder: round2(i.reorder_level), cost: round2(i.cost_per_unit),
      value: round2(i.quantity * i.cost_per_unit), status: i.reorder_level > 0 && i.quantity <= i.reorder_level ? 'Low' : 'OK',
      supplier: i.supplier ?? '—', shortfall: i.reorder_level > 0 ? round2(Math.max(0, i.reorder_level - i.quantity)) : 0,
    }));
    const chart: ChartSpec = b.mode === 'low'
      ? {
          key: 'low_stock', type: 'hbar', title: 'Shortfall to reorder level', format: 'number',
          categories: rows.slice(0, 12).map((r) => String(r.item)), series: [{ name: 'Shortfall', values: rows.slice(0, 12).map((r) => num(r.shortfall)), color: 'rose' }],
          empty: 'Nothing is below its reorder level right now.',
        }
      : {
          key: 'stock_value', type: 'hbar', title: 'Stock value by item', format: 'currency',
          categories: [...rows].sort((a, c) => num(c.value) - num(a.value)).slice(0, 12).map((r) => String(r.item)),
          series: [{ name: 'Stock value', values: [...rows].sort((a, c) => num(c.value) - num(a.value)).slice(0, 12).map((r) => num(r.value)), color: 'violet' }],
          empty: 'No inventory items yet.',
        };
    const table = b.mode === 'low'
      ? makeTable('low_stock', [
          { key: 'item', label: 'Ingredient', strong: true }, { key: 'unit', label: 'Unit' },
          { key: 'qty', label: 'In stock', format: 'number', align: 'right' }, { key: 'reorder', label: 'Reorder level', format: 'number', align: 'right' },
          { key: 'shortfall', label: 'Shortfall', format: 'number', align: 'right' }, { key: 'cost', label: 'Cost / unit', format: 'currency', align: 'right', optional: true },
          { key: 'value', label: 'Stock value', format: 'currency', align: 'right' }, { key: 'supplier', label: 'Supplier', optional: true, hideOnMobile: true },
        ], rows, { title: 'Low stock', defaultSort: { key: 'shortfall', dir: 'desc' }, totals: { value: round2(rows.reduce((s, r) => s + num(r.value), 0)) } })
      : makeTable('current_stock', [
          { key: 'item', label: 'Ingredient', strong: true }, { key: 'unit', label: 'Unit' },
          { key: 'qty', label: 'In stock', format: 'number', align: 'right' }, { key: 'reorder', label: 'Reorder level', format: 'number', align: 'right' },
          { key: 'cost', label: 'Cost / unit', format: 'currency', align: 'right' }, { key: 'value', label: 'Stock value', format: 'currency', align: 'right' },
          { key: 'status', label: 'Status' }, { key: 'supplier', label: 'Supplier', optional: true, hideOnMobile: true },
        ], rows, { title: 'Current stock', totals: { qty: round2(rows.reduce((s, r) => s + num(r.qty), 0)), value: stockValue }, defaultSort: { key: 'value', dir: 'desc' }, searchPlaceholder: 'Search ingredient…' });
    const kpis: Kpi[] = [
      customKpi('stock_value', 'Stock value', 'currency', stockValue, { help: 'Current quantity × cost per unit for all inventory items.', compare: false }),
      customKpi('items', 'Items tracked', 'number', inv.length, { help: 'Inventory items in the Inventory module.', compare: false }),
      customKpi('low_stock', 'Low stock items', 'number', lowItems.length, { help: 'Items at or below their reorder level.', compare: false, higherIsBetter: false }),
      customKpi('low_value', 'Cost to refill low items', 'currency', round2(lowItems.reduce((s, i) => s + Math.max(0, i.reorder_level - i.quantity) * i.cost_per_unit, 0)), { help: 'Shortfall to reorder level × cost per unit.', compare: false }),
    ];
    return { kpis, charts: [chart], tables: [table], notes: ['Stock values use the current cost per unit stored on each inventory item.'] };
  }

  if (b.mode === 'consumption') {
    const map = new Map<string, { qty: number; value: number; count: number }>();
    for (const m of movesInPeriod()) {
      if (m.reason !== 'sale' && m.reason !== 'cancel') continue;
      const item = invById.get(m.inventory_item_id);
      const consumed = -m.change;
      const cur = map.get(m.inventory_item_id) ?? { qty: 0, value: 0, count: 0 };
      cur.qty += consumed; cur.count += 1;
      cur.value += consumed * (item?.cost_per_unit ?? 0);
      map.set(m.inventory_item_id, cur);
    }
    const rows: Row[] = [...map.entries()].map(([id, v]) => {
      const item = invById.get(id);
      return { item: item?.name ?? 'Unknown', unit: item?.unit ?? '', qty: round2(v.qty), value: round2(v.value), movements: v.count };
    }).filter((r) => num(r.qty) !== 0).sort((a, c) => num(c.value) - num(a.value));
    const chart: ChartSpec = {
      key: 'consumption', type: 'hbar', title: 'Ingredient consumption by value', format: 'currency',
      categories: rows.slice(0, 12).map((r) => String(r.item)), series: [{ name: 'Consumption value', values: rows.slice(0, 12).map((r) => num(r.value)), color: 'violet' }],
      empty: 'No ingredients were deducted by recipes in this period.',
    };
    const table = makeTable('consumption', [
      { key: 'item', label: 'Ingredient', strong: true }, { key: 'unit', label: 'Unit' },
      { key: 'qty', label: 'Qty consumed', format: 'number', align: 'right' }, { key: 'value', label: 'Value', format: 'currency', align: 'right' },
      { key: 'movements', label: 'Movements', format: 'number', align: 'right', optional: true },
    ], rows, { title: 'Ingredient consumption (recorded)', totals: 'auto', defaultSort: { key: 'value', dir: 'desc' } });
    const kpis: Kpi[] = [
      customKpi('consumption_value', 'Consumption value', 'currency', round2(rows.reduce((s, r) => s + num(r.value), 0)), { help: 'Value of stock deducted automatically for sales and cancellations.', higherIsBetter: false }),
      customKpi('ingredients', 'Ingredients consumed', 'number', rows.length, { help: 'Distinct ingredients with stock deducted in the period.', compare: false }),
      ...kpisFor(ctx, ['net', 'itemsSold']),
    ];
    return { kpis, charts: [chart], tables: [table], notes: ['Based on stock movements with reason "sale" or "cancel", which the recipes module creates automatically when items are billed or voided.'] };
  }

  if (b.mode === 'theoretical' || b.mode === 'variance') {
    const costs = recipeCostByItem(dataset);
    const recipeMap = new Map<string, { menu_item_id: string; inventory_item_id: string; quantity: number }[]>();
    for (const r of dataset.recipes) {
      const list = recipeMap.get(r.menu_item_id) ?? [];
      list.push(r);
      recipeMap.set(r.menu_item_id, list);
    }
    const theo = new Map<string, number>();
    for (const f of ctx.current.paid) {
      for (const it of f.items) {
        if (!it.menu_item_id) continue;
        for (const line of recipeMap.get(it.menu_item_id) ?? []) {
          theo.set(line.inventory_item_id, (theo.get(line.inventory_item_id) ?? 0) + line.quantity * it.qty);
        }
      }
    }
    void costs;
    const actual = new Map<string, number>();
    if (b.mode === 'variance') {
      for (const m of movesInPeriod()) {
        if (m.reason !== 'sale' && m.reason !== 'cancel') continue;
        actual.set(m.inventory_item_id, (actual.get(m.inventory_item_id) ?? 0) + -m.change);
      }
    }
    const ids = b.mode === 'variance' ? [...new Set([...theo.keys(), ...actual.keys()])] : [...theo.keys()];
    const rows: Row[] = ids.map((id) => {
      const item = invById.get(id);
      const t = round2(theo.get(id) ?? 0);
      const a = round2(actual.get(id) ?? 0);
      const variance = round2(a - t);
      const cost = item?.cost_per_unit ?? 0;
      const base = { item: item?.name ?? 'Unknown', unit: item?.unit ?? '', theoretical: t, costPerUnit: round2(cost) };
      if (b.mode === 'theoretical') return { ...base, cost: round2(t * cost) };
      return { ...base, actual: a, variance, variancePct: t > 0 ? round2((variance / t) * 100) : 0, costImpact: round2(variance * cost) };
    });
    if (b.mode === 'theoretical') {
      rows.sort((x, y) => num(y.cost) - num(x.cost));
      const chart: ChartSpec = {
        key: 'theoretical', type: 'hbar', title: 'Theoretical ingredient usage by cost', format: 'currency',
        categories: rows.slice(0, 12).map((r) => String(r.item)), series: [{ name: 'Theoretical cost', values: rows.slice(0, 12).map((r) => num(r.cost)), color: 'violet' }],
        empty: 'No recipe items were sold in this period.',
      };
      const table = makeTable('theoretical', [
        { key: 'item', label: 'Ingredient', strong: true }, { key: 'unit', label: 'Unit' },
        { key: 'theoretical', label: 'Theoretical qty', format: 'number', align: 'right' },
        { key: 'costPerUnit', label: 'Cost / unit', format: 'currency', align: 'right', optional: true },
        { key: 'cost', label: 'Theoretical cost', format: 'currency', align: 'right' },
      ], rows, { title: 'Theoretical ingredient consumption', totals: 'auto', defaultSort: { key: 'cost', dir: 'desc' } });
      const totalCost = round2(rows.reduce((s, r) => s + num(r.cost), 0));
      const kpis: Kpi[] = [
        customKpi('theo_cost', 'Theoretical food cost', 'currency', totalCost, { help: 'Recipe quantities × items sold × current cost per unit.', higherIsBetter: false }),
        customKpi('ingredients', 'Ingredients used', 'number', rows.length, { help: 'Distinct ingredients in the recipes of items sold.', compare: false }),
        ...kpisFor(ctx, ['net', 'itemsSold']),
      ];
      return { kpis, charts: [chart], tables: [table], notes: ['Theoretical usage multiplies each item sold on settled bills by its recipe quantity. Recipe quantities are assumed to be in the ingredient’s inventory unit.'] };
    }
    rows.sort((x, y) => Math.abs(num(y.costImpact)) - Math.abs(num(x.costImpact)));
    const chart: ChartSpec = {
      key: 'variance', type: 'hbar', title: 'Variance cost impact (actual − theoretical)', format: 'currency',
      categories: rows.slice(0, 12).map((r) => String(r.item)), series: [{ name: 'Variance cost', values: rows.slice(0, 12).map((r) => num(r.costImpact)), color: 'amber' }],
      empty: 'No stock movements or recipe sales in this period.',
    };
    const table = makeTable('variance', [
      { key: 'item', label: 'Ingredient', strong: true }, { key: 'unit', label: 'Unit' },
      { key: 'theoretical', label: 'Theoretical', format: 'number', align: 'right' }, { key: 'actual', label: 'Actual deducted', format: 'number', align: 'right' },
      { key: 'variance', label: 'Variance', format: 'number', align: 'right' }, { key: 'variancePct', label: 'Variance %', format: 'percent', align: 'right' },
      { key: 'costImpact', label: 'Cost impact', format: 'currency', align: 'right' },
    ], rows, { title: 'Actual vs theoretical stock usage', totals: { costImpact: round2(rows.reduce((s, r) => s + num(r.costImpact), 0)) }, defaultSort: { key: 'costImpact', dir: 'desc' } });
    const kpis: Kpi[] = [
      customKpi('variance_cost', 'Variance cost impact', 'currency', round2(rows.reduce((s, r) => s + num(r.costImpact), 0)), { help: 'Actual recorded deductions minus recipe-theoretical usage, valued at cost per unit. Negative means less was deducted than recipes expect.', higherIsBetter: false }),
      customKpi('ingredients', 'Ingredients compared', 'number', rows.length, { help: 'Ingredients that have recipe sales or recorded deductions in the period.', compare: false }),
      ...kpisFor(ctx, ['net', 'itemsSold']),
    ];
    return { kpis, charts: [chart], tables: [table], notes: ['Actual usage is the stock deducted with reason sale/cancel. A negative variance usually means recipes are missing an ingredient, or the item was sold without auto stock deduction.'] };
  }

  if (b.mode === 'purchases' || b.mode === 'vendor' || b.mode === 'wastage') {
    const moves = movesInPeriod();
    if (b.mode === 'wastage') {
      const map = new Map<string, { qty: number; value: number; count: number; note: string }>();
      for (const m of moves) {
        if (m.reason !== 'wastage') continue;
        const item = invById.get(m.inventory_item_id);
        const qty = Math.abs(m.change);
        const cur = map.get(m.inventory_item_id) ?? { qty: 0, value: 0, count: 0, note: '' };
        cur.qty += qty; cur.value += qty * (item?.cost_per_unit ?? 0); cur.count += 1;
        if (m.note) cur.note = m.note;
        map.set(m.inventory_item_id, cur);
      }
      const rows: Row[] = [...map.entries()].map(([id, v]) => {
        const item = invById.get(id);
        return { item: item?.name ?? 'Unknown', unit: item?.unit ?? '', qty: round2(v.qty), value: round2(v.value), entries: v.count, note: v.note || '—' };
      }).sort((a, c) => num(c.value) - num(a.value));
      const chart: ChartSpec = {
        key: 'wastage', type: 'hbar', title: 'Wastage value by ingredient', format: 'currency',
        categories: rows.slice(0, 12).map((r) => String(r.item)), series: [{ name: 'Wastage value', values: rows.slice(0, 12).map((r) => num(r.value)), color: 'rose' }],
        empty: 'No wastage recorded in this period.',
      };
      const table = makeTable('wastage', [
        { key: 'item', label: 'Ingredient', strong: true }, { key: 'unit', label: 'Unit' },
        { key: 'qty', label: 'Qty wasted', format: 'number', align: 'right' }, { key: 'value', label: 'Value', format: 'currency', align: 'right' },
        { key: 'entries', label: 'Entries', format: 'number', align: 'right', optional: true }, { key: 'note', label: 'Latest note' },
      ], rows, { title: 'Wastage', totals: 'auto', defaultSort: { key: 'value', dir: 'desc' } });
      const kpis: Kpi[] = [
        customKpi('wastage_value', 'Wastage value', 'currency', round2(rows.reduce((s, r) => s + num(r.value), 0)), { help: 'Stock written off as wastage, valued at cost per unit.', higherIsBetter: false }),
        customKpi('wastage_entries', 'Wastage entries', 'number', rows.reduce((s, r) => s + num(r.entries), 0), { help: 'Stock movements recorded with reason wastage.', compare: false, higherIsBetter: false }),
        ...kpisFor(ctx, ['net', 'itemsSold']),
      ];
      return { kpis, charts: [chart], tables: [table], notes: ['Wastage is read from stock movements with reason "wastage" and valued at the current cost per unit.'] };
    }
    const purchases = new Map<string, { qty: number; value: number; count: number; last: string }>();
    for (const m of moves) {
      if (m.reason !== 'purchase') continue;
      const item = invById.get(m.inventory_item_id);
      const cur = purchases.get(m.inventory_item_id) ?? { qty: 0, value: 0, count: 0, last: '' };
      cur.qty += m.change; cur.value += m.change * (item?.cost_per_unit ?? 0); cur.count += 1;
      const d = maskDate(m.created_at, ctx.tz, ctx.closeMinutes) ?? '';
      if (d > cur.last) cur.last = d;
      purchases.set(m.inventory_item_id, cur);
    }
    if (b.mode === 'purchases') {
      const rows: Row[] = [...purchases.entries()].map(([id, v]) => {
        const item = invById.get(id);
        return { item: item?.name ?? 'Unknown', unit: item?.unit ?? '', qty: round2(v.qty), value: round2(v.value), entries: v.count, last: v.last ? shortDate(v.last) : '—' };
      }).sort((a, c) => num(c.value) - num(a.value));
      const chart: ChartSpec = {
        key: 'purchases', type: 'hbar', title: 'Purchases by ingredient value', format: 'currency',
        categories: rows.slice(0, 12).map((r) => String(r.item)), series: [{ name: 'Purchase value', values: rows.slice(0, 12).map((r) => num(r.value)), color: 'violet' }],
        empty: 'No purchases recorded in this period.',
      };
      const table = makeTable('purchases', [
        { key: 'item', label: 'Ingredient', strong: true }, { key: 'unit', label: 'Unit' },
        { key: 'qty', label: 'Qty purchased', format: 'number', align: 'right' }, { key: 'value', label: 'Value', format: 'currency', align: 'right' },
        { key: 'entries', label: 'Entries', format: 'number', align: 'right', optional: true }, { key: 'last', label: 'Last purchase' },
      ], rows, { title: 'Purchase summary', totals: 'auto', defaultSort: { key: 'value', dir: 'desc' } });
      const kpis: Kpi[] = [
        customKpi('purchase_value', 'Purchase value', 'currency', round2(rows.reduce((s, r) => s + num(r.value), 0)), { help: 'Stock added through purchase movements, valued at current cost per unit.', higherIsBetter: false }),
        customKpi('items_purchased', 'Items purchased', 'number', rows.length, { help: 'Distinct ingredients purchased in the period.', compare: false }),
        ...kpisFor(ctx, ['net', 'itemsSold']),
      ];
      return { kpis, charts: [chart], tables: [table], notes: ['Purchase value uses stock movements with reason "purchase" valued at each item’s current cost per unit. Purchase orders and supplier bills are managed in the Inventory module.'] };
    }
    // vendor
    const map = new Map<string, { items: Set<string>; value: number; qty: number }>();
    for (const [id, v] of purchases) {
      const supplier = invById.get(id)?.supplier?.trim() || 'Unassigned';
      const cur = map.get(supplier) ?? { items: new Set<string>(), value: 0, qty: 0 };
      cur.items.add(id); cur.value += v.value; cur.qty += v.qty;
      map.set(supplier, cur);
    }
    const total = [...map.values()].reduce((s, v) => s + v.value, 0);
    const rows: Row[] = [...map.entries()].map(([supplier, v]) => ({ supplier, items: v.items.size, qty: round2(v.qty), value: round2(v.value), share: total > 0 ? round2((v.value / total) * 100) : 0 })).sort((a, c) => num(c.value) - num(a.value));
    const chart: ChartSpec = {
      key: 'vendor', type: 'donut', title: 'Purchase value by supplier', format: 'currency',
      categories: rows.slice(0, 7).map((r) => String(r.supplier)), series: [{ name: 'Purchase value', values: rows.slice(0, 7).map((r) => num(r.value)), color: 'violet' }],
      empty: 'No purchases recorded in this period.',
    };
    const table = makeTable('vendor', [
      { key: 'supplier', label: 'Supplier', strong: true }, { key: 'items', label: 'Ingredients', format: 'number', align: 'right' },
      { key: 'qty', label: 'Qty purchased', format: 'number', align: 'right', optional: true },
      { key: 'value', label: 'Purchase value', format: 'currency', align: 'right' }, { key: 'share', label: 'Share', format: 'percent', align: 'right' },
    ], rows, { title: 'Purchases by supplier', totals: 'auto', defaultSort: { key: 'value', dir: 'desc' } });
    return { kpis: kpisFor(ctx, ['net', 'itemsSold']), charts: [chart], tables: [table], notes: ['Suppliers are taken from the supplier saved on each inventory item.'] };
  }

  if (b.mode === 'food_cost') {
    const dates = enumerateDates(ctx.from, ctx.to);
    const idx = new Map(dates.map((d, i) => [d, i]));
    const costs = recipeCostByItem(dataset);
    const net = new Array(dates.length).fill(0);
    const cost = new Array(dates.length).fill(0);
    const orders = new Array(dates.length).fill(0);
    for (const f of ctx.current.paid) {
      if (!f.businessDate) continue;
      const i = idx.get(f.businessDate);
      if (i === undefined) continue;
      net[i] = round2(net[i] + f.net);
      orders[i] += 1;
      for (const it of f.items) {
        const c = it.menu_item_id ? costs.get(it.menu_item_id) : undefined;
        if (c !== undefined) cost[i] = round2(cost[i] + c * it.qty);
      }
    }
    const pct = net.map((v, i) => (v > 0 ? round2((cost[i] / v) * 100) : 0));
    const totalNet = round2(net.reduce((s, v) => s + v, 0));
    const totalCost = round2(cost.reduce((s, v) => s + v, 0));
    const overall = totalNet > 0 ? round2((totalCost / totalNet) * 100) : 0;
    const prevCost = ctx.previous ? theoreticalFoodCost(ctx.previous.paid, dataset) : null;
    const prevNet = ctx.previous ? ctx.previous.paid.reduce((s, f) => s + f.net, 0) : null;
    const prevPct = prevNet && prevNet > 0 && prevCost !== null ? round2((prevCost / prevNet) * 100) : null;
    const chart: ChartSpec = {
      key: 'food_cost', type: 'line', title: 'Theoretical food cost as a share of net sales', format: 'percent',
      categories: dates.map(shortDate), categoryValues: dates,
      series: [{ name: 'Food cost %', values: pct, color: 'amber' }],
      drill: { reportId: 'complete-order-register', param: 'date' },
      empty: 'No settled bills with recipe items in this period.',
    };
    const rows: Row[] = dates.map((d, i) => ({ date: shortDate(d), orders: orders[i], net: net[i], foodCost: cost[i], pct: pct[i] }));
    const table = makeTable('food_cost', [
      { key: 'date', label: 'Date', strong: true }, { key: 'orders', label: 'Bills', format: 'number', align: 'right' },
      { key: 'net', label: 'Net sales', format: 'currency', align: 'right' }, { key: 'foodCost', label: 'Theoretical food cost', format: 'currency', align: 'right' },
      { key: 'pct', label: 'Food cost %', format: 'percent', align: 'right' },
    ], rows, { title: 'Food cost percentage by day', totals: { orders: orders.reduce((s, v) => s + v, 0), net: totalNet, foodCost: totalCost } });
    const kpis: Kpi[] = [
      customKpi('food_cost_pct', 'Food cost %', 'percent', overall, { help: 'Recipe cost of items sold ÷ net sales. Items without a recipe are excluded from the cost but included in net sales.', previous: prevPct, higherIsBetter: false }),
      customKpi('food_cost', 'Theoretical food cost', 'currency', totalCost, { help: 'Recipe quantities × items sold × current ingredient cost.', previous: prevCost ?? undefined, higherIsBetter: false }),
      ...kpisFor(ctx, ['net', 'itemsSold']),
    ];
    return { kpis, charts: [chart], tables: [table], notes: ['Theoretical food cost uses current ingredient costs; it excludes items without a recipe, so set up recipes for your top sellers for an accurate figure.'] };
  }

  // recipe_margin
  const costs = recipeCostByItem(dataset);
  const sold = new Map<string, { qty: number; revenue: number }>();
  for (const f of ctx.current.paid) {
    for (const it of f.items) {
      if (!it.menu_item_id) continue;
      const cur = sold.get(it.menu_item_id) ?? { qty: 0, revenue: 0 };
      cur.qty += it.qty; cur.revenue += (it.unit_price + it.modifier_total) * it.qty;
      sold.set(it.menu_item_id, cur);
    }
  }
  const menuById = new Map(dataset.menu.map((m) => [m.id, m]));
  const rows: Row[] = [];
  for (const [menuId, cost] of costs) {
    const menu = menuById.get(menuId);
    const menuName = menu?.name ?? ctx.dataset.menu.find((m) => m.id === menuId)?.name ?? 'Menu item';
    const price = menu?.price ?? 0;
    const s = sold.get(menuId) ?? { qty: 0, revenue: 0 };
    const margin = round2(price - cost);
    rows.push({
      item: menuName, category: menu?.category ?? 'Uncategorised', price: round2(price), recipeCost: round2(cost), margin,
      marginPct: price > 0 ? round2((margin / price) * 100) : 0, qty: s.qty, revenue: round2(s.revenue),
      totalMargin: round2(s.revenue - cost * s.qty),
    });
  }
  rows.sort((a, c) => num(c.totalMargin) - num(a.totalMargin));
  const chartRows = [...rows].sort((a, c) => num(c.marginPct) - num(a.marginPct)).slice(0, b.top ?? 15);
  const chart: ChartSpec = {
    key: 'recipe_margin', type: 'hbar', title: 'Gross margin % by item', format: 'percent',
    categories: chartRows.map((r) => String(r.item)), series: [{ name: 'Margin %', values: chartRows.map((r) => num(r.marginPct)), color: 'emerald' }],
    empty: 'No recipes are set up for menu items yet.',
  };
  const table = makeTable('recipe_margin', [
    { key: 'item', label: 'Menu item', strong: true }, { key: 'category', label: 'Category', optional: true, hideOnMobile: true },
    { key: 'price', label: 'Menu price', format: 'currency', align: 'right' }, { key: 'recipeCost', label: 'Recipe cost', format: 'currency', align: 'right' },
    { key: 'margin', label: 'Margin / unit', format: 'currency', align: 'right' }, { key: 'marginPct', label: 'Margin %', format: 'percent', align: 'right' },
    { key: 'qty', label: 'Qty sold', format: 'number', align: 'right' }, { key: 'revenue', label: 'Revenue', format: 'currency', align: 'right', optional: true },
    { key: 'totalMargin', label: 'Total margin', format: 'currency', align: 'right' },
  ], rows, { title: 'Recipe cost and profitability', totals: { revenue: round2(rows.reduce((s, r) => s + num(r.revenue), 0)), totalMargin: round2(rows.reduce((s, r) => s + num(r.totalMargin), 0)) }, defaultSort: { key: 'totalMargin', dir: 'desc' }, searchPlaceholder: 'Search menu item…' });
  const avgMargin = rows.length ? round2(rows.reduce((s, r) => s + num(r.marginPct), 0) / rows.length) : null;
  const kpis: Kpi[] = [
    customKpi('avg_margin', 'Average item margin', 'percent', avgMargin, { help: 'Average gross margin % across menu items that have a recipe.', compare: false, higherIsBetter: true }),
    customKpi('recipes', 'Items with recipes', 'number', rows.length, { help: 'Menu items that have at least one ingredient in their recipe.', compare: false }),
    customKpi('total_margin', 'Total margin on recipe items', 'currency', round2(rows.reduce((s, r) => s + num(r.totalMargin), 0)), { help: 'Revenue minus recipe cost for items sold in the period.', higherIsBetter: true }),
    ...kpisFor(ctx, ['net', 'itemsSold']),
  ];
  return { kpis, charts: [chart], tables: [table], notes: ['Recipe cost = Σ(recipe quantity × ingredient cost per unit) from the current inventory costs. Revenue uses the price actually billed, including modifiers.'] };
}
