import type { SupabaseClient } from '@supabase/supabase-js';
import { HttpError } from '@/lib/auth';
import type { Row } from '@/lib/types';
import { reportById } from './catalog';
import { buildContext } from './context';
import { isIsoDate, previousRange, resolvePreset } from './dates';
import { loadDataset, type Dataset } from './dataset';
import { runReport } from './engine';
import type { Filters, PeriodPreset, ReportMeta, ReportQuery, ReportResult } from './types';

const PRESET_IDS: PeriodPreset[] = ['today', 'yesterday', 'this_week', 'last_week', 'this_month', 'last_month', 'last_7', 'last_30', 'last_90', 'custom'];
const ORDER_TYPES = ['dine_in', 'takeaway', 'delivery'];
const PAYMENTS = ['cash', 'upi', 'card', 'other'];
const STATUSES = ['paid', 'open', 'cancelled'];

function clean(value: string | null | undefined, max = 80) {
  const v = (value ?? '').trim();
  return v.length > 0 && v.length <= max ? v : '';
}

export function parseFilters(input: Record<string, string | null | undefined>): Filters {
  const f: Filters = {};
  const orderType = clean(input.orderType, 20);
  if (ORDER_TYPES.includes(orderType)) f.orderType = orderType;
  const payment = clean(input.payment, 20);
  if (PAYMENTS.includes(payment)) f.payment = payment;
  const orderStatus = clean(input.orderStatus, 20);
  if (STATUSES.includes(orderStatus)) f.orderStatus = orderStatus;
  const staff = clean(input.staff, 64);
  if (staff) f.staff = staff;
  const station = clean(input.station, 80);
  if (station) f.station = station;
  const category = clean(input.category, 64);
  if (category) f.category = category;
  const item = clean(input.item, 64);
  if (item) f.item = item;
  const date = clean(input.date, 10);
  if (isIsoDate(date)) f.date = date;
  const hourRaw = clean(input.hour, 3);
  if (hourRaw !== '' && /^\d{1,2}$/.test(hourRaw) && Number(hourRaw) >= 0 && Number(hourRaw) <= 23) f.hour = String(Number(hourRaw));
  return f;
}

export function parseQuery(input: Record<string, string | null | undefined>): ReportQuery {
  const dir = input.dir === 'asc' ? 'asc' : input.dir === 'desc' ? 'desc' : undefined;
  const sort = clean(input.sort, 64) || undefined;
  const q = clean(input.q, 120) || undefined;
  const pageRaw = Number(input.page);
  const pageSizeRaw = Number(input.pageSize);
  return {
    sort,
    dir,
    q,
    page: Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : undefined,
    pageSize: Number.isFinite(pageSizeRaw) && pageSizeRaw >= 5 ? Math.min(200, Math.floor(pageSizeRaw)) : undefined,
  };
}

export async function restaurantTimeSettings(sb: SupabaseClient, restaurantId: string) {
  const [restaurantRes, settingsRes] = await Promise.all([
    sb.from('restaurants').select('timezone, currency_code').eq('id', restaurantId).maybeSingle(),
    sb.from('report_settings').select('business_day_close_minutes, sla_minutes, alert_sensitivity').eq('restaurant_id', restaurantId).maybeSingle(),
  ]);
  const r = (restaurantRes.data ?? {}) as Row;
  const s = (settingsRes.data ?? {}) as Row;
  return {
    timezone: String(r.timezone || 'Asia/Kolkata'),
    currency: String(r.currency_code || 'INR'),
    closeMinutes: Math.min(720, Math.max(0, Number(s.business_day_close_minutes) || 0)),
  };
}

export type ResolvedPeriod = { preset: PeriodPreset; from: string; to: string; previousFrom: string; previousTo: string };

