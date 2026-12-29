import type { ReportContext, Fact } from './context';
import { kitchenMetric, prepMinutesOf, round2, totalsOf } from './context';
import { formatRangeLabel, shortDate } from './dates';
import { changePct, fmtMinutes, fmtMoney, fmtPercent } from './format';
import { theoreticalFoodCost } from './recipes';
import type { Insight, InsightSeverity } from './types';

const SEVERITY_WEIGHT: Record<InsightSeverity, number> = { high: 0, medium: 1, low: 2, info: 3 };

function itemQtyMap(facts: Fact[]) {
  const map = new Map<string, { name: string; qty: number }>();
  for (const f of facts) {
    if (!f.paid) continue;
    for (const it of f.items) {
      const key = it.menu_item_id ?? `name:${it.name}`;
      const cur = map.get(key) ?? { name: it.name, qty: 0 };
      cur.qty += it.qty;
      map.set(key, cur);
    }
  }
  return map;
}

function reportLink(ctx: ReportContext, reportId: string) {
  const params = new URLSearchParams();
  params.set('preset', ctx.preset === 'custom' ? 'custom' : ctx.preset);
  params.set('from', ctx.from);
  params.set('to', ctx.to);
  return `/app/reports/r/${reportId}?${params.toString()}`;
}

/**
 * Rule-based owner alerts. Every alert is computed from the same metric definitions the reports use,
 * requires a minimum sample, and scales its thresholds with the restaurant's alert sensitivity.
 */
