'use client';
import { useState, type KeyboardEvent } from 'react';
import { fmtValue } from '@/lib/reports/format';
import type { ChartSpec, ColorKey, ValueFormat } from '@/lib/reports/types';

export const CHART_COLORS: Record<ColorKey, string> = {
  violet: '#8800FF',
  slate: '#64748B',
  amber: '#F59E0B',
  emerald: '#0F9D76',
  rose: '#E11D48',
  sky: '#0284C7',
};

const compactFmt = (currency: string) => {
  try {
    return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en', { notation: 'compact', maximumFractionDigits: 1 });
  } catch {
    return new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
  }
};

function compactTick(value: number, format: ValueFormat, currency: string) {
  if (value === 0) return '0';
  if (format === 'currency') {
    try {
      return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en', { style: 'currency', currency, notation: 'compact', maximumFractionDigits: 1 }).format(value);
    } catch {
      return `₹${compactFmt(currency).format(value)}`;
    }
  }
  if (format === 'percent') return `${Math.round(value * 10) / 10}%`;
  if (format === 'minutes') return `${Math.round(value * 10) / 10}m`;
  return compactFmt(currency).format(value);
}

function niceMax(value: number) {
  if (!Number.isFinite(value) || value <= 0) return 10;
  const exp = Math.floor(Math.log10(value));
  const base = 10 ** exp;
  const steps = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
  for (const s of steps) {
    if (value <= s * base) return s * base;
  }
  return 10 * base;
}

