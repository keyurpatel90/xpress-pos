'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useToast } from '@/components/app/AppProvider';
import { Icon } from '@/components/Icon';
import { Btn, Field, Loading, PageHeader, Select } from '@/components/ui';
import { reportById } from '@/lib/reports/catalog';
import { formatRangeLabel } from '@/lib/reports/dates';
import type { Filters, PeriodPreset } from '@/lib/reports/types';
import { useMeta, useSavedReports, type SavedResponse } from './hooks';
import { UnavailableNotice } from './report-ui';
import { PRESET_OPTIONS, stateToQuery } from './view';

const PRESET_LABEL = Object.fromEntries(PRESET_OPTIONS.map((p) => [p.id, p.label])) as Record<string, string>;
const CLOSE_OPTIONS = [
  { value: 0, label: 'Midnight (12:00 AM)' },
  { value: 60, label: '1:00 AM' },
  { value: 120, label: '2:00 AM' },
  { value: 180, label: '3:00 AM' },
  { value: 240, label: '4:00 AM' },
  { value: 300, label: '5:00 AM' },
  { value: 360, label: '6:00 AM' },
];

function stateLabel(state: SavedResponse['saved'][number]['filters']): string {
  const preset = state.preset ?? 'today';
  if (preset === 'custom' && state.from && state.to) return formatRangeLabel(state.from, state.to);
  const base = PRESET_LABEL[preset] ?? preset;
  const count = Object.keys(state.filters ?? {}).length;
  return count > 0 ? `${base} · ${count} filter${count === 1 ? '' : 's'}` : base;
}

function openHref(reportId: string, state: SavedResponse['saved'][number]['filters'], savedId?: string) {
  const qs = stateToQuery({
    filters: (state.filters ?? {}) as Filters,
    preset: state.preset ?? 'today',
    from: state.from, to: state.to, compare: state.compare,
  });
  const extra = savedId ? `${qs ? `${qs}&` : ''}saved=${savedId}` : qs;
  return `/app/reports/r/${reportId}${extra ? `?${extra}` : ''}`;
}

