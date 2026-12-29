'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useToast } from '@/components/app/AppProvider';
import { Icon } from '@/components/Icon';
import { Btn, Input, Loading, Modal } from '@/components/ui';
import { reportById } from '@/lib/reports/catalog';
import type { ChartSpec, Filters } from '@/lib/reports/types';
import { SECTION_LIST } from '@/lib/reports/types';
import { FilterBar } from './FilterBar';
import { runQueryString, useMeta, useReportResult, useSavedReports } from './hooks';
import { ReportContent } from './report-ui';
import { buildReportHref, useView, type ViewState } from './view';

async function postJson(url: string, body: unknown) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((json as { error?: string; message?: string }).error || (json as { message?: string }).message || `Request failed (${res.status})`);
  return json as Record<string, unknown>;
}

export function ReportWorkspace({ reportId }: { reportId: string }) {
  const def = reportById(reportId);
  const { view, setView } = useView();
  const router = useRouter();
  const toast = useToast();
  const { meta } = useMeta();
  const { saved, reloadSaved } = useSavedReports();
  const { result, error, loading, validating, reload } = useReportResult(reportId, view);

  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [saving, setSaving] = useState(false);
  const [initialColumns, setInitialColumns] = useState<string[] | null>(null);
  const [hiddenCols, setHiddenCols] = useState<Record<string, string[]>>({});

  useEffect(() => { setInitialColumns(null); setHiddenCols({}); }, [reportId]);
  useEffect(() => {
    if (!view.saved || !saved?.ready) return;
    const match = saved.saved.find((s) => s.id === view.saved && s.report_id === reportId);
    if (match?.columns?.length) setInitialColumns(match.columns);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.saved, saved, reportId]);

  if (!def) {
    return (
      <div className="card p-8 text-center">
        <p className="font-display text-lg font-bold">Report not found</p>
        <p className="mt-1 text-sm text-ink-mute">This report does not exist in the catalogue.</p>
        <Link href="/app/reports" className="btn btn-primary btn-sm mt-4">Back to dashboard</Link>
      </div>
    );
  }

  const section = SECTION_LIST.find((s) => s.id === def.section);
  const firstTableKey = result?.tables[0]?.key;
  const visibleByTable: Record<string, string[]> = {};
  if (result) {
    result.tables.forEach((t, i) => {
      const hidden = hiddenCols[t.key] ?? [];
      let visible = t.columns.filter((c) => !hidden.includes(c.key)).map((c) => c.key);
      if (i === 0 && initialColumns) {
        const filtered = t.columns.filter((c) => initialColumns.includes(c.key)).map((c) => c.key);
        if (filtered.length) visible = filtered;
      }
      visibleByTable[t.key] = visible;
    });
  }

  const toggleColumn = (tableKey: string, colKey: string) => {
    const table = result?.tables.find((t) => t.key === tableKey);
    if (!table) return;
    let hidden = [...(hiddenCols[tableKey] ?? [])];
    if (tableKey === firstTableKey && initialColumns) {
      hidden = table.columns.filter((c) => !initialColumns.includes(c.key)).map((c) => c.key);
      setInitialColumns(null);
    }
    const isHidden = hidden.includes(colKey);
    if (isHidden) hidden = hidden.filter((k) => k !== colKey);
    else if (table.columns.length - hidden.length > 1) hidden = [...hidden, colKey];
    setHiddenCols((prev) => ({ ...prev, [tableKey]: hidden }));
  };

  const applyView = (patch: Partial<ViewState>) => setView({ ...patch, saved: undefined });

  const onDrill = (spec: ChartSpec, value: string, second?: string) => {
    const drill = spec.drill;
    if (!drill || !drill.param) return;
    const filters: Filters = { ...view.filters, [drill.param]: value };
    if (drill.second && second !== undefined) filters[drill.second] = second;
    router.push(buildReportHref(drill.reportId, view, { filters, saved: undefined }));
  };

  const baseQs = runQueryString(reportId, view);
  const exportHref = (format: 'csv' | 'xls') => `/api/reports/export?${baseQs}&format=${format}`;
  const printHref = `/app/reports/print/${reportId}?${baseQs}`;

  const openSave = () => {
    setSaveName(def.title);
    setSaveOpen(true);
  };

  const saveReport = async () => {
    setSaving(true);
    try {
      const columns = hiddenCols[firstTableKey ?? ''] ?? [];
      const state: Record<string, unknown> = {
        filters: view.filters,
        preset: view.preset,
        from: view.from,
        to: view.to,
        compare: view.compare,
      };
      if (initialColumns?.length) state.columns = initialColumns;
      else if (columns.length && result?.tables[0]) state.columns = visibleByTable[firstTableKey ?? ''] ?? undefined;
      await postJson('/api/reports/saved', { action: 'save', reportId, name: saveName, state });
      toast('Report saved. Open it any time from Saved Reports.', 'success');
      setSaveOpen(false);
      void reloadSaved();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-w-0">
      <div className="rp-no-print mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-mute">
          <Link href="/app/reports" className="font-medium hover:text-ink">Reporting Centre</Link>
          {section && section.id !== 'dashboard' && (
            <>
              <span aria-hidden="true">/</span>
              <Link href={section.href} className="font-medium hover:text-ink">{section.label}</Link>
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Btn variant="secondary" size="sm" onClick={openSave}>
            <Icon name="book" className="h-3.5 w-3.5" /> Save view
          </Btn>
          {result && !result.unavailable && (
            <>
              <a className="btn btn-secondary btn-sm" href={exportHref('csv')} download aria-label="Export this report as CSV">
                <Icon name="download" className="h-3.5 w-3.5" /> CSV
              </a>
              <a className="btn btn-secondary btn-sm" href={exportHref('xls')} download aria-label="Export this report for Excel">
                <Icon name="grid" className="h-3.5 w-3.5" /> Excel
              </a>
              <a className="btn btn-primary btn-sm" href={printHref} target="_blank" rel="noreferrer" aria-label="Open a printable PDF version of this report">
                <Icon name="print" className="h-3.5 w-3.5" /> PDF
              </a>
            </>
          )}
        </div>
      </div>

      <FilterBar
        filterKeys={def.filters}
        meta={meta}
        view={view}
        period={result?.period}
        onApply={applyView}
        onRefresh={() => { void reload(); }}
        validating={validating}
      />

      {error && !result && (
        <div className="card p-6 text-center">
          <p className="font-display text-base font-bold text-ink">This report could not be loaded</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-ink-mute">{error.message}</p>
          <Btn variant="secondary" size="sm" className="mt-4" onClick={() => { void reload(); }}>Try again</Btn>
        </div>
      )}
      {loading && !result && !error && <Loading variant="report" />}
      {result && (
        <ReportContent
          result={result}
          onDrill={onDrill}
          query={{ sort: view.sort, dir: view.dir, q: view.q }}
          onTableQuery={(patch) => applyView(patch)}
          visibleByTable={visibleByTable}
          onToggleColumn={toggleColumn}
          tableLoading={validating}
        />
      )}

      <Modal
        open={saveOpen}
        onClose={() => setSaveOpen(false)}
        title="Save this report view"
        footer={
          <>
            <Btn variant="secondary" onClick={() => setSaveOpen(false)}>Cancel</Btn>
            <Btn onClick={() => void saveReport()} loading={saving} disabled={!meta?.capabilities.savedReports || saveName.trim().length === 0}>Save report</Btn>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-ink-soft">Name this view</span>
            <Input value={saveName} maxLength={80} onChange={(e) => setSaveName(e.target.value)} placeholder={def.title} autoFocus />
          </label>
          <div className="rounded-xl bg-field p-3 text-xs leading-relaxed text-ink-soft">
            <p><span className="font-semibold text-ink">Report:</span> {def.title}</p>
            {result && <p><span className="font-semibold text-ink">Period:</span> {result.period.label}{view.compare ? ' · compared with previous period' : ''}</p>}
            <p><span className="font-semibold text-ink">Filters:</span> {result?.filters.length ? result.filters.map((f) => `${f.key}: ${f.label}`).join(', ') : 'None'}</p>
          </div>
          {meta && !meta.capabilities.savedReports && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
              Saved Reports need one more step: run <code className="rounded bg-white px-1 py-0.5 font-slip">supabase/reporting.sql</code> once in the Supabase SQL editor, then reload this page.
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