export function resolvePeriod(args: { preset?: string | null; from?: string | null; to?: string | null; tz: string; now?: Date }): ResolvedPeriod {
  let preset: PeriodPreset = 'today';
  if (args.preset && PRESET_IDS.includes(args.preset as PeriodPreset)) preset = args.preset as PeriodPreset;
  else if (args.from && args.to) preset = 'custom';

  let from: string;
  let to: string;
  if (preset === 'custom') {
    if (!isIsoDate(args.from) || !isIsoDate(args.to)) throw new HttpError(400, 'Choose a valid start and end date.');
    if (args.from > args.to) throw new HttpError(400, 'The start date must be on or before the end date.');
    const days = Math.round((Date.parse(`${args.to}T00:00:00Z`) - Date.parse(`${args.from}T00:00:00Z`)) / 86400000) + 1;
    if (days > 366) throw new HttpError(400, 'Choose a date range of 366 days or less.');
    from = args.from;
    to = args.to;
  } else {
    const resolved = resolvePreset(preset, args.tz, args.now);
    from = resolved.from;
    to = resolved.to;
  }
  const prev = previousRange(from, to);
  return { preset, from, to, previousFrom: prev.from, previousTo: prev.to };
}

export type ExecutedReport = { result: ReportResult; dataset: Dataset };

export async function executeReport(sb: SupabaseClient, profile: Row, params: URLSearchParams): Promise<ExecutedReport> {
  if (!profile.restaurant_id) throw new HttpError(403, 'No restaurant access');
  const id = clean(params.get('id'), 80);
  const def = reportById(id);
  if (!def) throw new HttpError(404, 'Report not found');

  const restaurantId = String(profile.restaurant_id);
  const { timezone } = await restaurantTimeSettings(sb, restaurantId);
  const period = resolvePeriod({ preset: params.get('preset'), from: params.get('from'), to: params.get('to'), tz: timezone });

  const rawFilters: Record<string, string | null> = {};
  for (const key of ['orderType', 'payment', 'orderStatus', 'staff', 'station', 'category', 'item', 'date', 'hour']) rawFilters[key] = params.get(key);
  const filters = parseFilters(rawFilters);
  const query = parseQuery({
    sort: params.get('sort'), dir: params.get('dir'), q: params.get('q'), page: params.get('page'), pageSize: params.get('pageSize'),
  });
  if (params.get('all') === '1') query.pageSize = 0;
  const compare = params.get('compare') === '1';

  const { dataset, truncated } = await loadDataset(sb, profile, {
    from: period.from, to: period.to, previousFrom: period.previousFrom,
  });
  const sens = params.get('sensitivity');
  if (sens === 'low' || sens === 'medium' || sens === 'high') {
    dataset.settings.sensitivity = sens;
  }
  // Re-resolve the period with the dataset's own timezone if the restaurant row differed.
  const resolvedPeriod = dataset.restaurant.timezone === timezone
    ? period
    : resolvePeriod({ preset: period.preset, from: period.from, to: period.to, tz: dataset.restaurant.timezone });

  const ctx = buildContext({
    def, dataset, filters, from: resolvedPeriod.from, to: resolvedPeriod.to, preset: resolvedPeriod.preset, compare,
    previousFrom: resolvedPeriod.previousFrom, previousTo: resolvedPeriod.previousTo, truncated,
  });
  const result = runReport(ctx, query);
  return { result, dataset };
}

/** Server-side authorisation: reports need an active plan with the reports feature. */
export async function assertReportsEnabled(sb: SupabaseClient) {
  const { data } = await sb.rpc('get_access');
  const access = (data ?? {}) as Row;
  const features = (access.features ?? {}) as Record<string, boolean>;
  if (access.locked) throw new HttpError(402, 'Your plan has ended. Renew your plan to use the Reporting Centre.');
  if (features.reports === false) throw new HttpError(403, 'The Reporting Centre is available on a paid plan. Upgrade to unlock reports and AI insights.');
}

export function reportDefOrThrow(id: string): ReportMeta {
  const def = reportById(id);
  if (!def) throw new HttpError(404, 'Report not found');
  return def;
}
