import type { SupabaseClient } from '@supabase/supabase-js';
import { generateText, Output } from 'ai';
import { z } from 'zod';
import { HttpError } from '@/lib/auth';
import type { Row } from '@/lib/types';
import { ASK_EXAMPLES, reportById } from './catalog';
import { buildContext, derive, kitchenMetric, prepareFacts, prepMinutesOf, previousDerived, round2, type Fact, type ReportContext } from './context';
import { addDays, formatRangeLabel, localParts, shortDate, todayInTz } from './dates';
import { loadDataset } from './dataset';
import { changePct, fmtMinutes, fmtMoney, fmtNumber, fmtPercent, hourLabel } from './format';
import { buildInsights } from './insights';
import { resolvePeriod, restaurantTimeSettings } from './service';
import type { Filters, PeriodPreset } from './types';

export type AskNumber = { label: string; value: string };

export type AskAnswer = {
  question: string;
  direct: string;
  numbers: AskNumber[];
  insight: string;
  action: string;
  report?: { id: string; title: string; href: string };
  context: { from: string; to: string; label: string; tz: string; comparison?: string; filters: Filters };
  aiUsed: boolean;
  missing?: string;
  suggestions?: string[];
};

export const EXAMPLE_QUESTIONS = ASK_EXAMPLES;

const WEEKDAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WORD_NUMBERS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20 };

function detectRange(question: string, tz: string, fallback: { preset: PeriodPreset; from: string; to: string }): { from: string; to: string; preset: PeriodPreset; compareWithWeekday: string | null } {
  const q = question.toLowerCase();
  const today = todayInTz(tz);
  const wdCompare = q.match(/previous\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)/);
  const explicit = (): { from: string; to: string; preset: PeriodPreset } | null => {
    if (/day before yesterday/.test(q)) { const d = addDays(today, -2); return { from: d, to: d, preset: 'custom' }; }
    if (/yesterday/.test(q)) { const d = addDays(today, -1); return { from: d, to: d, preset: 'yesterday' }; }
    if (/\btoday\b/.test(q)) return { from: today, to: today, preset: 'today' };
    if (/this week/.test(q)) { const p = resolvePeriod({ preset: 'this_week', tz }); return { from: p.from, to: p.to, preset: 'this_week' }; }
    if (/last week|previous week/.test(q)) { const p = resolvePeriod({ preset: 'last_week', tz }); return { from: p.from, to: p.to, preset: 'last_week' }; }
    if (/this month/.test(q)) { const p = resolvePeriod({ preset: 'this_month', tz }); return { from: p.from, to: p.to, preset: 'this_month' }; }
    if (/last month|previous month/.test(q)) { const p = resolvePeriod({ preset: 'last_month', tz }); return { from: p.from, to: p.to, preset: 'last_month' }; }
    if (/last 7 days|past week/.test(q)) { const p = resolvePeriod({ preset: 'last_7', tz }); return { from: p.from, to: p.to, preset: 'last_7' }; }
    if (/last 30 days|past month/.test(q)) { const p = resolvePeriod({ preset: 'last_30', tz }); return { from: p.from, to: p.to, preset: 'last_30' }; }
    if (/last 90 days|past quarter/.test(q)) { const p = resolvePeriod({ preset: 'last_90', tz }); return { from: p.from, to: p.to, preset: 'last_90' }; }
    // "last monday" / "previous monday" on its own
    const wd = q.match(/(?:last|previous|past)\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)/);
    if (wd) {
      const targetDow = WEEKDAY_NAMES.indexOf(wd[1]);
      const todayDow = new Date(`${today}T00:00:00Z`).getUTCDay();
      let back = (todayDow - targetDow + 7) % 7;
      if (back === 0) back = 7;
      const d = addDays(today, -back);
      return { from: d, to: d, preset: 'custom' };
    }
    return null;
  };
  const explicitRange = explicit();
  const compareWithWeekday = wdCompare ? wdCompare[1] : null;
  if (explicitRange) return { ...explicitRange, compareWithWeekday };
  return { ...fallback, compareWithWeekday };
}

function weekdayDateBefore(weekday: string, today: string) {
  const targetDow = WEEKDAY_NAMES.indexOf(weekday);
  const todayDow = new Date(`${today}T00:00:00Z`).getUTCDay();
  let back = (todayDow - targetDow + 7) % 7;
  if (back === 0) back = 7;
  return addDays(today, -back);
}

