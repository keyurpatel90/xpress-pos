import type { ValueFormat } from './types';

const CURRENCY_DECIMALS: Record<string, number> = { INR: 0, USD: 2, EUR: 2, GBP: 2, AED: 2, AUD: 2, CAD: 2, SGD: 2 };

export function currencyDecimals(currency: string) {
  const d = CURRENCY_DECIMALS[currency];
  if (d !== undefined) return d;
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

export function fmtMoney(value: number | null | undefined, currency = 'INR', decimals?: number) {
  const n = Number(value ?? 0);
  const digits = decimals ?? currencyDecimals(currency);
  const locale = currency === 'INR' ? 'en-IN' : 'en';
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits,
    }).format(n);
  } catch {
    return `₹${n.toLocaleString(locale, { maximumFractionDigits: digits })}`;
  }
}

export function fmtNumber(value: number | null | undefined, decimals = 0) {
  const n = Number(value ?? 0);
  return n.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

export function fmtPercent(value: number | null | undefined, decimals = 1) {
  const n = Number(value ?? 0);
  return `${n.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}%`;
}

export function fmtMinutes(value: number | null | undefined) {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return '-';
  if (n < 60) return `${n.toLocaleString('en-IN', { maximumFractionDigits: 1 })} min`;
  const h = Math.floor(n / 60);
  const m = Math.round(n - h * 60);
  return m === 0 ? `${h} hr` : `${h} hr ${m} min`;
}

export function fmtDuration(value: number | null | undefined) {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return '-';
  const abs = Math.abs(Math.round(n));
  const h = Math.floor(abs / 60);
  const m = abs - h * 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}

export function fmtValue(value: number | null | undefined, format: ValueFormat, currency = 'INR') {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return format === 'text' ? '' : '-';
  switch (format) {
    case 'currency':
      return fmtMoney(value, currency);
    case 'percent':
      return fmtPercent(value);
    case 'minutes':
      return fmtMinutes(value);
    case 'duration':
      return fmtDuration(value);
    case 'decimal':
      return fmtNumber(value, 1);
    case 'text':
      return String(value);
    default:
      return fmtNumber(value);
  }
}

export function fmtDelta(delta: number | null | undefined) {
  if (delta === null || delta === undefined || !Number.isFinite(delta)) return '—';
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : '';
  return `${sign}${Math.abs(delta).toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`;
}

export function changePct(current: number | null | undefined, previous: number | null | undefined) {
  if (current === null || current === undefined || previous === null || previous === undefined) return null;
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return null;
  if (previous === 0) return current === 0 ? 0 : null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

export function fmtDateTime(iso: string | null | undefined, tz: string) {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleString('en-IN', {
      day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: tz || 'Asia/Kolkata',
    });
  } catch {
    return new Date(iso).toLocaleString('en-IN');
  }
}

export function fmtTime(iso: string | null | undefined, tz: string) {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: tz || 'Asia/Kolkata' });
  } catch {
    return new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  }
}

export function hourLabel(hour: number) {
  const h = ((hour % 24) + 24) % 24;
  const suffix = h < 12 ? 'AM' : 'PM';
  const display = h % 12 === 0 ? 12 : h % 12;
  return `${display} ${suffix}`;
}
