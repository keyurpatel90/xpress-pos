'use client';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { Icon } from '@/components/Icon';
import { Spinner } from '@/components/ui';
import { Chart, Legend } from './charts';
import { fmtDateTime, fmtDelta, fmtValue } from '@/lib/reports/format';
import { SECTION_LIST } from '@/lib/reports/types';
import type { ChartSpec, ColumnSpec, Insight, Kpi, ReportResult, Row, TableSpec, ValueFormat } from '@/lib/reports/types';

export function formatCell(value: unknown, format: ValueFormat | undefined, currency: string) {
  if (value === null || value === undefined || value === '') return format === 'text' || !format ? '' : '—';
  if (format === 'text' || !format) return String(value);
  if (typeof value === 'number') return fmtValue(value, format, currency);
  const n = Number(value);
  if (Number.isFinite(n) && format !== 'duration') return fmtValue(n, format, currency);
  return String(value);
}

// ---------------------------------------------------------------------------------------------
// KPI cards
// ---------------------------------------------------------------------------------------------

function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 64},${18 - ((v - min) / span) * 14}`).join(' ');
  return (
    <svg viewBox="0 0 64 20" className="h-5 w-16 shrink-0 overflow-visible" aria-hidden="true">
      <polyline points={pts} fill="none" stroke="#8800FF" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" opacity="0.55" />
    </svg>
  );
}

export function KpiCard({ kpi, currency, hasPrevious }: { kpi: Kpi; currency: string; hasPrevious: boolean }) {
  const tone = kpi.delta === null || kpi.delta === undefined || kpi.delta === 0 || kpi.unavailable
    ? 'neutral'
    : (kpi.delta > 0) === (kpi.higherIsBetter !== false) ? 'good' : 'bad';
  const toneCls = tone === 'good' ? 'bg-emerald-50 text-emerald-700' : tone === 'bad' ? 'bg-rose-50 text-rose-600' : 'bg-field text-ink-soft';
  const inner = (
    <>
      <div className="flex items-start justify-between gap-2">
        <p className="label-caps !tracking-wide leading-tight">{kpi.label}</p>
        <span className="group/info relative -mr-1 mt-0.5 shrink-0 text-ink-mute" title={kpi.help}>
          <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <circle cx="10" cy="10" r="7.5" /><path d="M10 9v4.5M10 6.4v.2" strokeLinecap="round" />
          </svg>
          <span className="sr-only">{kpi.help}</span>
        </span>
      </div>
      {kpi.unavailable ? (
        <>
          <p className="mt-2 font-display text-lg font-bold text-ink-mute">Not available</p>
          <p className="mt-1 text-xs leading-relaxed text-ink-mute">{kpi.unavailable}</p>
        </>
      ) : (
        <>
          <div className="mt-1.5 flex items-end justify-between gap-2">
            <p className="font-slip text-[22px] font-semibold leading-none tracking-tight tabular-nums text-ink">{formatCell(kpi.value, kpi.format, currency)}</p>
            {kpi.spark && <Spark values={kpi.spark} />}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            {kpi.delta !== null && kpi.delta !== undefined && hasPrevious && (
              <span className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-semibold tabular-nums ${toneCls}`}>
                <span aria-hidden="true">{kpi.delta === 0 ? '■' : kpi.delta > 0 ? '▲' : '▼'}</span>
                {fmtDelta(kpi.delta)}{kpi.deltaUnit === 'pp' ? ' pp' : ''}
              </span>
            )}
            {hasPrevious && kpi.previous !== null && kpi.previous !== undefined && (
              <span className="text-ink-mute">vs {formatCell(kpi.previous, kpi.format, currency)} previous</span>
            )}
            {!hasPrevious && <span className="text-ink-mute">Current period</span>}
          </div>
        </>
      )}
      {kpi.href && (
        <span className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-brand-700 opacity-0 transition-opacity group-hover:opacity-100">
          Open report <Icon name="external" className="h-3 w-3" />
        </span>
      )}
    </>
  );
  if (kpi.href && !kpi.unavailable) {
    return (
      <Link href={kpi.href} className="card group flex flex-col p-4 transition hover:border-brand-300 hover:shadow-lift">
        {inner}
      </Link>
    );
  }
  return <div className="card flex flex-col p-4">{inner}</div>;
}