function topItemsList(facts: Fact[], sortBy: 'qty' | 'net', limit: number) {
  const map = new Map<string, { label: string; qty: number; net: number; orders: Set<string> }>();
  for (const f of facts) {
    for (const it of f.items) {
      const key = it.menu_item_id ?? `name:${it.name}`;
      const line = (it.unit_price + it.modifier_total) * it.qty;
      const share = f.gross > 0 ? line / f.gross : 0;
      const cur = map.get(key) ?? { label: it.name, qty: 0, net: 0, orders: new Set<string>() };
      cur.qty += it.qty;
      cur.net += line - f.discount * share;
      cur.orders.add(f.order.id);
      map.set(key, cur);
    }
  }
  const list = [...map.values()].map((v) => ({ label: v.label, qty: v.qty, net: round2(v.net), orders: v.orders.size }));
  list.sort((a, c) => (sortBy === 'qty' ? c.qty - a.qty : c.net - a.net));
  return { list, totalQty: list.reduce((s, i) => s + i.qty, 0), totalNet: list.reduce((s, i) => s + i.net, 0), limit };
}

function reportLink(id: string, ctx: ReportContext) {
  const def = reportById(id);
  if (!def) return undefined;
  const params = new URLSearchParams();
  params.set('preset', ctx.preset === 'custom' ? 'custom' : ctx.preset);
  params.set('from', ctx.from);
  params.set('to', ctx.to);
  return { id, title: def.title, href: `/app/reports/r/${id}?${params.toString()}` };
}

function prepEntries(facts: Fact[], tz: string, hours?: [number, number]) {
  const out: { item: string; station: string; prep: number; hour: number }[] = [];
  for (const f of facts) {
    for (const it of f.items) {
      const m = prepMinutesOf(it);
      if (m === null) continue;
      const hour = localParts(it.created_at, tz)?.hour ?? 0;
      if (hours && (hour < hours[0] || hour > hours[1])) continue;
      out.push({ item: it.name, station: it.station, prep: m, hour });
    }
  }
  return out;
}

const NarrateSchema = z.object({
  direct: z.string(),
  insight: z.string(),
  action: z.string(),
});

