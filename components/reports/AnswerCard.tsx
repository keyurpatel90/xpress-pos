'use client';
import Link from 'next/link';
import { Icon } from '@/components/Icon';
import { formatRangeLabel } from '@/lib/reports/dates';

export type AnswerLike = {
  question?: string;
  direct: string;
  numbers: { label: string; value: string }[];
  insight: string;
  action: string;
  report?: { id: string; title: string; href: string };
  context: { from: string; to: string; label: string; tz: string; comparison?: string; filters: Record<string, unknown> };
  aiUsed: boolean;
  missing?: string;
  suggestions?: string[];
};

export function AnswerCard({ answer, onAsk, dense }: { answer: AnswerLike; onAsk?: (question: string) => void; dense?: boolean }) {
  return (
    <article className="rounded-2xl border border-line bg-white p-4 shadow-sm">
      <p className="text-[15px] font-medium leading-relaxed text-ink text-pretty">{answer.direct}</p>

      {answer.missing && (
        <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
          <Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0" />
          <span><span className="font-semibold">Missing data: </span>{answer.missing}</span>
        </div>
      )}

      {answer.numbers.length > 0 && (
        <div className="mt-3.5">
          <p className="label-caps">Important numbers</p>
          <dl className={`mt-1.5 grid gap-2 ${dense ? 'sm:grid-cols-2' : 'sm:grid-cols-2'}`}>
            {answer.numbers.map((n, i) => (
              <div key={`${n.label}-${i}`} className="min-w-0 rounded-xl bg-field px-3 py-2">
                <dt className="truncate text-[11px] font-semibold uppercase tracking-wide text-ink-mute" title={n.label}>{n.label}</dt>
                <dd className="mt-0.5 break-words font-slip text-[13px] font-semibold tabular-nums text-ink">{n.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      <div className="mt-3.5 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-line p-3">
          <p className="label-caps">What it means</p>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">{answer.insight}</p>
        </div>
        <div className="rounded-xl border border-brand-100 bg-brand-50/60 p-3">
          <p className="label-caps !text-brand-700">Suggested action</p>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">{answer.action}</p>
        </div>
      </div>

      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-[11px] text-ink-mute">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1 font-semibold text-ink-soft">
            <Icon name="clock" className="h-3.5 w-3.5" /> {formatRangeLabel(answer.context.from, answer.context.to)}
          </span>
          {answer.context.comparison && <span>Compared with {answer.context.comparison}</span>}
          <span className="inline-flex items-center gap-1">
            <Icon name={answer.aiUsed ? 'sparkle' : 'shield'} className="h-3.5 w-3.5" />
            {answer.aiUsed ? 'Verified from your records · wording refined with AI' : 'Calculated from verified report results'}
          </span>
        </div>
        {answer.report && (
          <Link href={answer.report.href} className="btn btn-secondary btn-sm">
            Open {answer.report.title} <Icon name="external" className="h-3 w-3" />
          </Link>
        )}
      </div>

      {answer.suggestions && answer.suggestions.length > 0 && onAsk && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {answer.suggestions.map((s) => (
            <button key={s} type="button" onClick={() => onAsk(s)} className="rounded-lg border border-line bg-white px-2.5 py-1 text-xs font-medium text-ink-soft transition-colors hover:border-brand-300 hover:text-ink">
              {s}
            </button>
          ))}
        </div>
      )}
    </article>
  );
}
