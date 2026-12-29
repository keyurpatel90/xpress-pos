'use client';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/Icon';
import { Select } from '@/components/ui';
import { reportsBySection } from '@/lib/reports/catalog';
import { SECTION_LIST, type ReportMeta, type SectionId } from '@/lib/reports/types';
import { ReportWorkspace } from './ReportWorkspace';
import { useView } from './view';

function availabilityOf(def: ReportMeta): { ok: boolean; label: string } {
  const b = def.builder;
  if (b.kind === 'unavailable') return { ok: false, label: 'Needs more data' };
  if (b.kind === 'kitchenTime') return { ok: false, label: 'Needs kitchen timestamps' };
  if (b.kind === 'inventory') {
    if (['theoretical', 'variance', 'food_cost', 'recipe_margin'].includes(b.mode)) return { ok: false, label: 'Needs recipes' };
    return { ok: false, label: 'Needs inventory' };
  }
  return { ok: true, label: 'Available' };
}

export function SectionWorkspace({ section }: { section: SectionId }) {
  const meta = SECTION_LIST.find((s) => s.id === section);
  const reports = useMemo(() => reportsBySection(section), [section]);
  const { view, setView } = useView();
  const [query, setQuery] = useState('');

  const selectedId = view.report && reports.some((r) => r.id === view.report) ? view.report : reports[0]?.id;

  useEffect(() => {
    if (view.report && reports.some((r) => r.id === view.report)) return;
    if (reports[0]) setView({ report: reports[0].id, sort: undefined, dir: undefined, q: undefined, page: 1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return reports;
    return reports.filter((r) => `${r.no ?? ''} ${r.title} ${r.description}`.toLowerCase().includes(needle));
  }, [reports, query]);

  const selectReport = (id: string) => setView({ report: id, sort: undefined, dir: undefined, q: undefined, page: 1, saved: undefined });
  const available = reports.filter((r) => availabilityOf(r).ok).length;

  return (
    <div className="min-w-0">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="label-caps">Reports · {reports.length} templates</p>
          <h1 className="mt-1 font-display text-2xl font-extrabold tracking-tight text-ink">{meta?.label ?? 'Reports'}</h1>
          <p className="mt-1 max-w-2xl text-sm text-ink-mute">{meta?.blurb} {available} of {reports.length} work with your current data; the rest explain exactly what is missing.</p>
        </div>
        <Link href="/app/reports/catalogue" className="btn btn-secondary btn-sm">
          <Icon name="search" className="h-3.5 w-3.5" /> Search all reports
        </Link>
      </div>

      <div className="grid gap-5 xl:grid-cols-[236px_minmax(0,1fr)]">
        <aside className="hidden xl:block">
          <div className="card sticky top-2 flex max-h-[calc(100dvh-2rem)] flex-col p-2">
            <label className="relative block p-1">
              <span className="sr-only">Search reports in this section</span>
              <Icon name="search" className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-ink-mute" />
              <input
                value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search this section…"
                className="h-9 w-full rounded-lg border border-line bg-slate-50 pl-9 pr-2 text-sm placeholder:text-ink-mute focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20"
              />
            </label>
            <nav aria-label="Reports in this section" className="mt-1 flex-1 overflow-y-auto">
              <ul className="flex flex-col gap-0.5">
                {filtered.map((r) => {
                  const active = r.id === selectedId;
                  const av = availabilityOf(r);
                  return (
                    <li key={r.id}>
                      <button
                        type="button" onClick={() => selectReport(r.id)} aria-current={active ? 'true' : undefined}
                        className={`flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] leading-snug transition-colors ${active ? 'bg-brand-600 font-semibold text-white shadow-sm' : 'text-ink-soft hover:bg-field'}`}
                      >
                        {typeof r.no === 'number' && (
                          <span className={`mt-px w-6 shrink-0 font-slip text-[11px] tabular-nums ${active ? 'text-white/75' : 'text-ink-mute'}`}>{r.no}.</span>
                        )}
                        <span className="min-w-0 flex-1">{r.title}</span>
                        {!av.ok && <Icon name="lock" className={`mt-0.5 h-3 w-3 shrink-0 ${active ? 'text-white/75' : 'text-amber-600'}`} />}
                      </button>
                    </li>
                  );
                })}
                {filtered.length === 0 && <li className="px-3 py-4 text-center text-xs text-ink-mute">No report matches “{query}”.</li>}
              </ul>
            </nav>
          </div>
        </aside>

        <div className="min-w-0">
          <div className="mb-4 xl:hidden">
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-ink-soft">Choose a report in {meta?.short ?? 'this section'}</span>
              <Select value={selectedId ?? ''} onChange={(e) => selectReport(e.target.value)}>
                {reports.map((r) => <option key={r.id} value={r.id}>{typeof r.no === 'number' ? `${r.no}. ` : ''}{r.title}{availabilityOf(r).ok ? '' : ' — needs more data'}</option>)}
              </Select>
            </label>
          </div>
          {selectedId && <ReportWorkspace key={selectedId} reportId={selectedId} />}
        </div>
      </div>
    </div>
  );
}
