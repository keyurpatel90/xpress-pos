'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useToast } from '@/components/app/AppProvider';
import { Icon } from '@/components/Icon';
import { Btn, Loading } from '@/components/ui';
import type { ChartSpec, Filters, PeriodPreset } from '@/lib/reports/types';
import { AnswerCard, type AnswerLike } from './AnswerCard';
import { FilterBar } from './FilterBar';
import { useMeta, useReportResult } from './hooks';
import { ReportContent } from './report-ui';
import { buildReportHref, PRESET_OPTIONS, useView } from './view';

const DASHBOARD_FILTERS = ['orderType', 'payment', 'staff'] as const;

export function DashboardView({ restaurantName }: { restaurantName: string }) {
  const { view, setView } = useView();
  const router = useRouter();
  const sp = useSearchParams();
  const toast = useToast();
  const { meta } = useMeta();
  const { result, error, loading, validating, reload } = useReportResult('owner-dashboard', view);
  const [summary, setSummary] = useState<AnswerLike | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);

  // Apply the saved default range once when the URL has no explicit period.
  useEffect(() => {
    if (!meta?.settings.persisted) return;
    if (sp.get('preset') || sp.get('from')) return;
    const preset = meta.settings.defaultPreset as PeriodPreset;
    if (PRESET_OPTIONS.some((p) => p.id === preset) && preset !== view.preset) {
      setView({ preset });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta]);

  useEffect(() => { setSummary(null); }, [result?.period.from, result?.period.to]);

  const applyView = (patch: Parameters<typeof setView>[0]) => setView(patch);
  const onDrill = (spec: ChartSpec, value: string, second?: string) => {
    const drill = spec.drill;
    if (!drill || !drill.param) return;
    const filters: Filters = { ...view.filters, [drill.param]: value };
    if (drill.second && second !== undefined) filters[drill.second] = second;
    router.push(buildReportHref(drill.reportId, view, { filters }));
  };

  const generateSummary = async () => {
    setSummaryLoading(true);
    try {
      const res = await fetch('/api/reports/ask', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'summary', question: 'Give me a complete business summary', preset: view.preset, from: view.from, to: view.to }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((json as { error?: string }).error || 'Unable to build the summary');
      setSummary(json as AnswerLike);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSummaryLoading(false);
    }
  };

  return (
    <div className="min-w-0">
      <div className="rp-no-print mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="label-caps">Reporting Centre</p>
          <p className="mt-1 text-sm text-ink-mute">
            {restaurantName} · business intelligence for sales, kitchen, payments and staff.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/app/reports/catalogue" className="btn btn-secondary btn-sm">
            <Icon name="book" className="h-3.5 w-3.5" /> All reports
          </Link>
          <Link href="/app/reports/s/ai" className="btn btn-primary btn-sm">
            <Icon name="sparkle" className="h-3.5 w-3.5" /> Ask Xpress
          </Link>
        </div>
      </div>

      <FilterBar
        filterKeys={[...DASHBOARD_FILTERS]}
        meta={meta}
        view={view}
        period={result?.period}
        onApply={applyView}
        onRefresh={() => { void reload(); }}
        validating={validating}
      />

      {error && !result && (
        <div className="card p-6 text-center">
          <p className="font-display text-base font-bold text-ink">The dashboard could not be loaded</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-ink-mute">{error.message}</p>
          <Btn variant="secondary" size="sm" className="mt-4" onClick={() => { void reload(); }}>Try again</Btn>
        </div>
      )}
      {loading && !result && !error && <Loading variant="report" />}

      {result && (
        <>
          <section className="rp-no-print card mb-5 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="label-caps">Daily summary</p>
                <p className="mt-1 text-sm text-ink-soft">
                  A plain-language recap of {result.period.label.toLowerCase()} built from the same verified figures below.
                </p>
              </div>
              <Btn variant={summary ? 'secondary' : 'primary'} size="sm" onClick={() => void generateSummary()} loading={summaryLoading}>
                <Icon name="sparkle" className="h-3.5 w-3.5" /> {summary ? 'Regenerate summary' : 'Generate summary'}
              </Btn>
            </div>
            {summary && (
              <div className="mt-3">
                <AnswerCard answer={summary} dense />
              </div>
            )}
          </section>

          <ReportContent
            result={result}
            onDrill={onDrill}
            query={{ sort: view.sort, dir: view.dir, q: view.q }}
            onTableQuery={(patch) => setView(patch)}
            tableLoading={validating}
          />

          <div className="rp-no-print mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { href: '/app/reports/s/sales', icon: 'chart', title: 'Sales & Revenue', text: 'Daily trend, hourly peaks and station revenue.' },
              { href: '/app/reports/s/kitchen', icon: 'flame', title: 'Kitchen Performance', text: 'KOT ageing, station load and prep times.' },
              { href: '/app/reports/s/menu', icon: 'menu', title: 'Menu Performance', text: 'Best sellers, slow movers and menu mix.' },
              { href: '/app/reports/s/payments', icon: 'card', title: 'Payments & Cash', text: 'Collections by method and reconciliation.' },
            ].map((c) => (
              <Link key={c.href} href={c.href} className="card group flex items-start gap-3 p-4 transition hover:border-brand-300 hover:shadow-lift">
                <span className="rounded-xl bg-brand-50 p-2 text-brand-700"><Icon name={c.icon} className="h-4 w-4" /></span>
                <span className="min-w-0">
                  <span className="block font-display text-sm font-bold text-ink group-hover:text-brand-700">{c.title}</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-ink-mute">{c.text}</span>
                </span>
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
