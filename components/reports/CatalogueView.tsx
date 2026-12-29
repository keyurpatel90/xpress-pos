'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Icon } from '@/components/Icon';
import { Select } from '@/components/ui';
import { CATALOG, searchReports } from '@/lib/reports/catalog';
import { SECTION_LIST, type ReportMeta } from '@/lib/reports/types';

const BROWSE_SECTIONS = SECTION_LIST.filter((s) => !['dashboard', 'ai', 'saved'].includes(s.id));

export function availabilityOf(def: ReportMeta): { ok: boolean; label: string } {
  const b = def.builder;
  if (b.kind === 'unavailable') return { ok: false, label: 'Needs more data' };
  if (b.kind === 'kitchenTime') return { ok: false, label: 'Needs kitchen timestamps' };
  if (b.kind === 'inventory') {
    if (['theoretical', 'variance', 'food_cost', 'recipe_margin'].includes(b.mode)) return { ok: false, label: 'Needs recipes' };
    return { ok: false, label: 'Needs inventory' };
  }
  return { ok: true, label: 'Available' };
}

export function CatalogueView() {
  const [query, setQuery] = useState('');
  const [section, setSection] = useState<string>('all');

  const results = useMemo(() => searchReports(query, section).filter((r) => r.section !== 'dashboard'), [query, section]);
  const grouped = useMemo(() => BROWSE_SECTIONS.map((s) => ({ section: s, reports: results.filter((r) => r.section === s.id) })).filter((g) => g.reports.length > 0), [results]);
  const blockedCount = CATALOG.filter((r) => r.builder.kind === 'unavailable').length;
  const numbered = CATALOG.filter((r) => typeof r.no === 'number').length;

  return (
    <div className="min-w-0">
      <div className="mb-4">
        <p className="label-caps">Report catalogue</p>
        <h1 className="mt-1 font-display text-2xl font-extrabold tracking-tight text-ink">Every report in the Reporting Centre</h1>
        <p className="mt-1 max-w-3xl text-sm leading-relaxed text-ink-mute">
          {numbered} numbered report templates plus the owner dashboard. {numbered - blockedCount} are built directly on your Xpress POS tables; the remaining {blockedCount} are listed with the exact data dependency they need, so nothing is ever filled with sample numbers.
        </p>
      </div>

      <div className="card mb-5 flex flex-wrap items-center gap-2 p-3">
        <label className="relative min-w-[220px] flex-1">
          <span className="sr-only">Search reports</span>
          <Icon name="search" className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-ink-mute" />
          <input
            value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name, number or what you want to know…"
            className="h-10 w-full rounded-lg border border-line bg-slate-50 pl-9 pr-3 text-sm placeholder:text-ink-mute focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20"
          />
        </label>
        <div className="w-full sm:w-64">
          <label htmlFor="catalogue-section" className="sr-only">Filter by section</label>
          <Select id="catalogue-section" value={section} onChange={(e) => setSection(e.target.value)}>
            <option value="all">All sections</option>
            {BROWSE_SECTIONS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </Select>
        </div>
        <span className="text-xs text-ink-mute">{results.length} report{results.length === 1 ? '' : 's'}</span>
      </div>

      {grouped.length === 0 && (
        <div className="card p-8 text-center text-sm text-ink-mute">No report matches “{query}”. Try “sales”, “kitchen”, “item” or “tax”.</div>
      )}

      <div className="flex flex-col gap-6">
        {grouped.map(({ section: s, reports }) => (
          <section key={s.id} aria-labelledby={`cat-${s.id}`}>
            <div className="mb-2 flex items-center gap-2">
              <span className="rounded-xl bg-brand-50 p-1.5 text-brand-700"><Icon name={s.icon} className="h-4 w-4" /></span>
              <h2 id={`cat-${s.id}`} className="font-display text-lg font-bold tracking-tight text-ink">{s.label}</h2>
              <span className="text-xs text-ink-mute">{reports.length}</span>
            </div>
            <ul className="grid gap-2 md:grid-cols-2">
              {reports.map((r) => {
                const av = availabilityOf(r);
                return (
                  <li key={r.id}>
                    <Link href={`/app/reports/r/${r.id}`} className="card group flex h-full items-start gap-3 p-3.5 transition hover:border-brand-300 hover:shadow-lift">
                      <span className="mt-0.5 w-7 shrink-0 text-right font-slip text-xs font-semibold tabular-nums text-ink-mute">{r.no ?? '—'}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-display text-sm font-bold leading-snug text-ink group-hover:text-brand-700">{r.title}</span>
                        <span className="mt-0.5 block text-xs leading-relaxed text-ink-mute line-clamp-2">{r.description}</span>
                        <span className={`mt-2 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${av.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>
                          {!av.ok && <Icon name="lock" className="h-2.5 w-2.5" />}
                          {av.label}
                        </span>
                      </span>
                      <Icon name="chev" className="mt-1 h-4 w-4 shrink-0 -rotate-90 text-ink-mute opacity-0 transition-opacity group-hover:opacity-100" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