function truncate(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

type ChartProps = {
  spec: ChartSpec;
  currency: string;
  onDrill?: (value: string, second?: string) => void;
  compact?: boolean;
};

function hasValues(spec: ChartSpec) {
  if (spec.type === 'heatmap') return !!spec.heat && spec.heat.values.some((row) => row.some((v) => v > 0));
  return spec.categories.length > 0 && spec.series.some((s) => s.values.some((v) => v !== 0));
}

export function Chart({ spec, currency, onDrill, compact }: ChartProps) {
  if (!hasValues(spec)) {
    return (
      <div className="flex h-44 items-center justify-center px-4 text-center text-sm text-ink-mute">
        {spec.empty ?? 'No data for this period.'}
      </div>
    );
  }
  const props = { spec, currency, onDrill, compact };
  if (spec.type === 'line') return <LineChart {...props} />;
  if (spec.type === 'bar') return <BarChart {...props} stacked={false} />;
  if (spec.type === 'stacked') return <BarChart {...props} stacked />;
  if (spec.type === 'hbar') return <HBarChart {...props} />;
  if (spec.type === 'donut') return <DonutChart {...props} />;
  if (spec.type === 'heatmap') return <Heatmap {...props} />;
  return null;
}

export function Legend({ spec, currency }: { spec: ChartSpec; currency: string }) {
  if (!spec.series.length || spec.type === 'donut' || spec.type === 'heatmap' || spec.type === 'hbar') return null;
  void currency;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
      {spec.series.map((s) => (
        <span key={s.name} className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-soft">
          <span className="h-2 w-2 rounded-full" style={{ background: CHART_COLORS[s.color ?? 'violet'] }} aria-hidden="true" />
          {s.name}
        </span>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Line chart
// ---------------------------------------------------------------------------------------------

function LineChart({ spec, currency, onDrill }: ChartProps) {
  const W = 720; const H = 250;
  const pad = { t: 14, r: 26, b: 28, l: 56 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;
  const n = spec.categories.length;
  const max = niceMax(Math.max(...spec.series.flatMap((s) => s.values)));
  const x = (i: number) => pad.l + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const y = (v: number) => pad.t + plotH - (Math.max(0, v) / max) * plotH;
  const ticks = [0, max / 3, (max * 2) / 3, max];
  const labelEvery = Math.max(1, Math.ceil(n / 7));
  const values = spec.categoryValues;

  return (
    <div className="w-full">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={spec.title}>
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="#E2E8F0" strokeWidth={1} strokeDasharray={i === 0 ? undefined : '3 4'} />
            <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" className="fill-slate-500" fontSize={10.5}>{compactTick(t, spec.format, currency)}</text>
          </g>
        ))}
        {spec.series.map((s, si) => {
          const pts = s.values.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
          const color = CHART_COLORS[s.color ?? 'violet'];
          const area = si === 0 && n > 1
            ? `${pts} L${x(n - 1).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z`
            : null;
          return (
            <g key={s.name}>
              {area && <path d={area} fill={color} opacity={0.07} />}
              <path d={pts} fill="none" stroke={color} strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" strokeDasharray={si > 0 && s.name === 'Previous period' ? '5 4' : undefined} />
              {n <= 31 && s.values.map((v, i) => (
                <circle key={i} cx={x(i)} cy={y(v)} r={2.6} fill="#fff" stroke={color} strokeWidth={1.8}>
                  <title>{`${spec.categories[i]} · ${s.name}: ${fmtValue(v, spec.format, currency)}`}</title>
                </circle>
              ))}
            </g>
          );
        })}
        {onDrill && values && spec.drill && n <= 40 && spec.categories.map((c, i) => (
          <rect
            key={i} x={x(i) - Math.max(6, plotW / Math.max(1, n) / 2)} y={pad.t} width={Math.max(12, plotW / Math.max(1, n))} height={plotH}
            fill="transparent" className="cursor-pointer" onClick={() => onDrill(String(values[i]))}
          />
        ))}
        {spec.categories.map((c, i) => (i % labelEvery === 0 ? (
          <text key={i} x={x(i)} y={H - 8} textAnchor="middle" className="fill-slate-500" fontSize={10.5}>{truncate(c, 10)}</text>
        ) : null))}
      </svg>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Vertical bar chart (simple & stacked)
// ---------------------------------------------------------------------------------------------

function BarChart({ spec, currency, onDrill, stacked }: ChartProps & { stacked: boolean }) {
  const W = 720; const H = 250;
  const pad = { t: 14, r: 26, b: 28, l: 56 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;
  const n = spec.categories.length;
  const totals = spec.categories.map((_, i) => spec.series.reduce((s, ser) => s + Math.max(0, ser.values[i] ?? 0), 0));
  const max = niceMax(Math.max(1, ...(stacked ? totals : spec.series.flatMap((s) => s.values.map((v) => Math.max(0, v))))));
  const band = plotW / n;
  const y = (v: number) => pad.t + plotH - (Math.max(0, v) / max) * plotH;
  const ticks = [0, max / 3, (max * 2) / 3, max];
  const labelEvery = Math.max(1, Math.ceil(n / 8));
  const values = spec.categoryValues;
  const interact = !!onDrill && !!spec.drill && !!values;

  const select = (i: number) => {
    if (interact && values) onDrill!(String(values[i]));
  };
  const onKey = (e: KeyboardEvent, i: number) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(i); }
  };

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={spec.title}>
      {ticks.map((t, i) => (
        <g key={i}>
          <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="#E2E8F0" strokeWidth={1} strokeDasharray={i === 0 ? undefined : '3 4'} />
          <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" className="fill-slate-500" fontSize={10.5}>{compactTick(t, spec.format, currency)}</text>
        </g>
      ))}
      {spec.categories.map((c, i) => {
        const cx = pad.l + band * i;
        if (stacked) {
          let acc = 0;
          return (
            <g key={i} className={interact ? 'cursor-pointer' : undefined} onClick={() => select(i)} tabIndex={interact ? 0 : undefined} onKeyDown={interact ? (e) => onKey(e, i) : undefined} role={interact ? 'button' : undefined} aria-label={interact ? `${c}: ${fmtValue(totals[i], spec.format, currency)}` : undefined}>
              <title>{`${c}: ${fmtValue(totals[i], spec.format, currency)}`}</title>
              {spec.series.map((s) => {
                const v = Math.max(0, s.values[i] ?? 0);
                const top = y(acc + v);
                const h = Math.max(0, y(acc) - top);
                acc += v;
                if (v <= 0) return null;
                return <rect key={s.name} x={cx + band * 0.18} y={top} width={band * 0.64} height={h} fill={CHART_COLORS[s.color ?? 'violet']} rx={1.5} />;
              })}
            </g>
          );
        }
        const groupW = band * 0.68;
        const barW = Math.max(2, groupW / spec.series.length - 1.5);
        return (
          <g key={i} className={interact ? 'cursor-pointer' : undefined} onClick={() => select(i)} tabIndex={interact ? 0 : undefined} onKeyDown={interact ? (e) => onKey(e, i) : undefined} role={interact ? 'button' : undefined} aria-label={interact ? `${c}: ${fmtValue(totals[i], spec.format, currency)}` : undefined}>
            <title>{`${c}: ${spec.series.map((s) => `${s.name} ${fmtValue(s.values[i] ?? 0, spec.format, currency)}`).join(', ')}`}</title>
            {spec.series.map((s, si) => {
              const v = Math.max(0, s.values[i] ?? 0);
              const top = y(v);
              return (
                <rect key={s.name} x={cx + (band - groupW) / 2 + si * (barW + 1.5)} y={top} width={barW} height={Math.max(0, y(0) - top)} fill={CHART_COLORS[s.color ?? 'violet']} rx={2.5} />
              );
            })}
          </g>
        );
      })}
      {spec.categories.map((c, i) => (i % labelEvery === 0 ? (
        <text key={i} x={pad.l + band * i + band / 2} y={H - 8} textAnchor="middle" className="fill-slate-500" fontSize={10.5}>{truncate(c, 8)}</text>
      ) : null))}
    </svg>
  );
}

// ---------------------------------------------------------------------------------------------
// Horizontal bars (HTML for crisp labels on every screen)
// ---------------------------------------------------------------------------------------------

function HBarChart({ spec, currency, onDrill }: ChartProps) {
  const series = spec.series[0];
  if (!series) return null;
  const values = spec.categoryValues;
  const max = Math.max(1, ...series.values.map((v) => Math.max(0, v)));
  const color = CHART_COLORS[series.color ?? 'violet'];
  const rows = spec.categories.map((label, i) => ({ label, value: series.values[i] ?? 0, raw: values?.[i] ?? label }));
  return (
    <ul className="flex flex-col gap-2">
      {rows.map((row) => {
        const pct = Math.max(0, Math.min(100, (row.value / max) * 100));
        const clickable = !!onDrill && !!spec.drill;
        const inner = (
          <>
            <span className="w-28 shrink-0 truncate text-xs font-medium text-ink-soft sm:w-36" title={row.label}>{row.label}</span>
            <span className="relative h-2.5 flex-1 overflow-hidden rounded-full bg-field">
              <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${pct}%`, background: color }} />
            </span>
            <span className="w-24 shrink-0 text-right font-mono text-xs font-semibold tabular-nums text-ink">{fmtValue(row.value, spec.format, currency)}</span>
          </>
        );
        return (
          <li key={row.label}>
            {clickable ? (
              <button type="button" onClick={() => onDrill!(row.raw)} className="flex w-full items-center gap-3 rounded-lg px-1 py-1 text-left transition-colors hover:bg-field focus-visible:bg-field" aria-label={`${row.label}: ${fmtValue(row.value, spec.format, currency)} — open detail`}>
                {inner}
              </button>
            ) : (
              <div className="flex items-center gap-3 px-1 py-1">{inner}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// ---------------------------------------------------------------------------------------------
// Donut
// ---------------------------------------------------------------------------------------------

function DonutChart({ spec, currency, onDrill }: ChartProps) {
  const [active, setActive] = useState<number | null>(null);
  const series = spec.series[0];
  if (!series) return null;
  const values = spec.categoryValues;
  const total = series.values.reduce((s, v) => s + Math.max(0, v), 0);
  if (total <= 0) return null;
  const R = 62; const C = 2 * Math.PI * R;
  let offset = 0;
  const slices = spec.categories.map((label, i) => {
    const value = Math.max(0, series.values[i] ?? 0);
    const frac = value / total;
    const len = frac * C;
    const start = offset;
    offset += len;
    return { label, value, frac, len, start, raw: values?.[i] ?? label };
  });
  const palette = ['#8800FF', '#C88EFF', '#64748B', '#F59E0B', '#0F9D76', '#E11D48'];
  const clickable = !!onDrill && !!spec.drill;
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center sm:gap-6">
      <div className="relative h-40 w-40 shrink-0">
        <svg viewBox="0 0 160 160" className="h-full w-full -rotate-90" role="img" aria-label={spec.title}>
          <circle cx="80" cy="80" r={R} fill="none" stroke="#F1F5F9" strokeWidth="22" />
          {slices.map((s, i) => (
            s.value > 0 ? (
              <circle
                key={s.label} cx="80" cy="80" r={R} fill="none" stroke={palette[i % palette.length]} strokeWidth={active === i ? 25 : 22}
                strokeDasharray={`${Math.max(0, s.len - 1.5)} ${C - Math.max(0, s.len - 1.5)}`} strokeDashoffset={-s.start}
                className={clickable ? 'cursor-pointer transition-[stroke-width]' : 'transition-[stroke-width]'}
                onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive((v) => (v === i ? null : v))}
                onClick={() => { if (clickable) onDrill!(s.raw); }}
              >
                <title>{`${s.label}: ${fmtValue(s.value, spec.format, currency)} (${(s.frac * 100).toFixed(1)}%)`}</title>
              </circle>
            ) : null
          ))}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="font-mono text-sm font-bold tabular-nums text-ink">{active !== null ? `${(slices[active].frac * 100).toFixed(0)}%` : fmtValue(total, spec.format, currency)}</span>
          <span className="mt-0.5 max-w-[92px] truncate text-[10px] font-semibold uppercase tracking-wide text-ink-mute">{active !== null ? slices[active].label : 'Total'}</span>
        </div>
      </div>
      <ul className="flex w-full min-w-0 flex-1 flex-col gap-1.5">
        {slices.map((s, i) => {
          const content = (
            <>
              <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: palette[i % palette.length] }} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-sm text-ink-soft" title={s.label}>{s.label}</span>
              <span className="font-mono text-xs font-semibold tabular-nums text-ink">{fmtValue(s.value, spec.format, currency)}</span>
              <span className="w-12 text-right font-mono text-xs tabular-nums text-ink-mute">{(s.frac * 100).toFixed(1)}%</span>
            </>
          );
          return (
            <li key={s.label}>
              {clickable ? (
                <button type="button" onClick={() => onDrill!(s.raw)} onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive(null)}
                  className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left transition-colors hover:bg-field">
                  {content}
                </button>
              ) : (
                <div className="flex items-center gap-2 px-1.5 py-1" onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive(null)}>{content}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Heatmap
// ---------------------------------------------------------------------------------------------

function Heatmap({ spec, currency, onDrill }: ChartProps) {
  const heat = spec.heat;
  if (!heat || !heat.rows.length || !heat.values.length) return null;
  const max = Math.max(1, ...heat.values.flat());
  const cols = heat.cols.length;
  const colLabelEvery = Math.max(1, Math.ceil(cols / 8));
  const clickable = !!onDrill && !!spec.drill;
  const cellColor = (v: number) => {
    if (v <= 0) return '#F8FAFC';
    const alpha = 0.1 + (v / max) * 0.8;
    return `rgba(136, 0, 255, ${alpha.toFixed(3)})`;
  };
  return (
    <div>
      <div className="overflow-x-auto">
        <div className="min-w-[520px]">
          <div className="grid items-center gap-x-1" style={{ gridTemplateColumns: `minmax(110px, 170px) repeat(${cols}, minmax(16px, 1fr)) 52px` }}>
            <span />
            {heat.cols.map((c, i) => (
              <span key={c + i} className="truncate pb-1 text-center text-[10px] font-medium text-ink-mute">{i % colLabelEvery === 0 ? truncate(c, 6) : ''}</span>
            ))}
            <span />
            {heat.rows.map((row, r) => (
              <HeatRow key={row + r} row={row} rowIndex={r} heat={heat} max={max} cellColor={cellColor} clickable={clickable}
                onCell={(c) => { if (clickable) onDrill!(heat.rowValues?.[r] ?? row, heat.colValues?.[c] ?? heat.cols[c]); }}
                currency={currency} />
            ))}
          </div>
        </div>
      </div>
      <p className="mt-2 text-right text-[11px] text-ink-mute">Darker = higher. Hover a cell for the exact value.</p>
    </div>
  );
}

function HeatRow({ row, rowIndex, heat, max, cellColor, clickable, onCell, currency }: {
  row: string; rowIndex: number; heat: NonNullable<ChartSpec['heat']>; max: number;
  cellColor: (v: number) => string; clickable: boolean; onCell: (col: number) => void; currency: string;
}) {
  void currency;
  const values = heat.values[rowIndex] ?? [];
  const total = values.reduce((s, v) => s + v, 0);
  void max;
  return (
    <>
      <span className="truncate py-0.5 pr-2 text-xs font-medium text-ink-soft" title={row}>{row}</span>
      {heat.cols.map((c, i) => (
        <span
          key={c + i}
          title={`${row} · ${c}: ${values[i] ?? 0}`}
          onClick={() => onCell(i)}
          className={`h-5 rounded-[3px] ${clickable ? 'cursor-pointer hover:ring-1 hover:ring-brand-400' : ''}`}
          style={{ background: cellColor(values[i] ?? 0) }}
        />
      ))}
      <span className="pl-2 text-right font-mono text-[11px] font-semibold tabular-nums text-ink">{total}</span>
    </>
  );
}