function numericTokens(text: string) {
  return (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((t) => t.replace(/,/g, ''));
}

function isGrounded(generated: string, source: string) {
  const sourceTokens = new Set(numericTokens(source));
  return numericTokens(generated).every((t) => sourceTokens.has(t));
}

/** Used only to rephrase verified results. Returns null if the gateway is unavailable or the text introduces numbers not in the facts. */
async function narrate(answer: AskAnswer): Promise<{ direct: string; insight: string; action: string } | null> {
  if (!process.env.AI_GATEWAY_API_KEY && !process.env.VERCEL_OIDC_TOKEN) return null;
  try {
    const source = JSON.stringify({ direct: answer.direct, numbers: answer.numbers, insight: answer.insight, action: answer.action });
    const { output } = await generateText({
      model: 'openai/gpt-5.4-mini',
      instructions: [
        'You are the reporting analyst inside Xpress POS, a restaurant point-of-sale.',
        'Rewrite the verified facts in the user prompt into a short, plain-language answer for a restaurant owner.',
        'Use ONLY the numbers that appear in the verified facts. Never invent, estimate, multiply or round numbers differently.',
        'Keep the same currency amounts and percentages exactly as written, including their currency symbol.',
        'Do not claim that one event caused another. If facts say the cause is unknown, keep that.',
        'Reply with three short fields: direct (the answer, max 45 words), insight (what it means, max 35 words), action (one practical next step, max 30 words).',
      ].join(' '),
      prompt: `Owner question: ${answer.question}\n\nVerified facts (JSON):\n${source}`,
      output: Output.object({ schema: NarrateSchema }),
      abortSignal: AbortSignal.timeout(15000),
    });
    if (!output || !output.direct || !output.insight || !output.action) return null;
    if (!isGrounded(output.direct, source) || !isGrounded(output.insight, source) || !isGrounded(output.action, source)) return null;
    return { direct: output.direct, insight: output.insight, action: output.action };
  } catch {
    return null;
  }
}

export async function askQuestion(
  sb: SupabaseClient,
  profile: Row,
  input: { question: string; preset?: string | null; from?: string | null; to?: string | null },
): Promise<AskAnswer> {
  if (!profile.restaurant_id) throw new HttpError(403, 'No restaurant access');
  const restaurantId = String(profile.restaurant_id);
  const question = input.question.trim();
  if (question.length < 3 || question.length > 400) throw new HttpError(400, 'Ask a question between 3 and 400 characters.');
  const q = question.toLowerCase();

  const { timezone, currency } = await restaurantTimeSettings(sb, restaurantId);
  const fallbackPeriod = resolvePeriod({ preset: input.preset ?? 'yesterday', from: input.from ?? null, to: input.to ?? null, tz: timezone });
  const detected = detectRange(question, timezone, { preset: fallbackPeriod.preset, from: fallbackPeriod.from, to: fallbackPeriod.to });
  const explicitWeekday = detected.compareWithWeekday;
  const period = resolvePeriod({ preset: detected.preset, from: detected.from, to: detected.to, tz: timezone });
  const compareRequested = /compare|compared|versus|\bvs\b/.test(q);
  const weekdayDate = explicitWeekday ? weekdayDateBefore(explicitWeekday, todayInTz(timezone)) : null;
  const loadFrom = weekdayDate && weekdayDate < period.previousFrom ? weekdayDate : period.previousFrom;

  const { dataset } = await loadDataset(sb, profile, { from: period.from, to: period.to, previousFrom: loadFrom });
  const def = reportById('owner-dashboard')!;
  const ctx = buildContext({
    def, dataset, filters: {}, from: period.from, to: period.to, preset: period.preset, compare: true,
    previousFrom: period.previousFrom, previousTo: period.previousTo,
  });
  const cur = derive(ctx.current, ctx, ctx.liveOpen);
  const prev = previousDerived(ctx);
  const t = cur.totals;
  const pt = prev?.totals ?? null;
  const money = (v: number) => fmtMoney(round2(v), currency);
  const label = formatRangeLabel(period.from, period.to);
  const prevLabel = formatRangeLabel(period.previousFrom, period.previousTo);
  const insights = buildInsights(ctx);

  const baseContext = { from: period.from, to: period.to, label, tz: timezone, comparison: prevLabel, filters: {} as Filters };
  let answer: AskAnswer;

  const withReport = (id: string, partial: Omit<AskAnswer, 'question' | 'context' | 'aiUsed' | 'report'>): AskAnswer => ({
    question, context: baseContext, aiUsed: false, report: reportLink(id, ctx), ...partial,
  });

  // ---- intent detection (most specific first)
  if (/summary|overview|how (did|are|is) (we|my|the) (do|doing|business)|business summary|how's business|how is business/.test(q) && !/summary of (the )?day.*item/.test(q)) {
    const top = topItemsList(ctx.current.paid, 'qty', 3).list;
    const hourNet = new Array(24).fill(0);
    for (const f of ctx.current.paid) hourNet[f.hour] = round2(hourNet[f.hour] + f.net);
    const peakHour = hourNet.reduce((best, v, h) => (v > hourNet[best] ? h : best), 0);
    const change = pt ? changePct(t.net, pt.net) : null;
    const numbers: AskNumber[] = [
      { label: 'Net sales', value: money(t.net) },
      { label: 'Gross sales', value: money(t.gross) },
      { label: 'Completed orders', value: fmtNumber(t.orders) },
      { label: 'Average order value', value: money(t.aov) },
      { label: 'Discounts', value: money(t.discount) },
      { label: 'Tax collected', value: money(t.tax) },
      { label: 'Payment collections', value: money(t.collected) },
      { label: 'Cancelled / voided value', value: money(t.cancellationAmount) },
    ];
    if (top[0]) numbers.push({ label: 'Top item by quantity', value: `${top[0].label} (${top[0].qty} sold, ${money(top[0].net)})` });
    if (t.orders > 0) numbers.push({ label: 'Peak hour', value: `${hourLabel(peakHour)} (${money(hourNet[peakHour])})` });
    const changeText = change === null ? '' : ` That is ${change >= 0 ? 'up' : 'down'} ${fmtPercent(Math.abs(change))} against ${prevLabel} (${money(pt?.net ?? 0)}).`;
    answer = withReport('daily-sales-summary', {
      direct: `${ctx.dataset.restaurant.name} settled ${fmtNumber(t.orders)} bill${t.orders === 1 ? '' : 's'} for ${money(t.net)} in net sales on ${label}.${changeText}`,
      numbers,
      insight: t.orders === 0
        ? 'No settled bills fall in this period, so there is nothing to compare yet.'
        : `GroSS sales of ${money(t.gross)} became ${money(t.net)} after ${money(t.discount)} of discounts. ${money(t.collected)} was collected and ${money(t.cancellationAmount)} was lost to cancellations or voids.`.replace('GroSS', 'Gross'),
      action: insights.find((i) => i.severity === 'high')?.action ?? 'Open the Owner Dashboard to see the trends behind these numbers and drill into any metric.',
    });
  } else if (compareRequested && /sale|revenue|revenue|business|perform|collect/.test(q)) {
    let compareNet = pt?.net ?? 0;
    let compareLabel = prevLabel;
    let compareOrders = pt?.orders ?? 0;
    if (explicitWeekday && weekdayDate) {
      const dayFacts = prepareFacts(dataset, {}).filter((f) => f.paid && f.businessDate === weekdayDate);
      compareNet = round2(dayFacts.reduce((s, f) => s + f.net, 0));
      compareOrders = dayFacts.length;
      compareLabel = `${explicitWeekday[0].toUpperCase()}${explicitWeekday.slice(1)}, ${shortDate(weekdayDate)}`;
    }
    const delta = changePct(t.net, compareNet);
    answer = withReport('sales-period-comparison', {
      direct: delta === null
        ? `Net sales for ${label} were ${money(t.net)} (${fmtNumber(t.orders)} bills). There is no comparable sales figure for ${compareLabel} to calculate a change.`
        : `Net sales for ${label} were ${money(t.net)} (${fmtNumber(t.orders)} bills) — ${delta >= 0 ? 'up' : 'down'} ${fmtPercent(Math.abs(delta))} against ${compareLabel}, which made ${money(compareNet)} (${fmtNumber(compareOrders)} bills).`,
      numbers: [
        { label: label, value: money(t.net) },
        { label: compareLabel, value: money(compareNet) },
        { label: 'Difference', value: money(t.net - compareNet) },
        { label: 'Change', value: delta === null ? 'Not comparable' : `${delta >= 0 ? '+' : '−'}${fmtPercent(Math.abs(delta))}` },
        { label: 'Average order value', value: `${money(t.aov)} vs ${money(compareOrders > 0 ? compareNet / compareOrders : 0)}` },
      ],
      insight: delta === null
        ? 'A change can only be calculated when both periods have settled bills.'
        : `The gap comes from both bill count (${fmtNumber(t.orders)} vs ${fmtNumber(compareOrders)}) and average bill (${money(t.aov)} vs ${money(compareOrders > 0 ? compareNet / compareOrders : 0)}). Both are shown separately so you can see which moved more.`,
      action: 'Open Sales Period Comparison to see the day-by-day picture for the two periods.',
    });
  } else if (/(top|best|highest)[\w\s]*(sell|sold|item|dish)/.test(q) || /which (items|dishes) (sell|are selling) (the )?(most|best)/.test(q)) {
    const nMatch = q.match(/top\s+(\d+)/);
    const wordMatch = q.match(/top\s+([a-z]+)/);
    const limit = Math.min(10, nMatch ? Number(nMatch[1]) : wordMatch && WORD_NUMBERS[wordMatch[1]] ? WORD_NUMBERS[wordMatch[1]] : 5);
    const sortBy = /revenue|money|earn|income/.test(q) ? 'net' : 'qty';
    const { list, totalQty, totalNet } = topItemsList(ctx.current.paid, sortBy, limit);
    const top = list.slice(0, limit);
    answer = withReport(sortBy === 'net' ? 'item-revenue-contribution' : 'best-selling-items', {
      direct: top.length === 0
        ? `No items were sold on settled bills for ${label}.`
        : `Your top ${top.length} items for ${label} by ${sortBy === 'net' ? 'revenue' : 'quantity sold'}: ${top.map((i, idx) => `${idx + 1}. ${i.label} — ${fmtNumber(i.qty)} sold, ${money(i.net)}`).join('; ')}.`,
      numbers: top.map((i, idx) => ({ label: `#${idx + 1} ${i.label}`, value: `${fmtNumber(i.qty)} sold · ${money(i.net)}` })),
      insight: top.length === 0 ? 'Nothing to rank yet.' : `${top[0].label} alone accounts for ${fmtPercent(totalQty > 0 ? (top[0].qty / totalQty) * 100 : 0)} of items sold and ${fmtPercent(totalNet > 0 ? (top[0].net / totalNet) * 100 : 0)} of item revenue.`,
      action: 'Keep the top sellers available through peak hours and check their station load; open Item-Wise Sales for the full ranking.',
    });
  } else if (/declin|falling|losing|dropping.*(sale|item|dish)|slow(ing)? down/.test(q) && /item|dish|product|menu|sales/.test(q)) {
    if (!ctx.previous) {
      answer = withReport('item-wise-sales', { direct: `I need the period before ${label} to measure declining sales.`, numbers: [], insight: 'Declining items are found by comparing units sold in this period with the period before it.', action: 'Pick a period with previous data, such as this week or this month.' });
    } else {
      const curList = topItemsList(ctx.current.paid, 'qty', 500).list;
      const prevList = topItemsList(ctx.previous.paid, 'qty', 500).list;
      const prevMap = new Map(prevList.map((i) => [i.label, i]));
      const declines = curList.map((i) => ({ ...i, prevQty: prevMap.get(i.label)?.qty ?? 0 })).filter((i) => i.prevQty >= 3 && i.qty <= i.prevQty * 0.8).sort((a, c) => a.qty / a.prevQty - c.qty / c.prevQty).slice(0, 5);
      answer = withReport('slow-moving-items', {
        direct: declines.length === 0
          ? `No item sold meaningfully fewer units in ${label} than in ${prevLabel}.`
          : `Items losing momentum in ${label} against ${prevLabel}: ${declines.map((i) => `${i.label} (${fmtNumber(i.qty)} sold vs ${fmtNumber(i.prevQty)})`).join('; ')}.`,
        numbers: declines.map((i) => ({ label: i.label, value: `${fmtNumber(i.qty)} sold vs ${fmtNumber(i.prevQty)} previously` })),
        insight: 'These are simple period-over-period comparisons of units sold on settled bills; they show what changed, not why.',
        action: 'Check whether those items were out of stock or stuck at a station, then review their placement on the menu.',
      });
    }
  } else if (/peak|busiest|rush|best hour|busy hour/.test(q)) {
    const hourNet = new Array(24).fill(0);
    const hourBills = new Array(24).fill(0);
    for (const f of ctx.current.paid) { hourNet[f.hour] = round2(hourNet[f.hour] + f.net); hourBills[f.hour] += 1; }
    const ranked = hourNet.map((v, h) => ({ h, v, bills: hourBills[h] })).sort((a, c) => c.v - a.v).slice(0, 3);
    const totalNet = t.net;
    answer = withReport('peak-business-hours', {
      direct: t.orders === 0
        ? `No settled bills fall in ${label}.`
        : `Your busiest hour in ${label} is ${hourLabel(ranked[0].h)} with ${money(ranked[0].v)} in net sales from ${ranked[0].bills} bills${ranked[1] && ranked[1].v > 0 ? `, followed by ${hourLabel(ranked[1].h)} (${money(ranked[1].v)})` : ''}.`,
      numbers: ranked.filter((r) => r.v > 0).map((r, i) => ({ label: `#${i + 1} ${hourLabel(r.h)}`, value: `${money(r.v)} · ${r.bills} bills` })),
      insight: ranked[0] && totalNet > 0 ? `${fmtPercent((ranked[0].v / totalNet) * 100)} of net sales happens in your single busiest hour.` : 'Not enough settled bills to find a pattern.',
      action: 'Match staffing and kitchen prep to these hours; open Peak Business Hours for the full hourly picture.',
    });
  } else if (/(prepar|kitchen|cook|station).*(time|slow|long|delay|take)|how long.*(order|food|dish)/.test(q) || /(longest|slowest).*station/.test(q)) {
    if (!ctx.dataset.capabilities.kitchenTimestamps) {
      answer = withReport('average-food-preparation-time', {
        direct: 'I cannot calculate kitchen preparation time yet: Xpress POS has not captured any kitchen timestamps.',
        numbers: [],
        insight: 'Preparation time needs a real start and finish timestamp on each item. Xpress POS currently stores only when the item was added to the order.',
        action: 'Run supabase/reporting.sql once in Supabase. It adds preparing_at / ready_at timestamps and a trigger that records them from the next status change onwards; this question will then answer itself.',
        missing: 'Kitchen timestamps (preparing_at, ready_at on order items) — added by supabase/reporting.sql',
      });
    } else {
      const isLunch = /lunch/.test(q); const isDinner = /dinner|evening/.test(q);
      const windowHours: [number, number] | undefined = isLunch ? [12, 15] : isDinner ? [19, 23] : undefined;
      const entries = prepEntries(ctx.current.paid, timezone, windowHours);
      const overall = entries.length ? round2(entries.reduce((s, e) => s + e.prep, 0) / entries.length) : null;
      const byStation = new Map<string, { total: number; count: number; late: number }>();
      for (const e of entries) {
        const c = byStation.get(e.station) ?? { total: 0, count: 0, late: 0 };
        c.total += e.prep; c.count += 1; if (e.prep > ctx.dataset.settings.slaMinutes) c.late += 1;
        byStation.set(e.station, c);
      }
      const stations = [...byStation.entries()].map(([station, v]) => ({ station, avg: round2(v.total / v.count), count: v.count })).sort((a, c) => c.avg - a.avg);
      const kpi = kitchenMetric(ctx.current.paid, ctx.dataset.settings.slaMinutes);
      const windowText = isLunch ? ' during lunch hours (12–4 PM)' : isDinner ? ' during dinner hours (7–11 PM)' : '';
      const wantsStation = /station/.test(q) || /which.*(slow|long)/.test(q) || /slowest/.test(q);
      if (entries.length === 0 || stations.length === 0) {
        answer = withReport('average-food-preparation-time', {
          direct: `No kitchen items were marked ready${windowText} in ${label}, so there is no preparation time to report yet.`,
          numbers: [], insight: 'Timestamps are captured when items move to Preparing and then Ready.', action: 'Check the Kitchen screen and make sure items are moved through Preparing → Ready.',
        });
      } else if (wantsStation) {
        answer = withReport('average-food-preparation-time', {
          direct: `${stations[0].station} is your slowest station at ${fmtMinutes(stations[0].avg)} average preparation${windowText}: ${stations.map((s) => `${s.station} ${fmtMinutes(s.avg)}`).join(', ')}.`,
          numbers: stations.map((s) => ({ label: s.station, value: `${fmtMinutes(s.avg)} avg · ${s.count} items` })),
          insight: `Across ${entries.length} items, the average is ${fmtMinutes(overall ?? 0)} against a ${ctx.dataset.settings.slaMinutes}-minute target, with ${fmtPercent(kpi.onTimeRate ?? 0)} ready on time.`,
          action: `Watch ${stations[0].station} during peak hours; open Kitchen Station Workload to see how many items queue there.`,
        });
      } else {
        answer = withReport('average-food-preparation-time', {
          direct: `Average kitchen preparation time${windowText} in ${label} is ${fmtMinutes(overall ?? 0)} across ${entries.length} items${kpi.onTimeRate !== null ? `, with ${fmtPercent(kpi.onTimeRate)} ready within the ${ctx.dataset.settings.slaMinutes}-minute target` : ''}.`,
          numbers: [
            { label: 'Average preparation time', value: fmtMinutes(overall ?? 0) },
            { label: 'Items marked ready', value: fmtNumber(entries.length) },
            { label: 'Target', value: `${ctx.dataset.settings.slaMinutes} min` },
            { label: 'Ready within target', value: fmtPercent(kpi.onTimeRate ?? 0) },
            { label: 'Slowest station', value: `${stations[0].station} · ${fmtMinutes(stations[0].avg)}` },
          ],
          insight: 'Preparation time is measured from Preparing (or item creation) to Ready using real timestamps.',
          action: stations[0].avg > ctx.dataset.settings.slaMinutes ? `Focus on ${stations[0].station}; open Hourly Kitchen Preparation Time to find the slow hours.` : 'Preparation times are within target; keep an eye on the slowest station during peak hours.',
        });
      }
    }
  } else if (/cancel/.test(q)) {
    const byItem = new Map<string, { qty: number; value: number }>();
    for (const f of ctx.current.all) {
      for (const it of f.cancelledItems) {
        const cur = byItem.get(it.name) ?? { qty: 0, value: 0 };
        cur.qty += it.qty; cur.value += (it.unit_price + it.modifier_total) * it.qty;
        byItem.set(it.name, cur);
      }
    }
    const top = [...byItem.entries()].sort((a, c) => c[1].value - a[1].value).slice(0, 3);
    const rateDelta = pt ? t.cancellationRate - pt.cancellationRate : null;
    answer = withReport('cancelled-orders', {
      direct: `${fmtNumber(t.cancelledOrders)} order${t.cancelledOrders === 1 ? '' : 's'} cancelled in ${label} and ${fmtNumber(t.cancellationQty)} item${t.cancellationQty === 1 ? '' : 's'} were voided, worth ${money(t.cancellationAmount)} (${fmtPercent(t.cancellationRate)} of gross sales plus voids)${pt ? `. ${prevLabel} had ${money(pt.cancellationAmount)} cancelled (${fmtPercent(pt.cancellationRate)})` : ''}.`,
      numbers: [
        { label: 'Cancelled orders', value: fmtNumber(t.cancelledOrders) },
        { label: 'Voided item value', value: money(t.cancellationAmount) },
        { label: 'Cancellation rate', value: fmtPercent(t.cancellationRate) },
        ...(pt ? [{ label: 'Previous period', value: `${money(pt.cancellationAmount)} · ${fmtPercent(pt.cancellationRate)}` }] : []),
        ...(rateDelta !== null ? [{ label: 'Change in rate', value: `${rateDelta >= 0 ? '+' : '−'}${Math.abs(rateDelta).toFixed(1)} percentage points` }] : []),
        ...top.map(([name, v]) => ({ label: name, value: `${fmtNumber(v.qty)} cancelled · ${money(v.value)}` })),
      ],
      insight: "Xpress POS does not record a cancellation reason, so the data shows how much and where cancellations happened, not why. The change in rate is a factual comparison, not a proven cause.",
      action: 'Open Cancelled Orders and Item Cancellation to see which items and staff logins were involved, then confirm the reason with the team.',
    });
  } else if (/discount|offer|promo/.test(q)) {
    const byType: Record<string, number> = {};
    const byStaff = new Map<string, number>();
    for (const f of ctx.current.paid) {
      if (f.discountAmount > 0) byType[f.order.discount_type] = round2((byType[f.order.discount_type] ?? 0) + f.discountAmount);
      if (f.loyaltyDiscount > 0) byType.loyalty = round2((byType.loyalty ?? 0) + f.loyaltyDiscount);
      byStaff.set(f.staffName, round2((byStaff.get(f.staffName) ?? 0) + f.discount));
    }
    const topStaff = [...byStaff.entries()].sort((a, c) => c[1] - a[1]).slice(0, 3).filter(([, v]) => v > 0);
    const change = pt ? t.discountRate - pt.discountRate : null;
    answer = withReport('discount-summary', {
      direct: `You gave ${money(t.discount)} in discounts in ${label}, which is ${fmtPercent(t.discountRate)} of gross sales${pt ? ` (previous period: ${money(pt.discount)} · ${fmtPercent(pt.discountRate)})` : ''}.`,
      numbers: [
        { label: 'Total discounts', value: money(t.discount) },
        { label: 'Bill-level discounts', value: money(t.discountAmount) },
        { label: 'Loyalty redemptions', value: money(t.loyaltyDiscount) },
        { label: 'Discount rate', value: fmtPercent(t.discountRate) },
        ...(change !== null ? [{ label: 'Change vs previous period', value: `${change >= 0 ? '+' : '−'}${Math.abs(change).toFixed(1)} percentage points` }] : []),
        ...Object.entries(byType).map(([k, v]) => ({ label: k === 'loyalty' ? 'Loyalty points' : `${k[0].toUpperCase()}${k.slice(1)} discount`, value: money(v) })),
        ...topStaff.map(([name, v]) => ({ label: `Given by ${name}`, value: money(v) })),
      ],
      insight: 'Discounts come straight off margin. Whether they bring extra orders or simply reduce the bill on orders that would have happened anyway cannot be seen from the data alone.',
      action: 'Open Discount Summary by staff and order type to check whether discounts cluster on particular logins or channels.',
    });
  } else if (/payment|paid|upi|cash|card|collect/.test(q) && /(method|mode|most|which|frequently|split|how much.*collect|collection)/.test(q)) {
    const byMethod = new Map<string, { amount: number; lines: number }>();
    for (const f of ctx.current.paid) for (const p of f.order.payments) {
      const cur = byMethod.get(p.method) ?? { amount: 0, lines: 0 };
      cur.amount = round2(cur.amount + p.amount); cur.lines += 1;
      byMethod.set(p.method, cur);
    }
    const list = [...byMethod.entries()].sort((a, c) => c[1].amount - a[1].amount);
    const total = list.reduce((s, [, v]) => s + v.amount, 0);
    const names: Record<string, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', other: 'Other' };
    answer = withReport('payment-collection-by-method', {
      direct: list.length === 0
        ? `No payments were collected in ${label}.`
        : `${names[list[0][0]] ?? list[0][0]} is the most used payment method in ${label}: ${money(list[0][1].amount)} (${fmtPercent(total > 0 ? (list[0][1].amount / total) * 100 : 0)} of ${money(total)} collected) across ${list[0][1].lines} payment lines.`,
      numbers: [
        ...list.map(([m, v]) => ({ label: names[m] ?? m, value: `${money(v.amount)} · ${fmtPercent(total > 0 ? (v.amount / total) * 100 : 0)} · ${v.lines} payments` })),
        { label: 'Total collected', value: money(total) },
      ],
      insight: 'Collections equal the payment lines recorded at settlement; split bills are counted once per line, so the total is never double counted.',
      action: 'Open Payments by Method to see the daily trend and the split-payment report.',
    });
  } else if (/average.*(bill|order|value)|\baov\b/.test(q)) {
    const change = pt ? changePct(t.aov, pt.aov) : null;
    answer = withReport('average-order-value', {
      direct: `Average order value in ${label} is ${money(t.aov)} across ${fmtNumber(t.orders)} settled bills${change !== null ? `, ${change >= 0 ? 'up' : 'down'} ${fmtPercent(Math.abs(change))} against ${prevLabel} (${money(pt?.aov ?? 0)})` : ''}.`,
      numbers: [
        { label: 'Average order value', value: money(t.aov) },
        { label: 'Net sales', value: money(t.net) },
        { label: 'Completed orders', value: fmtNumber(t.orders) },
        { label: 'Average items per order', value: fmtNumber(t.avgItems) },
        ...(pt ? [{ label: `Previous period (${prevLabel})`, value: money(pt.aov) }] : []),
      ],
      insight: 'Average order value is net sales ÷ completed bills. Growth can come from more items per bill or higher-priced items.',
      action: 'Open Average Order Value Report to compare order types and days.',
    });
  } else if (/employee|staff|cashier|who.*(order|process|sold|handle)|highest.*order/.test(q)) {
    const byStaff = new Map<string, { name: string; orders: number; net: number }>();
    for (const f of ctx.current.paid) {
      const cur = byStaff.get(f.staffId) ?? { name: f.staffName, orders: 0, net: 0 };
      cur.orders += 1; cur.net = round2(cur.net + f.net);
      byStaff.set(f.staffId, cur);
    }
    const list = [...byStaff.values()].sort((a, c) => c.orders - a.orders);
    answer = withReport('orders-processed-by-employee', {
      direct: list.length === 0
        ? `No settled bills fall in ${label}.`
        : `${list[0].name} processed the highest number of orders in ${label}: ${fmtNumber(list[0].orders)} settled bills worth ${money(list[0].net)}.`,
      numbers: list.slice(0, 5).map((s) => ({ label: s.name, value: `${fmtNumber(s.orders)} bills · ${money(s.net)}` })),
      insight: 'Staff attribution uses the login that created the order; Xpress POS does not record a separate cashier at settlement.',
      action: 'Open Sales by Cashier and Discounts Given by Staff to compare performance beyond bill count.',
    });
  } else if (/improve|suggest|recommend|what should i|advice|increase.*(revenue|sales)|grow/.test(q)) {
    const actionable = insights.filter((i) => i.severity === 'high' || i.severity === 'medium' || i.severity === 'low');
    const top = actionable.slice(0, 3);
    answer = withReport('owner-dashboard', {
      direct: top.length === 0
        ? `Nothing urgent stands out for ${label}: ${fmtNumber(t.orders)} bills, ${money(t.net)} net sales, ${fmtPercent(t.discountRate)} discount rate${cur.kitchen.avgPrep !== null ? ` and ${fmtMinutes(cur.kitchen.avgPrep)} average preparation time` : ''}.`
        : `For ${label}, the biggest levers are: ${top.map((i, idx) => `${idx + 1}) ${i.title}`).join('; ')}.`,
      numbers: [
        { label: 'Net sales', value: money(t.net) },
        { label: 'Completed orders', value: fmtNumber(t.orders) },
        { label: 'Average order value', value: money(t.aov) },
        { label: 'Discount rate', value: fmtPercent(t.discountRate) },
        { label: 'Cancellation value', value: money(t.cancellationAmount) },
        ...(cur.kitchen.avgPrep !== null ? [{ label: 'Avg preparation time', value: fmtMinutes(cur.kitchen.avgPrep) }] : []),
        ...top.map((i) => ({ label: i.title, value: i.evidence })),
      ],
      insight: 'Suggestions are generated from alerts that passed minimum sample sizes on your own records. They describe what the data shows, not a guaranteed outcome.',
      action: top.length ? top.map((i) => i.action).join(' ') : 'Keep the current playbook and review again with a wider date range.',
    });
  } else if (/how much.*(sell|sold|sale|revenue|earn|make)|sale[s]?\b|revenue/.test(q)) {
    const change = pt ? changePct(t.net, pt.net) : null;
    const changeText = change === null ? '' : ` That is ${change >= 0 ? 'up' : 'down'} ${fmtPercent(Math.abs(change))} against ${prevLabel} (${money(pt?.net ?? 0)}).`;
    answer = withReport('daily-sales-summary', {
      direct: `Net sales for ${label} were ${money(t.net)} from ${fmtNumber(t.orders)} settled bills.${changeText}`,
      numbers: [
        { label: 'Net sales', value: money(t.net) },
        { label: 'Gross sales', value: money(t.gross) },
        { label: 'Discounts', value: money(t.discount) },
        { label: 'Tax collected', value: money(t.tax) },
        { label: 'Completed orders', value: fmtNumber(t.orders) },
        { label: 'Average order value', value: money(t.aov) },
        ...(pt ? [{ label: `Previous period (${prevLabel})`, value: money(pt.net) }] : []),
      ],
      insight: 'Net sales exclude tax and service charge and are counted on the business date the bill was settled.',
      action: 'Open Daily Sales Summary to see the day-by-day breakdown and drill into any day.',
    });
  } else {
    answer = {
      question, context: baseContext, aiUsed: false, report: reportLink('owner-dashboard', ctx),
      direct: 'I can answer questions about your own Xpress POS data — sales, top items, peak hours, kitchen preparation time, cancellations, discounts, payment methods and staff performance.',
      numbers: [
        { label: `Net sales · ${label}`, value: money(t.net) },
        { label: `Completed orders · ${label}`, value: fmtNumber(t.orders) },
      ],
      insight: 'Questions are answered from verified report calculations over your restaurant’s records, never from estimates.',
      action: 'Try one of the suggested questions below, for example: which are my top five selling items this month?',
      suggestions: EXAMPLE_QUESTIONS.slice(0, 6),
    };
  }

  // Optional AI phrasing: only rephrases verified facts and is rejected if it introduces unverified numbers.
  if (!answer.missing && answer.numbers.length > 0) {
    const narrated = await narrate(answer);
    if (narrated) {
      answer = { ...answer, direct: narrated.direct, insight: narrated.insight, action: narrated.action, aiUsed: true };
    }
  }
  return answer;
}

// Re-exported for callers that only need type-safe metric snapshots (used by the summary endpoint).
export { EXAMPLE_QUESTIONS as ASK_EXAMPLES };
