import { isIsoDate } from './dates';
import { parseFilters } from './service';
import type { ReportState } from './types';

const PRESETS = ['today', 'yesterday', 'this_week', 'last_week', 'this_month', 'last_month', 'last_7', 'last_30', 'last_90', 'custom'];

export function isMissingTableError(error: { code?: string; message?: string } | null | undefined) {
  if (!error) return false;
  const code = error.code ?? '';
  if (code === '42P01' || code === 'PGRST205' || code === 'PGRST204') return true;
  return /could not find the table|does not exist|schema cache/i.test(error.message ?? '');
}

/** Only keeps the known report-view fields, with bounded sizes. Unknown input is dropped. */
export function sanitizeState(raw: unknown): ReportState {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const filtersRaw = (input.filters && typeof input.filters === 'object' ? input.filters : {}) as Record<string, string | null | undefined>;
  const filters = parseFilters({
    orderType: typeof filtersRaw.orderType === 'string' ? filtersRaw.orderType : null,
    payment: typeof filtersRaw.payment === 'string' ? filtersRaw.payment : null,
    orderStatus: typeof filtersRaw.orderStatus === 'string' ? filtersRaw.orderStatus : null,
    staff: typeof filtersRaw.staff === 'string' ? filtersRaw.staff.slice(0, 64) : null,
    station: typeof filtersRaw.station === 'string' ? filtersRaw.station.slice(0, 80) : null,
    category: typeof filtersRaw.category === 'string' ? filtersRaw.category.slice(0, 64) : null,
    item: typeof filtersRaw.item === 'string' ? filtersRaw.item.slice(0, 64) : null,
    date: typeof filtersRaw.date === 'string' ? filtersRaw.date : null,
    hour: typeof filtersRaw.hour === 'string' || typeof filtersRaw.hour === 'number' ? String(filtersRaw.hour) : null,
  });
  const preset = typeof input.preset === 'string' && PRESETS.includes(input.preset) ? input.preset : undefined;
  const from = typeof input.from === 'string' && isIsoDate(input.from) ? input.from : undefined;
  const to = typeof input.to === 'string' && isIsoDate(input.to) ? input.to : undefined;
  const compare = input.compare === true;
  const columns = Array.isArray(input.columns)
    ? input.columns.filter((c): c is string => typeof c === 'string' && c.length > 0 && c.length <= 64).slice(0, 80)
    : undefined;
  const chart = typeof input.chart === 'string' && input.chart.length <= 24 ? input.chart : undefined;
  const state: ReportState = { filters };
  if (preset) state.preset = preset;
  if (from && to && preset === 'custom') { state.from = from; state.to = to; }
  if (compare) state.compare = true;
  if (columns && columns.length) state.columns = columns;
  if (chart) state.chart = chart;
  return state;
}

export function stateToQuery(state: ReportState) {
  const params = new URLSearchParams();
  if (state.preset) params.set('preset', state.preset);
  if (state.preset === 'custom' && state.from && state.to) { params.set('from', state.from); params.set('to', state.to); }
  if (state.compare) params.set('compare', '1');
  for (const [k, v] of Object.entries(state.filters ?? {})) {
    if (typeof v === 'string' && v !== '') params.set(k, v);
  }
  return params.toString();
}

export function cleanName(raw: unknown) {
  const name = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
  return name.length >= 1 && name.length <= 80 ? name : null;
}
