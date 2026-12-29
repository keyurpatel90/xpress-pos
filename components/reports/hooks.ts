'use client';
import useSWR from 'swr';
import type { FilterKey, ReportResult } from '@/lib/reports/types';
import { FILTER_KEYS, type ViewState } from './view';

export type Option = { value: string; label: string };

export type MetaResponse = {
  options: Record<'orderType' | 'payment' | 'orderStatus' | 'staff' | 'station' | 'category' | 'item', Option[]>;
  settings: {
    persisted: boolean;
    slaMinutes: number;
    alertSensitivity: 'low' | 'medium' | 'high';
    businessDayCloseMinutes: number;
    defaultPreset: string;
  };
  capabilities: { savedReports: boolean };
};

export type SavedResponse = {
  ready: boolean;
  message?: string;
  saved: {
    id: string; name: string; report_id: string; filters: { filters?: Record<string, string>; preset?: string; from?: string; to?: string; compare?: boolean; columns?: string[]; chart?: string };
    columns: string[] | null; chart: string | null; is_favourite: boolean; created_at: string; updated_at: string;
  }[];
  recent: { report_id: string; filters: { filters?: Record<string, string>; preset?: string; from?: string; to?: string; compare?: boolean }; viewed_at: string }[];
};

export async function fetcher<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((json as { error?: string }).error || `Request failed (${res.status})`);
  return json as T;
}

export function useMeta() {
  const { data, error, isLoading, mutate } = useSWR<MetaResponse>('/api/reports/meta', fetcher, { revalidateOnFocus: false, revalidateOnReconnect: false });
  return { meta: data, metaError: error as Error | undefined, metaLoading: isLoading, reloadMeta: mutate };
}

export function useSavedReports() {
  const { data, error, isLoading, mutate } = useSWR<SavedResponse>('/api/reports/saved', fetcher, { revalidateOnFocus: false });
  return { saved: data, savedError: error as Error | undefined, savedLoading: isLoading, reloadSaved: mutate };
}

export function runQueryString(id: string, view: Pick<ViewState, 'preset' | 'from' | 'to' | 'compare' | 'filters' | 'sort' | 'dir' | 'q' | 'page'>, extras?: { all?: boolean }): string {
  const sp = new URLSearchParams();
  sp.set('id', id);
  sp.set('preset', view.preset);
  if (view.preset === 'custom' && view.from && view.to) { sp.set('from', view.from); sp.set('to', view.to); }
  if (view.compare) sp.set('compare', '1');
  for (const key of FILTER_KEYS) {
    const value = view.filters[key as keyof typeof view.filters];
    if (value) sp.set(key, String(value));
  }
  if (view.sort) sp.set('sort', view.sort);
  if (view.dir) sp.set('dir', view.dir);
  if (view.q) sp.set('q', view.q);
  if (view.page > 1) sp.set('page', String(view.page));
  if (extras?.all) sp.set('all', '1');
  return sp.toString();
}

export function useReportResult(reportId: string | undefined, view: ViewState, enabled = true, extra = '') {
  const key = reportId && enabled ? `/api/reports/run?${runQueryString(reportId, view)}${extra}` : null;
  const { data, error, isLoading, isValidating, mutate } = useSWR<ReportResult>(key, fetcher, {
    revalidateOnFocus: false, revalidateOnReconnect: false, keepPreviousData: true,
  });
  return { result: data, error: error as Error | undefined, loading: isLoading, validating: isValidating, reload: mutate };
}

export function filterOptionsFor(meta: MetaResponse | undefined, keys: FilterKey[]): { key: FilterKey; label: string; options: Option[] }[] {
  if (!meta) return [];
  const labels: Record<string, string> = {
    orderType: 'Order type', station: 'Kitchen station', category: 'Menu category', item: 'Menu item',
    payment: 'Payment method', staff: 'Cashier', orderStatus: 'Order status',
  };
  return keys.map((key) => ({ key, label: labels[key] ?? key, options: meta.options[key as keyof MetaResponse['options']] ?? [] }));
}