export function SavedReportsView() {
  const { saved, savedLoading, savedError, reloadSaved } = useSavedReports();
  const { meta, reloadMeta } = useMeta();
  const toast = useToast();
  const [prefs, setPrefs] = useState({ defaultPreset: 'today', slaMinutes: 20, alertSensitivity: 'medium', businessDayCloseMinutes: 0 });
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!meta?.settings) return;
    setPrefs({
      defaultPreset: PRESET_OPTIONS.some((p) => p.id === meta.settings.defaultPreset && p.id !== 'custom') ? meta.settings.defaultPreset : 'today',
      slaMinutes: meta.settings.slaMinutes,
      alertSensitivity: meta.settings.alertSensitivity,
      businessDayCloseMinutes: meta.settings.businessDayCloseMinutes,
    });
  }, [meta]);

  const post = async (body: Record<string, unknown>) => {
    const res = await fetch('/api/reports/saved', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((json as { error?: string; message?: string }).error || (json as { message?: string }).message || `Request failed (${res.status})`);
    return json;
  };

  const toggleFavourite = async (id: string, next: boolean) => {
    setBusyId(id);
    try {
      await post({ action: 'update', id, isFavourite: next });
      await reloadSaved();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (id: string, name: string) => {
    if (!window.confirm(`Delete the saved report “${name}”?`)) return;
    setBusyId(id);
    try {
      await post({ action: 'delete', id });
      toast('Saved report deleted', 'success');
      await reloadSaved();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const savePrefs = async () => {
    setSavingPrefs(true);
    try {
      const res = await fetch('/api/reports/settings', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          defaultPreset: prefs.defaultPreset,
          slaMinutes: Number(prefs.slaMinutes),
          alertSensitivity: prefs.alertSensitivity,
          businessDayCloseMinutes: Number(prefs.businessDayCloseMinutes),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((json as { error?: string; message?: string }).error || (json as { message?: string }).message || 'Unable to save preferences');
      toast('Reporting preferences saved', 'success');
      void reloadMeta();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSavingPrefs(false);
    }
  };

  const favourites = (saved?.saved ?? []).filter((s) => s.is_favourite);
  const others = (saved?.saved ?? []).filter((s) => !s.is_favourite);

  return (
    <div className="min-w-0">
      <PageHeader title="Saved Reports" subtitle="Reopen the views you use often, keep favourites at hand and tune how reporting behaves." />

      {savedLoading && !saved && <Loading variant="list" />}
      {savedError && !saved && (
        <div className="card mb-5 p-5 text-sm text-rose-700">Saved reports could not be loaded: {savedError.message}</div>
      )}

      {saved && !saved.ready && (
        <div className="mb-5">
          <UnavailableNotice unavailable={{ dependency: 'Saved Reports', message: saved.message ?? 'Run supabase/reporting.sql once to enable saved reports, favourites and recent views.', needsScript: true }} />
        </div>
      )}

      {saved?.ready && (
        <div className="mb-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)]">
          <section className="card p-4">
            <p className="label-caps">Favourites</p>
            {favourites.length === 0 ? (
              <p className="mt-2 text-sm text-ink-mute">Star a saved report and it will stay here for one-click access.</p>
            ) : (
              <ul className="mt-2 flex flex-col gap-2">
                {favourites.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-white px-3 py-2">
                    <span className="min-w-0 flex-1">
                      <Link href={openHref(s.report_id, s.filters, s.columns?.length ? s.id : undefined)} className="block truncate text-sm font-semibold text-ink hover:text-brand-700">{s.name}</Link>
                      <span className="block truncate text-xs text-ink-mute">{reportById(s.report_id)?.title ?? s.report_id} · {stateLabel(s.filters)}</span>
                    </span>
                    <button type="button" onClick={() => void toggleFavourite(s.id, false)} disabled={busyId === s.id} aria-label={`Remove ${s.name} from favourites`} className="rounded-lg p-1.5 text-amber-500 hover:bg-field">
                      <span aria-hidden="true">★</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card p-4">
            <p className="label-caps">Recently opened</p>
            {(saved.recent ?? []).length === 0 ? (
              <p className="mt-2 text-sm text-ink-mute">Reports you open will appear here.</p>
            ) : (
              <ul className="mt-2 divide-y divide-line">
                {saved.recent.map((r) => (
                  <li key={r.report_id} className="flex items-center justify-between gap-2 py-2">
                    <span className="min-w-0">
                      <Link href={openHref(r.report_id, r.filters)} className="block truncate text-sm font-semibold text-ink hover:text-brand-700">{reportById(r.report_id)?.title ?? r.report_id}</Link>
                      <span className="text-xs text-ink-mute">{stateLabel(r.filters)}</span>
                    </span>
                    <Icon name="chev" className="h-4 w-4 shrink-0 -rotate-90 text-ink-mute" />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {saved?.ready && (
        <section className="card mb-5 p-4">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <p className="label-caps">Saved reports</p>
              <p className="mt-1 text-sm text-ink-mute">A saved report keeps the report, its date range and filters. Open it any time, or star it as a favourite.</p>
            </div>
            <Link href="/app/reports/catalogue" className="btn btn-secondary btn-sm"><Icon name="search" className="h-3.5 w-3.5" /> Find a report to save</Link>
          </div>
          {others.length === 0 && favourites.length === 0 ? (
            <p className="mt-4 rounded-xl border border-dashed border-line px-4 py-8 text-center text-sm text-ink-mute">
              No saved reports yet. Open any report, choose your period and filters, then press <span className="font-semibold text-ink-soft">Save view</span>.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-line">
              {(saved.saved ?? []).map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-2 py-2.5">
                  <button type="button" onClick={() => void toggleFavourite(s.id, !s.is_favourite)} disabled={busyId === s.id}
                    aria-label={s.is_favourite ? `Remove ${s.name} from favourites` : `Add ${s.name} to favourites`} aria-pressed={s.is_favourite}
                    className={`rounded-lg p-1.5 hover:bg-field ${s.is_favourite ? 'text-amber-500' : 'text-slate-300 hover:text-amber-400'}`}>
                    <span aria-hidden="true">{s.is_favourite ? '★' : '☆'}</span>
                  </button>
                  <span className="min-w-0 flex-1">
                    <Link href={openHref(s.report_id, s.filters, s.columns?.length ? s.id : undefined)} className="block truncate text-sm font-semibold text-ink hover:text-brand-700">{s.name}</Link>
                    <span className="block truncate text-xs text-ink-mute">{reportById(s.report_id)?.title ?? s.report_id} · {stateLabel(s.filters)}</span>
                  </span>
                  <Link href={openHref(s.report_id, s.filters, s.columns?.length ? s.id : undefined)} className="btn btn-secondary btn-sm">Open</Link>
                  <button type="button" onClick={() => void remove(s.id, s.name)} disabled={busyId === s.id} aria-label={`Delete ${s.name}`} className="rounded-lg p-1.5 text-ink-mute hover:bg-rose-50 hover:text-rose-600">
                    <Icon name="trash" className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="card p-4">
        <p className="label-caps">Report preferences</p>
        <p className="mt-1 text-sm text-ink-mute">These apply to every report, alert and answer in the Reporting Centre.</p>
        {meta && !meta.settings.persisted && (
          <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
            Saving preferences needs one more step: run <code className="rounded bg-white px-1 py-0.5 font-slip">supabase/reporting.sql</code> once in the Supabase SQL editor. Until then reports use the defaults (SLA 20 min, medium sensitivity, midnight closing).
          </p>
        )}
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Default date range when opening reports">
            <Select value={prefs.defaultPreset} onChange={(e) => setPrefs((p) => ({ ...p, defaultPreset: e.target.value as PeriodPreset }))}>
              {PRESET_OPTIONS.filter((p) => p.id !== 'custom').map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </Select>
          </Field>
          <Field label="Kitchen target time (minutes)" hint="Used for SLA compliance and slow-kitchen alerts.">
            <input type="number" min={1} max={240} value={prefs.slaMinutes} onChange={(e) => setPrefs((p) => ({ ...p, slaMinutes: Number(e.target.value) }))}
              className="input" />
          </Field>
          <Field label="Alert sensitivity" hint="High reacts to smaller changes, low only to large ones.">
            <Select value={prefs.alertSensitivity} onChange={(e) => setPrefs((p) => ({ ...p, alertSensitivity: e.target.value }))}>
              <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
            </Select>
          </Field>
          <Field label="Business day closes at" hint="Orders before this time count towards the previous day.">
            <Select value={String(prefs.businessDayCloseMinutes)} onChange={(e) => setPrefs((p) => ({ ...p, businessDayCloseMinutes: Number(e.target.value) }))}>
              {CLOSE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </Field>
        </div>
        <div className="mt-4 flex justify-end">
          <Btn size="sm" onClick={() => void savePrefs()} loading={savingPrefs} disabled={!meta}>Save preferences</Btn>
        </div>
      </section>
    </div>
  );
}