export function KpiGrid({ kpis, currency }: { kpis: Kpi[]; currency: string }) {
  if (!kpis.length) return null;
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {kpis.map((k) => <KpiCard key={k.key} kpi={k} currency={currency} hasPrevious={k.previous !== undefined} />)}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Chart card
// ---------------------------------------------------------------------------------------------

export function ChartCard({ spec, currency, onDrill, className }: {
  spec: ChartSpec; currency: string; className?: string;
  onDrill?: (spec: ChartSpec, value: string, second?: string) => void;
}) {
  return (
    <figure className={`card rp-chart-card flex min-w-0 flex-col p-4 ${className ?? ''}`}>
      <figcaption className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-display text-[15px] font-bold tracking-tight text-ink">{spec.title}</p>
          {spec.subtitle && <p className="mt-0.5 text-xs text-ink-mute">{spec.subtitle}</p>}
        </div>
        <Legend spec={spec} currency={currency} />
      </figcaption>
      <div className="min-w-0 flex-1">
        <Chart spec={spec} currency={currency} onDrill={onDrill ? (value, second) => onDrill(spec, value, second) : undefined} />
      </div>
      {spec.link && (
        <Link href={spec.link.href} className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline">
          {spec.link.label} <Icon name="external" className="h-3 w-3" />
        </Link>
      )}
    </figure>
  );
}

// ---------------------------------------------------------------------------------------------
// Data table (server-driven sort, search, pagination)
// ---------------------------------------------------------------------------------------------

const alignCls = (align?: ColumnSpec['align']) => (align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left');

export function ReportTable({
  table, currency, query, onQuery, visibleColumns, onToggleColumn, loading, staticMode,
}: {
  table: TableSpec;
  currency: string;
  query?: { sort?: string; dir?: 'asc' | 'desc'; q?: string };
  onQuery?: (patch: { sort?: string; dir?: 'asc' | 'desc'; q?: string; page?: number }) => void;
  visibleColumns?: string[];
  onToggleColumn?: (key: string) => void;
  loading?: boolean;
  staticMode?: boolean;
}) {
  const [search, setSearch] = useState(query?.q ?? '');
  useEffect(() => { setSearch(query?.q ?? ''); }, [query?.q]);

  const columns = visibleColumns && visibleColumns.length
    ? table.columns.filter((c) => visibleColumns.includes(c.key))
    : table.columns;
  const cols = columns.length ? columns : table.columns;
  const activeSort = query?.sort ?? table.defaultSort?.key;
  const activeDir = query?.dir ?? table.defaultSort?.dir ?? 'desc';
  const interactive = !staticMode && !!onQuery;

  const submitSearch = (e: FormEvent) => {
    e.preventDefault();
    if (!onQuery) return;
    const next = search.trim();
    onQuery({ q: next || undefined, page: 1 });
  };
  const sortBy = (col: ColumnSpec) => {
    if (!onQuery) return;
    if (activeSort === col.key) onQuery({ sort: col.key, dir: activeDir === 'asc' ? 'desc' : 'asc', page: 1 });
    else onQuery({ sort: col.key, dir: col.format && col.format !== 'text' ? 'desc' : 'asc', page: 1 });
  };

  const start = table.total === 0 ? 0 : (table.page - 1) * table.pageSize + 1;
  const end = Math.min(table.total, table.page * table.pageSize);
  const pageCount = Math.max(1, Math.ceil(table.total / table.pageSize));

  return (
    <section className="card rp-table-card min-w-0 overflow-hidden">
      {table.title && (
        <div className="flex flex-wrap items-end justify-between gap-2 px-4 pt-4">
          <div className="min-w-0">
            <h3 className="font-display text-[15px] font-bold tracking-tight text-ink">{table.title}</h3>
            {table.description && <p className="mt-0.5 text-xs text-ink-mute">{table.description}</p>}
          </div>
          {interactive && (
            <div className="flex flex-wrap items-center gap-2">
              {onToggleColumn && (
                <details className="rp-no-print relative">
                  <summary className="btn btn-secondary btn-sm cursor-pointer list-none select-none">
                    <Icon name="sliders" className="h-3.5 w-3.5" /> Columns
                  </summary>
                  <div className="absolute right-0 z-20 mt-1 max-h-72 w-56 overflow-y-auto rounded-xl border border-line bg-white p-2 shadow-lift">
                    {table.columns.map((c) => (
                      <label key={c.key} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-ink-soft hover:bg-field">
                        <input
                          type="checkbox" className="h-3.5 w-3.5 accent-[#8800FF]"
                          checked={cols.some((x) => x.key === c.key)}
                          onChange={() => onToggleColumn(c.key)}
                          disabled={cols.length === 1 && cols[0].key === c.key}
                        />
                        {c.label}
                      </label>
                    ))}
                  </div>
                </details>
              )}
              <form onSubmit={submitSearch} className="flex items-center gap-1.5" role="search">
                <label className="sr-only" htmlFor={`search-${table.key}`}>Search {table.title ?? 'table'}</label>
                <div className="relative">
                  <Icon name="search" className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-ink-mute" />
                  <input
                    id={`search-${table.key}`} value={search} onChange={(e) => setSearch(e.target.value)}
                    placeholder={table.searchPlaceholder ?? 'Search…'}
                    className="h-8 w-40 rounded-lg border border-line bg-slate-50 pl-8 pr-2 text-sm placeholder:text-ink-mute focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20 sm:w-56"
                  />
                </div>
                <button type="submit" className="btn btn-secondary btn-sm">Search</button>
                {query?.q && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setSearch(''); onQuery({ q: undefined, page: 1 }); }}>Clear</button>
                )}
              </form>
            </div>
          )}
        </div>
      )}
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-y border-line bg-slate-50">
            <tr>
              {cols.map((c) => (
                <th key={c.key} scope="col" className={`label-caps whitespace-nowrap px-3 py-2.5 ${alignCls(c.align ?? (c.format && c.format !== 'text' ? 'right' : 'left'))}`}
                  aria-sort={activeSort === c.key ? (activeDir === 'asc' ? 'ascending' : 'descending') : undefined}>
                  {interactive ? (
                    <button type="button" onClick={() => sortBy(c)} className={`inline-flex items-center gap-1 uppercase tracking-wider transition-colors hover:text-ink ${activeSort === c.key ? 'text-ink' : ''}`} title={`Sort by ${c.label}`}>
                      {c.label}
                      <span aria-hidden="true" className={`text-[9px] ${activeSort === c.key ? 'opacity-100' : 'opacity-30'}`}>{activeSort === c.key && activeDir === 'asc' ? '▲' : '▼'}</span>
                    </button>
                  ) : c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={`divide-y divide-line transition-opacity ${loading ? 'opacity-50' : ''}`}>
            {table.rows.map((r: Row, ri: number) => (
              <tr key={ri} className="align-top hover:bg-slate-50/70">
                {cols.map((c, ci) => {
                  const value = r[c.key];
                  const isLink = ci === 0 && !!table.rowLink && r[table.rowLink.key] !== undefined && r[table.rowLink.key] !== '';
                  return (
                    <td key={c.key} className={`whitespace-nowrap px-3 py-2.5 tabular-nums ${alignCls(c.align ?? (c.format && c.format !== 'text' ? 'right' : 'left'))} ${c.strong ? 'font-semibold text-ink' : 'text-ink-soft'} ${c.format === 'currency' || c.format === 'number' || c.format === 'decimal' || c.format === 'percent' || c.format === 'minutes' ? 'font-slip text-[13px]' : ''}`}>
                      {isLink && table.rowLink ? (
                        <Link href={`${table.rowLink.base}${encodeURIComponent(String(r[table.rowLink.key]))}`} className="font-semibold text-brand-700 hover:underline">
                          {formatCell(value, c.format, currency)}
                        </Link>
                      ) : value === null || value === undefined || value === '' ? (
                        <span className="text-ink-mute">—</span>
                      ) : formatCell(value, c.format, currency)}
                    </td>
                  );
                })}
              </tr>
            ))}
            {table.rows.length === 0 && (
              <tr>
                <td colSpan={cols.length} className="px-4 py-10 text-center text-sm text-ink-mute">
                  {query?.q ? `No rows match “${query.q}”.` : 'No records for this selection.'}
                </td>
              </tr>
            )}
          </tbody>
          {table.totals && table.rows.length > 0 && (
            <tfoot>
              <tr className="border-t border-line bg-slate-50">
                {cols.map((c, ci) => {
                  const v = table.totals?.[c.key];
                  return (
                    <td key={c.key} className={`whitespace-nowrap px-3 py-2.5 font-semibold text-ink tabular-nums ${alignCls(c.align ?? (c.format && c.format !== 'text' ? 'right' : 'left'))} ${c.format === 'currency' || c.format === 'number' || c.format === 'decimal' || c.format === 'percent' || c.format === 'minutes' ? 'font-slip text-[13px]' : ''}`}>
                      {ci === 0 ? 'Total' : v === undefined || v === null ? '' : formatCell(v, c.format, currency)}
                    </td>
                  );
                })}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-2.5 text-xs text-ink-mute">
        <span className="inline-flex items-center gap-1.5">
          {loading && <Spinner className="h-3.5 w-3.5" />}
          {table.total === 0 ? 'No rows' : `Showing ${start}–${end} of ${table.total.toLocaleString('en-IN')} rows`}
          {table.note ? ` · ${table.note}` : ''}
        </span>
        {interactive && pageCount > 1 && (
          <span className="rp-no-print inline-flex items-center gap-1.5">
            <button type="button" className="btn btn-secondary btn-sm h-7 px-2" disabled={table.page <= 1} onClick={() => onQuery?.({ page: table.page - 1 })}>Previous</button>
            <span className="tabular-nums">Page {table.page} of {pageCount}</span>
            <button type="button" className="btn btn-secondary btn-sm h-7 px-2" disabled={table.page >= pageCount} onClick={() => onQuery?.({ page: table.page + 1 })}>Next</button>
          </span>
        )}
      </div>
      {table.note && table.total === 0 && <p className="px-4 pb-3 text-xs text-ink-mute">{table.note}</p>}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Insights, unavailable state & report layout
// ---------------------------------------------------------------------------------------------

const SEVERITY: Record<Insight['severity'], { dot: string; chip: string; label: string }> = {
  high: { dot: 'bg-rose-500', chip: 'bg-rose-50 text-rose-700', label: 'High' },
  medium: { dot: 'bg-amber-500', chip: 'bg-amber-50 text-amber-800', label: 'Medium' },
  low: { dot: 'bg-brand-500', chip: 'bg-brand-50 text-brand-700', label: 'Low' },
  info: { dot: 'bg-slate-400', chip: 'bg-field text-ink-soft', label: 'Info' },
};

export function InsightsList({ insights, compact }: { insights: Insight[]; compact?: boolean }) {
  if (!insights.length) {
    return <p className="rounded-xl border border-dashed border-line bg-white px-4 py-6 text-center text-sm text-ink-mute">No alerts for this selection. Alerts only fire when the sample is large enough.</p>;
  }
  return (
    <ul className={`grid gap-3 ${compact ? 'md:grid-cols-2' : ''}`}>
      {insights.map((ins) => {
        const s = SEVERITY[ins.severity] ?? SEVERITY.info;
        return (
          <li key={ins.id} className="rounded-xl border border-line bg-white p-3.5">
            <div className="flex items-start gap-2.5">
              <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${s.dot}`} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-semibold leading-snug text-ink">{ins.title}</p>
                  <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${s.chip}`}>{s.label}</span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-ink-soft">{ins.evidence}</p>
                {!compact && (
                  <>
                    <p className="mt-2 text-xs leading-relaxed text-ink-soft"><span className="font-semibold text-ink">Why it matters: </span>{ins.why}</p>
                    <p className="mt-1 text-xs leading-relaxed text-ink-soft"><span className="font-semibold text-ink">Suggested action: </span>{ins.action}</p>
                  </>
                )}
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-mute">
                  <span>{ins.period}</span>
                  {ins.reportHref && (
                    <Link href={ins.reportHref} className="inline-flex items-center gap-1 font-semibold text-brand-700 hover:underline">
                      Open report <Icon name="external" className="h-3 w-3" />
                    </Link>
                  )}
                </div>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function UnavailableNotice({ unavailable }: { unavailable: NonNullable<ReportResult['unavailable']> }) {
  return (
    <section className="rounded-2xl border border-dashed border-slate-300 bg-white p-5 sm:p-6">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-field text-ink-soft"><Icon name="lock" className="h-4 w-4" /></span>
        <div className="min-w-0">
          <p className="label-caps">Not available yet</p>
          <h3 className="mt-1 font-display text-lg font-bold tracking-tight text-ink">{unavailable.dependency}</h3>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-ink-soft">{unavailable.message}</p>
          {unavailable.needsScript && (
            <div className="mt-3 rounded-xl bg-field p-3 text-xs leading-relaxed text-ink-soft">
              <p>Run this once in Supabase → SQL Editor, then reload:</p>
              <code className="mt-1.5 block rounded-lg bg-white px-2.5 py-1.5 font-slip text-[12px] font-semibold text-ink shadow-sm">supabase/reporting.sql</code>
              <p className="mt-1.5 text-ink-mute">It only adds reporting columns, tables and indexes — no existing order, payment or kitchen data is changed.</p>
            </div>
          )}
          <p className="mt-3 text-xs text-ink-mute">Nothing is estimated or filled with sample data. This report switches on automatically once the data exists.</p>
        </div>
      </div>
    </section>
  );
}

export function ReportHeader({ result }: { result: ReportResult }) {
  const section = SECTION_LIST.find((s) => s.id === result.section);
  return (
    <header className="min-w-0">
      <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-ink-mute">
        <span>{section?.label ?? 'Reporting Centre'}</span>
        {result.period.preset === 'custom' && <span className="rounded bg-field px-1.5 py-0.5 normal-case tracking-normal">Custom range</span>}
      </div>
      <h1 className="mt-1 font-display text-2xl font-extrabold tracking-tight text-ink text-balance">{result.title}</h1>
      <p className="mt-1 max-w-3xl text-sm leading-relaxed text-ink-soft text-pretty">{result.description}</p>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-ink-mute">
        <span className="inline-flex items-center gap-1.5 font-semibold text-ink-soft"><Icon name="clock" className="h-3.5 w-3.5" />{result.period.label}</span>
        {result.previous && result.compare && <span>Compared with {result.previous.label}</span>}
        <span>Last updated {fmtDateTime(result.generatedAt, result.period.tz)} ({result.period.tz})</span>
        {result.freshness.latestPaidAt && <span>Latest settled bill {fmtDateTime(result.freshness.latestPaidAt, result.period.tz)}</span>}
      </div>
      {result.filters.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <span className="label-caps !tracking-wide">Applied filters</span>
          {result.filters.map((f) => (
            <span key={`${f.key}-${f.value}`} className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2 py-0.5 text-xs font-medium text-ink-soft">
              <span className="text-ink-mute">{f.key === 'orderType' ? 'Order type' : f.key === 'payment' ? 'Payment' : f.key === 'staff' ? 'Cashier' : f.key === 'orderStatus' ? 'Status' : f.key === 'station' ? 'Station' : f.key === 'category' ? 'Category' : f.key === 'item' ? 'Item' : f.key === 'date' ? 'Date' : 'Hour'}:</span>
              <span className="font-semibold text-ink">{f.label}</span>
            </span>
          ))}
        </div>
      )}
    </header>
  );
}

export function ReportContent({
  result, onDrill, query, onTableQuery, visibleByTable, onToggleColumn, tableLoading, staticMode, showInsights = true, extraTop,
}: {
  result: ReportResult;
  onDrill?: (spec: ChartSpec, value: string, second?: string) => void;
  query?: { sort?: string; dir?: 'asc' | 'desc'; q?: string };
  onTableQuery?: (patch: { sort?: string; dir?: 'asc' | 'desc'; q?: string; page?: number }) => void;
  visibleByTable?: Record<string, string[]>;
  onToggleColumn?: (tableKey: string, columnKey: string) => void;
  tableLoading?: boolean;
  staticMode?: boolean;
  showInsights?: boolean;
  extraTop?: React.ReactNode;
}) {
  return (
    <div className="rp-sheet flex min-w-0 flex-col gap-5">
      <ReportHeader result={result} />
      {extraTop}
      {result.unavailable ? (
        <UnavailableNotice unavailable={result.unavailable} />
      ) : (
        <>
          <KpiGrid kpis={result.kpis} currency={result.currency} />
          {result.insights && result.insights.length > 0 && showInsights && (
            <section>
              <div className="mb-2.5 flex items-end justify-between gap-2">
                <div>
                  <p className="label-caps">Smart insights</p>
                  <h2 className="mt-0.5 font-display text-lg font-bold tracking-tight text-ink">What needs your attention</h2>
                </div>
                {!staticMode && (
                  <Link href="/app/reports/s/ai" className="rp-no-print inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline">
                    All insights &amp; Ask Xpress <Icon name="external" className="h-3 w-3" />
                  </Link>
                )}
              </div>
              <InsightsList insights={result.insights.slice(0, 4)} compact />
            </section>
          )}
          {result.charts.length > 0 && (
            <section className="grid gap-4 lg:grid-cols-2" aria-label="Charts">
              {result.charts.map((spec) => (
                <ChartCard
                  key={spec.key}
                  spec={spec}
                  currency={result.currency}
                  onDrill={staticMode ? undefined : onDrill}
                  className={spec.type === 'heatmap' || spec.key === 'dash_trend' || (result.charts.length === 2 && spec.type === 'donut') ? 'lg:col-span-2' : ''}
                />
              ))}
            </section>
          )}
          {result.tables.map((t) => (
            <ReportTable
              key={t.key}
              table={t}
              currency={result.currency}
              query={query}
              onQuery={onTableQuery}
              visibleColumns={visibleByTable?.[t.key]}
              onToggleColumn={onToggleColumn ? (key) => onToggleColumn(t.key, key) : undefined}
              loading={tableLoading}
              staticMode={staticMode}
            />
          ))}
          {result.notes.length > 0 && (
            <section className="rounded-xl border border-line bg-white p-4">
              <p className="label-caps">How these numbers are calculated</p>
              <ul className="mt-2 flex list-disc flex-col gap-1 pl-4 text-xs leading-relaxed text-ink-mute">
                {result.notes.map((n, i) => <li key={i}>{n}</li>)}
              </ul>
            </section>
          )}
        </>
      )}
      {staticMode && (
        <p className="border-t border-line pt-3 text-[11px] text-ink-mute">
          Generated by Xpress POS Reporting Centre · {result.period.label} · {fmtDateTime(result.generatedAt, result.period.tz)} ({result.period.tz})
        </p>
      )}
    </div>
  );
}

export function TableSpinner({ label }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm text-ink-mute">
      <Spinner className="h-4 w-4" /> {label ?? 'Loading…'}
    </span>
  );
}
