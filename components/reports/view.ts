'use client';
import { useCallback, useMemo } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { isIsoDate } from '@/lib/reports/dates';
import type { Filters, PeriodPreset } from '@/lib/reports/types';

export const PRESET_OPTIONS: { id: PeriodPreset; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'this_week', label: 'This week' },
  { id: 'last_week', label: 'Last week' },
  { id: 'this_month', label: 'This month' },
  { id: 'last_month', label: 'Last month' },
  { id: 'last_7', label: 'Last 7 days' },
  { id: 'last_30', label: 'Last 30 days' },
  { id: 'last_90', label: 'Last 90 days' },
  { id: 'custom', label: 'Custom range' },
];

const PRESETS = PRESET_OPTIONS.map((p) => p.id);
export const FILTER_KEYS: (keyof Filters)[] = ['orderType', 'payment', 'staff', 'orderStatus', 'station', 'category', 'item', 'date', 'hour'];

export type ViewState = {
  preset: PeriodPreset;
  from?: string;
  to?: string;
  compare: boolean;
  filters: Filters;
  sort?: string;
  dir?: 'asc' | 'desc';
  q?: string;
  page: number;
  report?: string;
  saved?: string;
};

const ENUMS: Record<string, string[]> = {
  orderType: ['dine_in', 'takeaway', 'delivery'],
  payment: ['cash', 'upi', 'card', 'other'],
  orderStatus: ['paid', 'open', 'cancelled'],
};

export function parseView(sp: URLSearchParams): ViewState {
  const rawPreset = sp.get('preset');
  const from = sp.get('from');
  const to = sp.get('to');
  let preset: PeriodPreset = 'today';
  if (rawPreset && PRESETS.includes(rawPreset as PeriodPreset)) preset = rawPreset as PeriodPreset;
  else if (isIsoDate(from) && isIsoDate(to)) preset = 'custom';
  if (preset === 'custom' && !(isIsoDate(from) && isIsoDate(to))) preset = 'today';

  const filters: Filters = {};
  for (const key of FILTER_KEYS) {
    const value = sp.get(key);
    if (!value) continue;
    if (ENUMS[key] && !ENUMS[key].includes(value)) continue;
    if (key === 'date' && !isIsoDate(value)) continue;
    if (key === 'hour' && !/^\d{1,2}$/.test(value)) continue;
    if (value.length > 80) continue;
    filters[key] = value;
  }
  const sort = sp.get('sort')?.slice(0, 64) || undefined;
  const dir = sp.get('dir') === 'asc' ? 'asc' : sp.get('dir') === 'desc' ? 'desc' : undefined;
  const q = sp.get('q')?.slice(0, 120) || undefined;
  const pageRaw = Number(sp.get('page'));
  return {
    preset,
    from: preset === 'custom' ? from ?? undefined : undefined,
    to: preset === 'custom' ? to ?? undefined : undefined,
    compare: sp.get('compare') === '1',
    filters,
    sort,
    dir,
    q,
    page: Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1,
    report: sp.get('report') || undefined,
    saved: sp.get('saved') || undefined,
  };
}

export function viewToQuery(v: ViewState): string {
  const sp = new URLSearchParams();
  sp.set('preset', v.preset);
  if (v.preset === 'custom' && v.from && v.to) { sp.set('from', v.from); sp.set('to', v.to); }
  if (v.compare) sp.set('compare', '1');
  for (const key of FILTER_KEYS) {
    const value = v.filters[key];
    if (value) sp.set(key, value);
  }
  if (v.report) sp.set('report', v.report);
  if (v.saved) sp.set('saved', v.saved);
  if (v.sort) sp.set('sort', v.sort);
  if (v.dir) sp.set('dir', v.dir);
  if (v.q) sp.set('q', v.q);
  if (v.page > 1) sp.set('page', String(v.page));
  return sp.toString();
}

export function useView() {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const raw = sp.toString();
  const view = useMemo(() => parseView(new URLSearchParams(raw)), [raw]);
  const setView = useCallback((patch: Partial<ViewState>) => {
    const merged: ViewState = { ...view, ...patch };
    if (patch.filters || patch.preset !== undefined || patch.from !== undefined || patch.to !== undefined || patch.compare !== undefined || patch.q !== undefined || patch.sort !== undefined || patch.report !== undefined) {
      if (patch.page === undefined) merged.page = 1;
    }
    const qs = viewToQuery(merged);
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [pathname, router, view]);
  return { view, setView, pathname };
}

export function buildReportHref(reportId: string, base: ViewState, patch: Partial<ViewState> = {}) {
  const merged: ViewState = {
    ...base,
    report: undefined,
    sort: undefined,
    dir: undefined,
    q: undefined,
    page: 1,
    ...patch,
    filters: { ...(patch.filters ?? base.filters) },
  };
  const qs = viewToQuery(merged);
  return qs ? `/app/reports/r/${reportId}?${qs}` : `/app/reports/r/${reportId}`;
}

export function stateToQuery(state: { filters?: Filters; preset?: string; from?: string; to?: string; compare?: boolean }): string {
  const sp = new URLSearchParams();
  const preset = state.preset ?? 'today';
  sp.set('preset', preset);
  if (preset === 'custom' && state.from && state.to) { sp.set('from', state.from); sp.set('to', state.to); }
  if (state.compare) sp.set('compare', '1');
  for (const [k, value] of Object.entries(state.filters ?? {})) if (value) sp.set(k, String(value));
  return sp.toString();
}

export { isIsoDate };
