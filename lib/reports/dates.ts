import type { PeriodPreset } from './types';

export const PRESETS: { id: PeriodPreset; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'this_week', label: 'This week' },
  { id: 'last_week', label: 'Last week' },
  { id: 'this_month', label: 'This month' },
  { id: 'last_month', label: 'Last month' },
  { id: 'last_7', label: 'Last 7 days' },
  { id: 'last_30', label: 'Last 30 days' },
  { id: 'last_90', label: 'Last 90 days' },
  { id: 'custom', label: 'Custom range' },
];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  return y >= 2000 && m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function addDays(date: string, days: number) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function diffDays(from: string, to: string) {
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000);
}

export function enumerateDates(from: string, to: string) {
  const out: string[] = [];
  const total = diffDays(from, to);
  for (let i = 0; i <= total; i += 1) out.push(addDays(from, i));
  return out;
}

export function dayOfWeek(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function startOfWeek(date: string) {
  const dow = dayOfWeek(date);
  return addDays(date, -((dow + 6) % 7));
}

export function endOfWeek(date: string) {
  return addDays(startOfWeek(date), 6);
}

export function startOfMonth(date: string) {
  return `${date.slice(0, 7)}-01`;
}

export function endOfMonth(date: string) {
  const [y, m] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

const partsCache = new Map<string, Intl.DateTimeFormat>();
function tzFormatter(tz: string) {
  let f = partsCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    partsCache.set(tz, f);
  }
  return f;
}

export type LocalParts = { date: string; hour: number; minute: number; weekday: number };

export function localParts(iso: string | null | undefined, tz: string): LocalParts | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  let f: Intl.DateTimeFormat;
  try {
    f = tzFormatter(tz || 'Asia/Kolkata');
  } catch {
    f = tzFormatter('Asia/Kolkata');
  }
  const parts = f.formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const date = `${get('year')}-${get('month')}-${get('day')}`;
  const hour = Number(get('hour'));
  const minute = Number(get('minute'));
  return { date, hour: hour === 24 ? 0 : hour, minute, weekday: dayOfWeek(date) };
}

/** Business date for a timestamp. Times before the closing time roll back to the previous business day. */
export function businessDate(iso: string | null | undefined, tz: string, closeMinutes = 0) {
  const lp = localParts(iso, tz);
  if (!lp) return null;
  const shifted = lp.hour * 60 + lp.minute - closeMinutes;
  if (shifted >= 0) return lp.date;
  return addDays(lp.date, Math.floor(shifted / 1440));
}

export function todayInTz(tz: string, now = new Date()) {
  const lp = localParts(now.toISOString(), tz);
  return lp?.date ?? now.toISOString().slice(0, 10);
}

/** Offset of the zone's wall clock from UTC at a given instant, in ms (positive east of UTC). */
function tzOffsetMs(instant: number, tz: string) {
  const parts = tzFormatter(tz || 'Asia/Kolkata').formatToParts(new Date(instant));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const wall = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'));
  return wall - instant;
}

/** UTC instant of local midnight on a calendar date in the restaurant timezone. */
export function zonedMidnightUtc(date: string, tz: string) {
  const [y, m, d] = date.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d);
  let ts = guess - tzOffsetMs(guess, tz);
  ts = guess - tzOffsetMs(ts, tz);
  return ts;
}

/** UTC instant at which a business day starts (midnight minus the configured closing time). */
export function businessDayStartUtc(date: string, tz: string, closeMinutes = 0) {
  return zonedMidnightUtc(date, tz) - closeMinutes * 60000;
}

export function resolvePreset(preset: PeriodPreset, tz: string, now = new Date()): { from: string; to: string; preset: PeriodPreset } {
  const today = todayInTz(tz, now);
  let from = today;
  let to = today;
  switch (preset) {
    case 'yesterday':
      from = addDays(today, -1);
      to = from;
      break;
    case 'this_week':
      from = startOfWeek(today);
      to = today;
      break;
    case 'last_week': {
      const start = addDays(startOfWeek(today), -7);
      from = start;
      to = addDays(start, 6);
      break;
    }
    case 'this_month':
      from = startOfMonth(today);
      to = today;
      break;
    case 'last_month': {
      const prevEnd = addDays(startOfMonth(today), -1);
      from = startOfMonth(prevEnd);
      to = endOfMonth(prevEnd);
      break;
    }
    case 'last_7':
      from = addDays(today, -6);
      break;
    case 'last_30':
      from = addDays(today, -29);
      break;
    case 'last_90':
      from = addDays(today, -89);
      break;
    default:
      break;
  }
  return { from, to, preset };
}

export function previousRange(from: string, to: string) {
  const days = diffDays(from, to) + 1;
  const prevTo = addDays(from, -1);
  const prevFrom = addDays(prevTo, -(days - 1));
  return { from: prevFrom, to: prevTo };
}

export function formatRangeLabel(from: string, to: string) {
  const f = (d: string) => {
    const [y, m, day] = d.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  };
  return from === to ? f(from) : `${f(from)} – ${f(to)}`;
}

export function isoWeekKey(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1, d));
  const dayNr = (target.getUTCDay() + 6) % 7;
  target.setUTCDate(target.getUTCDate() - dayNr + 3);
  const firstThursday = new Date(Date.UTC(target.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((target.getTime() - firstThursday.getTime()) / 86400000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
  return `${target.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** Week ordered Monday first for business reporting. */
export const WEEKDAYS_MON = [1, 2, 3, 4, 5, 6, 0];

export function shortDate(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

export function monthLabel(key: string) {
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' });
}
