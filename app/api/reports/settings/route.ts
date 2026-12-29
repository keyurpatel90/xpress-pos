import { NextResponse } from 'next/server';
import { z } from 'zod';
import { HttpError, fail, readJson, requireUser } from '@/lib/auth';
import type { Row } from '@/lib/types';
import { isMissingTableError } from '@/lib/reports/saved';
import { assertReportsEnabled } from '@/lib/reports/service';

export const dynamic = 'force-dynamic';

const PRESETS = ['today', 'yesterday', 'this_week', 'last_week', 'this_month', 'last_month', 'last_7', 'last_30', 'last_90'];
const NEEDS_SCRIPT = 'Reporting settings need the reporting migration. Run supabase/reporting.sql once in Supabase and reload.';

const PatchSchema = z.object({
  slaMinutes: z.number().int().min(1).max(240).optional(),
  alertSensitivity: z.enum(['low', 'medium', 'high']).optional(),
  businessDayCloseMinutes: z.number().int().min(0).max(720).optional(),
  defaultPreset: z.enum(PRESETS as [string, ...string[]]).optional(),
});

function shape(row: Row | null) {
  const s = (row ?? {}) as Row;
  return {
    persisted: !!row,
    slaMinutes: Number(s.sla_minutes) || 20,
    alertSensitivity: s.alert_sensitivity === 'low' || s.alert_sensitivity === 'high' ? s.alert_sensitivity : 'medium',
    businessDayCloseMinutes: Number(s.business_day_close_minutes) || 0,
    defaultPreset: String(s.default_preset || 'today'),
  };
}

export async function GET() {
  try {
    const { sb, profile } = await requireUser(['owner']);
    await assertReportsEnabled(sb);
    const { data, error } = await sb.from('report_settings')
      .select('sla_minutes, alert_sensitivity, business_day_close_minutes, default_preset')
      .eq('restaurant_id', String(profile.restaurant_id)).maybeSingle();
    if (error && isMissingTableError(error)) {
      return NextResponse.json({ ...shape(null), message: NEEDS_SCRIPT });
    }
    if (error) throw new HttpError(500, 'Unable to load reporting settings.');
    return NextResponse.json(shape((data ?? null) as Row | null));
  } catch (error) {
    return fail(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const { sb, profile } = await requireUser(['owner']);
    await assertReportsEnabled(sb);
    const body = await readJson(request, 4 * 1024);
    const parsed = PatchSchema.safeParse(body);
    if (!parsed.success) throw new HttpError(400, 'Enter valid settings (SLA 1–240 minutes, alert sensitivity low/medium/high, closing time 0–720 minutes).');
    const input = parsed.data;
    const rid = String(profile.restaurant_id);
    const { data: existing, error: readError } = await sb.from('report_settings')
      .select('sla_minutes, alert_sensitivity, business_day_close_minutes, default_preset').eq('restaurant_id', rid).maybeSingle();
    if (readError && isMissingTableError(readError)) return NextResponse.json({ message: NEEDS_SCRIPT, needsScript: true }, { status: 409 });
    if (readError) throw new HttpError(500, 'Unable to load reporting settings.');

    const current = shape((existing ?? null) as Row | null);
    const next = {
      restaurant_id: rid,
      sla_minutes: input.slaMinutes ?? current.slaMinutes,
      alert_sensitivity: input.alertSensitivity ?? current.alertSensitivity,
      business_day_close_minutes: input.businessDayCloseMinutes ?? current.businessDayCloseMinutes,
      default_preset: input.defaultPreset ?? current.defaultPreset,
    };
    const { data, error } = await sb.from('report_settings').upsert(next, { onConflict: 'restaurant_id' })
      .select('sla_minutes, alert_sensitivity, business_day_close_minutes, default_preset').single();
    if (error && isMissingTableError(error)) return NextResponse.json({ message: NEEDS_SCRIPT, needsScript: true }, { status: 409 });
    if (error || !data) throw new HttpError(500, 'Unable to save reporting settings.');
    return NextResponse.json(shape(data as Row));
  } catch (error) {
    return fail(error);
  }
}