export function buildInsights(ctx: ReportContext): Insight[] {
  const out: Insight[] = [];
  const currency = ctx.currency;
  const money = (v: number) => fmtMoney(round2(v), currency);
  const sens = ctx.dataset.settings.sensitivity;
  const mult = sens === 'high' ? 0.6 : sens === 'low' ? 1.6 : 1;
  const minOrders = Math.max(5, Math.round(8 * mult));
  const periodLabel = formatRangeLabel(ctx.from, ctx.to);
  const prevLabel = ctx.previousFrom && ctx.previousTo ? formatRangeLabel(ctx.previousFrom, ctx.previousTo) : 'the previous period';

  const cur = totalsOf(ctx.current);
  const prev = ctx.previous ? totalsOf(ctx.previous) : null;
  const add = (i: Omit<Insight, 'reportHref'> & { reportHref?: string }) => {
    out.push({ ...i, reportHref: i.reportHref ?? (i.reportId ? reportLink(ctx, i.reportId) : undefined) });
  };

  if (cur.orders < 5) {
    add({
      id: 'low-data', kind: 'data', severity: 'info',
      title: 'Not enough settled bills for reliable alerts yet',
      evidence: `${cur.orders} bill${cur.orders === 1 ? '' : 's'} settled in ${periodLabel}. Alerts need at least 5 bills.`,
      period: periodLabel,
      why: 'Small samples swing wildly, so alerts would mostly be noise.',
      action: 'Pick a wider date range or check back once more bills are settled.',
      reportId: 'daily-sales-summary',
    });
    return out;
  }

  // 1. Sales trend
  if (prev && prev.orders >= minOrders && cur.orders >= minOrders) {
    const change = changePct(cur.net, prev.net);
    const threshold = 10 * mult;
    if (change !== null && Math.abs(change) >= threshold) {
      const up = change > 0;
      add({
        id: 'sales-change', kind: up ? 'sales_up' : 'sales_down',
        severity: up ? 'medium' : change <= -20 * mult ? 'high' : 'medium',
        title: `Net sales ${up ? 'grew' : 'fell'} ${fmtPercent(Math.abs(change))} against ${prevLabel}`,
        evidence: `${money(cur.net)} from ${cur.orders} bills, compared with ${money(prev.net)} from ${prev.orders} bills (${change > 0 ? '+' : '−'}${fmtPercent(Math.abs(change))}).`,
        period: periodLabel,
        why: up
          ? 'A sustained rise in sales comes from more bills, a higher average bill, or both — knowing which helps you repeat it.'
          : 'A fall in net sales reduces contribution from every fixed cost (rent, salaries, subscriptions).',
        action: up
          ? 'Open Daily Sales Trend and Order Volume to see whether traffic or bill value drove the increase, then protect stock and staffing for those hours.'
          : 'Compare order volume and average bill, then check for stock-outs, station delays or early-week hours where demand dropped.',
        reportId: 'daily-sales-trend',
      });
    }

    const aovChange = changePct(cur.aov, prev.aov);
    if (aovChange !== null && aovChange <= -(8 * mult) && cur.aov > 0) {
      add({
        id: 'aov-down', kind: 'aov_down', severity: 'low',
        title: `Average bill is ${fmtPercent(Math.abs(aovChange))} lower than ${prevLabel}`,
        evidence: `Average order value was ${money(cur.aov)} against ${money(prev.aov)} previously, while items per bill were ${cur.avgItems} vs ${prev.avgItems}.`,
        period: periodLabel,
        why: 'A falling average bill can mean fewer items per order, more voids or heavier discounting.',
        action: 'Review Average Order Value by order type and order type performance; test add-ons or combos at the counter.',
        reportId: 'average-order-value',
      });
    }
  }

  // 2. Order volume dip on a specific day
  if (prev && ctx.previous) {
    const prevByWeekday = new Map<number, { total: number; days: number }>();
    for (const f of ctx.previous.paid) {
      if (!f.businessDate) continue;
      const bucket = prevByWeekday.get(f.weekday) ?? { total: 0, days: 0 };
      bucket.total += 1;
      prevByWeekday.set(f.weekday, bucket);
    }
    const prevDatesByWeekday = new Map<number, Set<string>>();
    for (const f of ctx.previous.paid) {
      if (!f.businessDate) continue;
      const set = prevDatesByWeekday.get(f.weekday) ?? new Set<string>();
      set.add(f.businessDate);
      prevDatesByWeekday.set(f.weekday, set);
    }
    const curByDate = new Map<string, number>();
    for (const f of ctx.current.paid) {
      if (!f.businessDate) continue;
      curByDate.set(f.businessDate, (curByDate.get(f.businessDate) ?? 0) + 1);
    }
    let worst: { date: string; orders: number; expected: number } | null = null;
    for (const [date, orders] of curByDate) {
      const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
      const bucket = prevByWeekday.get(weekday);
      const days = prevDatesByWeekday.get(weekday)?.size ?? 0;
      if (!bucket || days === 0) continue;
      const expected = bucket.total / days;
      if (expected >= Math.max(4, 6 * mult) && orders <= expected * (1 - 0.5 * mult)) {
        if (!worst || orders / expected < worst.orders / worst.expected) worst = { date, orders, expected };
      }
    }
    if (worst) {
      add({
        id: 'volume-dip', kind: 'volume_dip', severity: 'medium',
        title: `Unusually low order volume on ${shortDate(worst.date)}`,
        evidence: `${worst.orders} bills settled on ${shortDate(worst.date)} against an average of ${Math.round(worst.expected)} bills for the same weekday in ${prevLabel}.`,
        period: periodLabel,
        why: 'A single very quiet trading day can hide a closed kitchen, stock-out or billing problem.',
        action: 'Check Hourly Sales for that date and ask the team whether anything interrupted service.',
        reportId: 'order-volume-trend',
      });
    }
  }

  // 3. Cancellations
  const cancelUp = prev ? cur.cancellationRate - prev.cancellationRate >= 2 * mult : false;
  if ((cur.cancellationAmount > 0 && (cur.cancellationRate >= 4 * mult || cancelUp || cur.cancelledOrders >= Math.max(2, Math.round(3 * mult))))) {
    const severity: InsightSeverity = cur.cancellationRate >= 8 || (prev && cur.cancellationRate - prev.cancellationRate >= 5) ? 'high' : 'medium';
    add({
      id: 'cancellations', kind: 'cancellations', severity,
      title: `Cancellations cost ${money(cur.cancellationAmount)} in ${periodLabel}`,
      evidence: `${cur.cancelledOrders} cancelled order${cur.cancelledOrders === 1 ? '' : 's'} and ${cur.cancellationQty} voided item${cur.cancellationQty === 1 ? '' : 's'} — ${fmtPercent(cur.cancellationRate)} of gross sales plus voids${prev ? `, against ${fmtPercent(prev.cancellationRate)} in ${prevLabel}` : ''}.`,
      period: periodLabel,
      why: 'Voided items are kitchen time and ingredients that are never billed. A rising rate can also point to order-entry mistakes or training gaps.',
      action: 'Open Cancelled Orders and Item Cancellation to see which items and staff logins are involved; the schema does not store a cancellation reason, so confirm with the team.',
      reportId: 'cancelled-orders',
    });
  }

  // 4. Discounts
  if (cur.discount > 0 && (cur.discountRate >= 15 * mult || (prev && cur.discountRate - prev.discountRate >= 3 * mult))) {
    add({
      id: 'discounts', kind: 'discounts', severity: cur.discountRate >= 25 ? 'high' : 'medium',
      title: `Discounts absorbed ${fmtPercent(cur.discountRate)} of gross sales`,
      evidence: `${money(cur.discount)} discounted across ${cur.orders} bills${prev ? ` (previous period ${fmtPercent(prev.discountRate)})` : ''}.`,
      period: periodLabel,
      why: 'Every rupee of discount comes straight off margin unless it brings extra orders that would not have happened otherwise.',
      action: 'Review Discount Summary by staff and order type to check whether the same bills are being discounted repeatedly.',
      reportId: 'discount-summary',
    });
  }

  // 5. Menu items losing / gaining momentum
  if (prev && ctx.previous) {
    const curItems = itemQtyMap(ctx.current.paid);
    const prevItems = itemQtyMap(ctx.previous.paid);
    const dropRatio = 0.3 * mult;
    const growRatio = 0.3 * mult;
    const declining: { name: string; cur: number; prev: number }[] = [];
    const growing: { name: string; cur: number; prev: number }[] = [];
    for (const [key, prevItem] of prevItems) {
      const curQty = curItems.get(key)?.qty ?? 0;
      if (prevItem.qty >= Math.max(5, Math.round(8 * mult)) && curQty <= prevItem.qty * (1 - dropRatio) && prevItem.qty - curQty >= Math.max(2, Math.round(3 * mult))) {
        declining.push({ name: prevItem.name, cur: curQty, prev: prevItem.qty });
      }
    }
    for (const [key, curItem] of curItems) {
      const prevQty = prevItems.get(key)?.qty ?? 0;
      if (prevQty >= 2 && curItem.qty >= Math.max(6, Math.round(6 * mult)) && curItem.qty >= prevQty * (1 + growRatio)) {
        growing.push({ name: curItem.name, cur: curItem.qty, prev: prevQty });
      }
    }
    declining.sort((a, b) => (a.cur / a.prev) - (b.cur / b.prev));
    growing.sort((a, b) => (b.cur - b.prev) - (a.cur - a.prev));
    if (declining.length > 0) {
      const top = declining.slice(0, 3);
      add({
        id: 'items-declining', kind: 'items_declining', severity: 'medium',
        title: `${top[0].name} is losing momentum`,
        evidence: top.map((i) => `${i.name}: ${i.cur} sold vs ${i.prev} in ${prevLabel}`).join('; ') + '.',
        period: periodLabel,
        why: 'Items that used to sell steadily and now do not can pull down average bill and waste prep.',
        action: 'Check availability and station delays for these items; rework, reposition or remove the ones that stay slow.',
        reportId: 'item-wise-sales',
      });
    }
    if (growing.length > 0) {
      const top = growing.slice(0, 2);
      add({
        id: 'items-growing', kind: 'items_growing', severity: 'low',
        title: `${top[0].name} demand is growing`,
        evidence: top.map((i) => `${i.name}: ${i.cur} sold vs ${i.prev} in ${prevLabel}`).join('; ') + '.',
        period: periodLabel,
        why: 'Growing dishes are your best candidates for promotion — if the kitchen can keep up.',
        action: 'Keep them available through peak hours, check ingredient stock, and feature them on the menu or as add-ons.',
        reportId: 'best-selling-items',
      });
    }
  }

  // 6. Kitchen speed (only with real timestamps)
  if (ctx.dataset.capabilities.kitchenTimestamps) {
    const sla = ctx.dataset.settings.slaMinutes;
    const kCur = kitchenMetric(ctx.current.paid, sla);
    const kPrev = ctx.previous ? kitchenMetric(ctx.previous.paid, sla) : null;
    const slower = kPrev?.avgPrep !== null && kPrev?.avgPrep !== undefined && kCur.avgPrep !== null && kCur.avgPrep >= kPrev.avgPrep * (1 + 0.2 * mult);
    const overTarget = kCur.avgPrep !== null && kCur.avgPrep > sla && (kCur.onTimeRate ?? 100) < 85;
    if (kCur.avgPrep !== null && (slower || overTarget)) {
      add({
        id: 'kitchen-slow', kind: 'kitchen_slow', severity: (kCur.onTimeRate ?? 100) < 70 ? 'high' : 'medium',
        title: `Kitchen preparation averaged ${fmtMinutes(kCur.avgPrep)} (target ${sla} min)`,
        evidence: `${kCur.count} items were marked ready; ${fmtPercent(kCur.onTimeRate ?? 0)} within target${kPrev?.avgPrep !== null && kPrev?.avgPrep !== undefined ? `, against ${fmtMinutes(kPrev.avgPrep)} previously` : ''}.`,
        period: periodLabel,
        why: 'Long preparation times delay table turns, push takeaway orders late and lower reviews.',
        action: 'Open Kitchen Station Workload and Hourly Preparation Time to find the hours and stations that fall behind, then add capacity there.',
        reportId: 'kitchen-sla-compliance',
      });
    }
  }

  // 7. Live station backlog & aged tickets
  const pendingByStation = new Map<string, { count: number; oldest: number }>();
  let agedCount = 0;
  let oldestAged = 0;
  let livePending = 0;
  const ageThreshold = Math.max(15, ctx.dataset.settings.slaMinutes * 2);
  for (const f of ctx.liveOpen) {
    for (const it of f.items) {
      if (it.status !== 'new' && it.status !== 'preparing') continue;
      const created = new Date(it.created_at).getTime();
      const age = (ctx.nowMs - created) / 60000;
      livePending += 1;
      const cur = pendingByStation.get(it.station) ?? { count: 0, oldest: 0 };
      cur.count += 1;
      cur.oldest = Math.max(cur.oldest, age);
      pendingByStation.set(it.station, cur);
      if (age >= ageThreshold) {
        agedCount += 1;
        oldestAged = Math.max(oldestAged, age);
      }
    }
  }
  if (agedCount > 0) {
    add({
      id: 'pending-kot-aged', kind: 'pending_kot', severity: 'high',
      title: `${agedCount} kitchen item${agedCount === 1 ? ' has' : 's have'} been waiting ${fmtMinutes(ageThreshold)} or more`,
      evidence: `Oldest pending item: ${fmtMinutes(oldestAged)}. ${livePending} items are still new or preparing in open tickets.`,
      period: 'Live as of generation time',
      why: 'Tickets stuck in new or preparing mean guests wait, tables turn slower and food goes out cold.',
      action: 'Open Pending KOT Ageing, clear the oldest tickets first and check whether the station is blocked.',
      reportId: 'pending-kot-ageing',
    });
  }
  const busiestStation = [...pendingByStation.entries()].sort((a, b) => b[1].count - a[1].count)[0];
  if (busiestStation && busiestStation[1].count >= Math.max(3, Math.round(5 * mult))) {
    add({
      id: 'station-overloaded', kind: 'station_overloaded', severity: 'medium',
      title: `${busiestStation[0]} station is carrying the backlog (${busiestStation[1].count} items)`,
      evidence: `${busiestStation[1].count} items waiting or preparing at ${busiestStation[0]}; oldest has been open ${fmtMinutes(busiestStation[1].oldest)}.`,
      period: 'Live as of generation time',
      why: 'A station building a queue holds up every other station because orders are served together.',
      action: 'Move a cook to this station during the rush or re-sequence tickets in the Kitchen screen.',
      reportId: 'kitchen-station-workload',
    });
  }
  void prepMinutesOf;

  // 8. Payment reconciliation
  let mismatches = 0;
  let mismatchAmount = 0;
  for (const f of ctx.current.paid) {
    const paidSum = round2(f.order.payments.reduce((s, p) => s + p.amount, 0));
    const diff = Math.abs(paidSum - f.order.total);
    if (diff > 0.02) {
      mismatches += 1;
      mismatchAmount += diff;
    }
  }
  if (mismatches > 0) {
    add({
      id: 'payment-mismatch', kind: 'payment_mismatch', severity: 'high',
      title: `${mismatches} settled bill${mismatches === 1 ? '' : 's'} do not match recorded payments`,
      evidence: `Bill totals and payment lines differ by ${money(mismatchAmount)} in total across the period.`,
      period: periodLabel,
      why: 'A mismatch between the bill and what was collected usually means money was taken outside the system or the bill was edited after payment.',
      action: 'Open Payment Reconciliation and check the listed invoices one by one.',
      reportId: 'payment-reconciliation',
    });
  }

  // 9. Open bills
  if (ctx.liveOpen.length > 0) {
    const value = ctx.liveOpen.reduce((s, f) => s + f.total, 0);
    const oldest = ctx.liveOpen.reduce((m, f) => Math.max(m, (ctx.nowMs - new Date(f.order.created_at).getTime()) / 60000), 0);
    if (oldest >= 60 || ctx.liveOpen.length >= 3) {
      add({
        id: 'open-bills', kind: 'open_bills', severity: oldest >= 120 ? 'high' : 'medium',
        title: `${ctx.liveOpen.length} open bill${ctx.liveOpen.length === 1 ? '' : 's'} worth ${money(value)} are unsettled`,
        evidence: `Oldest open bill has been running ${fmtMinutes(oldest)}. Open bills are not counted in sales until payment is collected.`,
        period: 'Live as of generation time',
        why: 'Open bills hold tables, never reach settled sales, and are easy to forget at closing.',
        action: 'Settle or cancel these bills from the Orders screen so the day closes clean.',
        reportId: 'open-and-pending-orders',
      });
    }
  }

  // 10. Theoretical food cost
  if (ctx.dataset.capabilities.recipes && cur.net > 0) {
    const cost = theoreticalFoodCost(ctx.current.paid, ctx.dataset);
    const pct = round2((cost / cur.net) * 100);
    if (cost > 0 && pct >= 38 * mult) {
      add({
        id: 'food-cost', kind: 'food_cost', severity: pct >= 50 ? 'high' : 'medium',
        title: `Recipe food cost is ${fmtPercent(pct)} of net sales`,
        evidence: `${money(cost)} of recipe ingredients for ${money(cur.net)} net sales across items that have recipes.`,
        period: periodLabel,
        why: 'Food cost is the largest controllable expense in a restaurant; small percentage changes matter more than rent.',
        action: 'Check recipe costs against current ingredient prices, portion sizes and wastage, then reprice thin-margin items.',
        reportId: 'food-cost-percentage',
      });
    }
  }

  out.sort((a, b) => SEVERITY_WEIGHT[a.severity] - SEVERITY_WEIGHT[b.severity]);
  return out.slice(0, 12);
}
