'use client';
import { useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/Icon';
import { Select } from '@/components/ui';
import { hourLabel } from '@/lib/reports/format';
import type { FilterKey, Filters } from '@/lib/reports/types';
import { FILTER_KEYS, PRESET_OPTIONS, type ViewState } from './view';
import type { MetaResponse } from './hooks';

const FILTER_LABELS: Record<string, string> = {
  orderType: 'Order type', payment: 'Payment method', staff: 'Cashier', orderStatus: 'Order status',
  station: 'Kitchen station', category: 'Menu category', item: 'Menu item', date: 'Business date', hour: 'Hour',
};

export function FilterBar({
  filterKeys, meta, view, period, onApply, onRefresh, validating,
}: {
  filterKeys: FilterKey[];
  meta: MetaResponse | undefined;
  view: ViewState;
  period?: { from: string; to: string };
  onApply: (patch: Partial<ViewState>) => void;
  onRefresh: () => void;
  validating?: boolean;
}) {
  const optionsByKey = useMemo(() => {
    const map = new Map<string, { value: string; label: string }[]>();
    if (meta) {
      for (const [key, list] of Object.entries(meta.options)) map.set(key, list);
    }
    return map;
  }, [meta]);

  const selectKeys = FILTER_KEYS.filter((k): k is Exclude<keyof Filters, 'date' | 'hour'> => k !== 'date' && k !== 'hour' && filterKeys.includes(k as FilterKey));
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});

  useEffect(() => {
    const next: Record<string, string> = {};
    for (const k of selectKeys) next[k] = view.filters[k] ?? '';
    setDraft(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.filters, filterKeys.join(',')]);

  const draftActive = selectKeys.filter((k) => draft[k]).length;
  const activeKeys = FILTER_KEYS.filter((k) => view.filters[k]);
  const clearFilters = () => onApply({ filters: {} });
  const applyDraft = () => {
    const next: Filters = {};
    for (const k of FILTER_KEYS) {
      if (k === 'date' || k === 'hour') { if (view.filters[k]) next[k] = view.filters[k]; continue; }
      if (draft[k]) next[k] = draft[k];
    }
    onApply({ filters: next });
    setOpen(false);
  };
  const removeFilter = (key: keyof Filters) => {
    const next: Filters = { ...view.filters };
    delete next[key];
    onApply({ filters: next });
  };
  const changePreset = (preset: ViewState['preset']) => {
    if (preset === 'custom') {
      const from = view.from ?? period?.from ?? '';
      const to = view.to ?? period?.to ?? from;
      onApply({ preset: 'custom', from, to });
    } else {
      onApply({ preset, from: undefined, to: undefined });
    }
  };

  return (
    <div className="rp-no-print card mb-5 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-[160px]">
          <label htmlFor="report-period" className="sr-only">Date range</label>
          <Select id="report-period" value={view.preset} onChange={(e) => changePreset(e.target.value as ViewState['preset'])}>
            {PRESET_OPTIONS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </Select>
        </div>
        {view.preset === 'custom' && (
          <>
            <label htmlFor="report-from" className="sr-only">Start date</label>
            <input id="report-from" type="date" value={view.from ?? ''} max={view.to ?? undefined}
              onChange={(e) => {
                const from = e.target.value;
                if (!from) return;
                const to = view.to && view.to >= from ? view.to : from;
                onApply({ from, to });
              }}
              className="h-10 rounded-lg border border-line bg-slate-50 px-3 text-sm focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20" />
            <span className="text-sm text-ink-mute">to</span>
            <label htmlFor="report-to" className="sr-only">End date</label>
            <input id="report-to" type="date" value={view.to ?? ''} min={view.from ?? undefined}
              onChange={(e) => {
                const to = e.target.value;
                if (!to) return;
                const from = view.from && view.from <= to ? view.from : to;
                onApply({ from, to });
              }}
              className="h-10 rounded-lg border border-line bg-slate-50 px-3 text-sm focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20" />
          </>
        )}
        {view.preset !== 'custom' && period && (
          <span className="hidden text-xs text-ink-mute sm:inline">{period.from === period.to ? period.from : `${period.from} → ${period.to}`}</span>
        )}
        <label className="ml-1 inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-ink-soft">
          <input type="checkbox" className="h-4 w-4 accent-[#8800FF]" checked={view.compare} onChange={(e) => onApply({ compare: e.target.checked })} />
          Compare with previous period
        </label>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {selectKeys.length > 0 && (
            <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="btn btn-secondary btn-sm h-9">
              <Icon name="sliders" className="h-3.5 w-3.5" /> Filters
              {draftActive > 0 && <span className="rounded-full bg-brand-600 px-1.5 text-[11px] font-bold text-white">{draftActive}</span>}
            </button>
          )}
          <button type="button" onClick={onRefresh} className="btn btn-secondary btn-sm h-9" aria-label="Refresh report" title="Refresh report">
            <Icon name="refresh" className={`h-3.5 w-3.5 ${validating ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {open && selectKeys.length > 0 && (
        <div className="mt-3 rounded-xl border border-line bg-field/60 p-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {selectKeys.map((key) => (
              <label key={key} className="block">
                <span className="mb-1 block text-xs font-semibold text-ink-soft">{FILTER_LABELS[key] ?? key}</span>
                <Select value={draft[key] ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))} aria-label={FILTER_LABELS[key] ?? key}>
                  <option value="">Any</option>
                  {(optionsByKey.get(key) ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </Select>
              </label>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setDraft(Object.fromEntries(selectKeys.map((k) => [k, '']))); }}>Reset fields</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={clearFilters}>Clear filters</button>
            <button type="button" className="btn btn-primary btn-sm" onClick={applyDraft}>Apply filters</button>
          </div>
        </div>
      )}

      {activeKeys.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <span className="label-caps !tracking-wide">Filtered by</span>
          {activeKeys.map((key) => {
            const value = String(view.filters[key] ?? '');
            const label = key === 'hour' ? hourLabel(Number(value)) : key === 'date' ? value : (optionsByKey.get(key)?.find((o) => o.value === value)?.label ?? value);
            return (
              <button key={key} type="button" onClick={() => removeFilter(key)} className="group inline-flex items-center gap-1.5 rounded-lg border border-brand-200 bg-brand-50 py-0.5 pl-2 pr-1.5 text-xs font-semibold text-brand-800 transition-colors hover:bg-brand-100" aria-label={`Remove filter ${FILTER_LABELS[key] ?? key}: ${label}`}>
                <span className="font-medium text-brand-700/80">{FILTER_LABELS[key] ?? key}:</span> {label}
                <Icon name="x" className="h-3 w-3 opacity-60 group-hover:opacity-100" />
              </button>
            );
          })}
          <button type="button" onClick={clearFilters} className="ml-1 text-xs font-semibold text-ink-mute underline-offset-2 hover:text-ink hover:underline">Clear all</button>
        </div>
      )}
    </div>
  );
}
