'use client';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useToast } from '@/components/app/AppProvider';
import { Icon } from '@/components/Icon';
import { Btn, Loading, PageHeader, Segmented, Select } from '@/components/ui';
import { ASK_EXAMPLES } from '@/lib/reports/catalog';
import { AnswerCard, type AnswerLike } from './AnswerCard';
import { useMeta, useReportResult } from './hooks';
import { InsightsList } from './report-ui';
import { useView } from './view';

const PERIOD_OPTIONS = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'this_week', label: 'This week' },
  { id: 'last_week', label: 'Last week' },
  { id: 'this_month', label: 'This month' },
  { id: 'last_30', label: 'Last 30 days' },
];

type ChatMessage = { id: number; question: string; answer?: AnswerLike; error?: string; loading?: boolean };

export function AiCenterView() {
  const { view, setView } = useView();
  const toast = useToast();
  const { meta, reloadMeta } = useMeta();
  const [sensitivity, setSensitivity] = useState<'low' | 'medium' | 'high'>('medium');
  const [sensitivitySaved, setSensitivitySaved] = useState(false);
  const [savingSensitivity, setSavingSensitivity] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [asking, setAsking] = useState(false);
  const [summary, setSummary] = useState<AnswerLike | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const nextId = useRef(1);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (meta?.settings.alertSensitivity) setSensitivity(meta.settings.alertSensitivity);
    if (meta?.settings.persisted) setSensitivitySaved(true);
  }, [meta]);

  useEffect(() => { setSummary(null); }, [view.preset, view.from, view.to]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, [messages.length, asking]);

  const dashboard = useReportResult('owner-dashboard', view, true, `&sensitivity=${sensitivity}`);

  const ask = async (question: string) => {
    const text = question.trim();
    if (!text || asking) return;
    const id = nextId.current;
    nextId.current += 1;
    setMessages((prev) => [...prev.slice(-9), { id, question: text, loading: true }]);
    setInput('');
    setAsking(true);
    try {
      const res = await fetch('/api/reports/ask', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: text, preset: view.preset, from: view.from, to: view.to }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((json as { error?: string }).error || 'Unable to answer right now');
      setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, loading: false, answer: json as AnswerLike } : m)));
    } catch (e) {
      const message = (e as Error).message;
      setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, loading: false, error: message } : m)));
    } finally {
      setAsking(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void ask(input);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.shiftKey) return;
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    void ask(input);
  };

  const changeSensitivity = async (value: 'low' | 'medium' | 'high') => {
    setSensitivity(value);
    if (!meta?.capabilities.savedReports) return;
    setSavingSensitivity(true);
    try {
      const res = await fetch('/api/reports/settings', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ alertSensitivity: value }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSensitivitySaved(false);
        if (res.status !== 409) throw new Error((json as { error?: string }).error || 'Unable to save sensitivity');
      } else {
        setSensitivitySaved(true);
        void reloadMeta();
      }
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSavingSensitivity(false);
    }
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
      <PageHeader
        title="AI Insights"
        subtitle="Ask Xpress answers questions from your own POS records, and flags what needs attention before you ask."
      />

      <div className="card mb-5 flex flex-wrap items-center gap-3 p-3">
        <div className="w-[170px]">
          <label htmlFor="ai-period" className="sr-only">Default period for questions</label>
          <Select id="ai-period" value={PERIOD_OPTIONS.some((p) => p.id === view.preset) ? view.preset : 'today'} onChange={(e) => setView({ preset: e.target.value as typeof view.preset, from: undefined, to: undefined })}>
            {PERIOD_OPTIONS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </Select>
        </div>
        <span className="text-xs text-ink-mute">Used when your question does not name a date — <span className="font-semibold text-ink-soft">“yesterday”, “this week”, “last month”</span> in the question always wins.</span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-ink-soft">Alert sensitivity</span>
          <Segmented
            value={sensitivity}
            onChange={(v) => void changeSensitivity(v)}
            options={[{ id: 'low', label: 'Low' }, { id: 'medium', label: 'Medium' }, { id: 'high', label: 'High' }]}
          />
          {savingSensitivity && <span className="text-[11px] text-ink-mute">Saving…</span>}
        </div>
      </div>
      {meta && !meta.settings.persisted && (
        <p className="mb-4 -mt-2 text-xs leading-relaxed text-ink-mute">
          Sensitivity is applied for this session. Run <code className="rounded bg-field px-1 py-0.5 font-slip text-[11px]">supabase/reporting.sql</code> once to save it, the SLA target and the closing time for your restaurant.
        </p>
      )}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.12fr)_minmax(0,0.88fr)]">
        {/* Ask Xpress */}
        <section aria-labelledby="ask-xpress-title" className="card flex min-w-0 flex-col p-4">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-600 text-white shadow-glow"><Icon name="sparkle" className="h-5 w-5" /></span>
            <div className="min-w-0">
              <h2 id="ask-xpress-title" className="font-display text-lg font-bold tracking-tight text-ink">Ask Xpress</h2>
              <p className="mt-0.5 text-sm text-ink-mute">Every number is calculated from verified report queries first — AI only helps phrase the answer.</p>
            </div>
          </div>

          <div className="mt-4 flex max-h-[520px] flex-1 flex-col gap-3 overflow-y-auto pr-0.5">
            {messages.length === 0 && (
              <div>
                <p className="text-sm text-ink-soft">Try one of these:</p>
                <div className="mt-2 grid gap-1.5">
                  {ASK_EXAMPLES.slice(0, 8).map((q) => (
                    <button key={q} type="button" onClick={() => void ask(q)}
                      className="flex items-center justify-between gap-2 rounded-xl border border-line bg-white px-3 py-2 text-left text-sm text-ink-soft transition-colors hover:border-brand-300 hover:bg-brand-50/40 hover:text-ink">
                      <span>{q}</span>
                      <Icon name="send" className="h-3.5 w-3.5 shrink-0 text-ink-mute" />
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m) => (
              <div key={m.id} className="flex flex-col gap-2">
                <p className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-brand-600 px-3.5 py-2 text-sm font-medium text-white shadow-sm">{m.question}</p>
                {m.loading && (
                  <div className="flex items-center gap-2 rounded-2xl border border-line bg-field px-3.5 py-2.5 text-sm text-ink-mute" role="status">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-brand-500" /> Calculating from your records…
                  </div>
                )}
                {m.error && <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">{m.error}</div>}
                {m.answer && <AnswerCard answer={m.answer} onAsk={(q) => void ask(q)} />}
              </div>
            ))}
            <div ref={endRef} />
          </div>

          <form onSubmit={onSubmit} className="mt-3 flex items-end gap-2 border-t border-line pt-3">
            <label htmlFor="ask-input" className="sr-only">Ask a question about your restaurant</label>
            <textarea
              id="ask-input" rows={2} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={onKeyDown} maxLength={400}
              placeholder="e.g. How much did I sell yesterday? Which station is slowest?"
              className="input h-auto min-h-[44px] flex-1 resize-none py-2.5"
            />
            <Btn type="submit" loading={asking} disabled={input.trim().length < 3}>
              <Icon name="send" className="h-3.5 w-3.5" /> Ask
            </Btn>
          </form>
          <p className="mt-1.5 text-[11px] text-ink-mute">Press Enter to ask, Shift + Enter for a new line. Questions are limited to your restaurant’s own data and the reports in this centre.</p>
        </section>

        {/* Insights & summary */}
        <div className="flex min-w-0 flex-col gap-5">
          <section aria-labelledby="daily-summary-title" className="card p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 id="daily-summary-title" className="font-display text-lg font-bold tracking-tight text-ink">Daily owner summary</h2>
                <p className="mt-0.5 text-sm text-ink-mute">A complete recap for the selected period: sales, orders, payments, cancellations and what to look at next.</p>
              </div>
              <Btn variant={summary ? 'secondary' : 'primary'} size="sm" onClick={() => void generateSummary()} loading={summaryLoading}>
                <Icon name="bolt" className="h-3.5 w-3.5" /> {summary ? 'Regenerate' : 'Generate summary'}
              </Btn>
            </div>
            {summary && <div className="mt-3"><AnswerCard answer={summary} dense /></div>}
          </section>

          <section aria-labelledby="owner-insights-title" className="card p-4">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 id="owner-insights-title" className="font-display text-lg font-bold tracking-tight text-ink">Owner insights &amp; alerts</h2>
                <p className="mt-0.5 text-sm text-ink-mute">
                  {dashboard.result ? `${dashboard.result.period.label} compared with ${dashboard.result.previous?.label ?? 'no previous period'}.` : 'Automatic checks on sales, discounts, cancellations, kitchen load and payments.'}
                </p>
              </div>
              {dashboard.validating && <span className="text-[11px] text-ink-mute">Updating…</span>}
            </div>
            <div className="mt-3">
              {dashboard.loading && !dashboard.result && <Loading variant="list" />}
              {dashboard.error && !dashboard.result && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{dashboard.error.message}</p>}
              {dashboard.result && <InsightsList insights={dashboard.result.insights ?? []} />}
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-ink-mute">
              Alerts need a minimum number of bills so noise is not reported as a trend. Sensitivity scales the thresholds: high reacts earlier, low only reacts to larger moves.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
