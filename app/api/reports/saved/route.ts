import { NextResponse } from 'next/server';
import { HttpError, fail, readJson, requireUser } from '@/lib/auth';
import type { Row } from '@/lib/types';
import { reportById } from '@/lib/reports/catalog';
import { cleanName, isMissingTableError, sanitizeState } from '@/lib/reports/saved';
import { assertReportsEnabled } from '@/lib/reports/service';
import type { RecentReportRow, ReportState, SavedReportRow } from '@/lib/reports/types';

export const dynamic = 'force-dynamic';

const NEEDS_SCRIPT = 'Saved Reports need the reporting migration. Run supabase/reporting.sql once in Supabase and reload.';

function isId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f-]{20,40}$/i.test(value);
}

export async function GET() {
  try {
    const { sb, user, profile } = await requireUser(['owner']);
    await assertReportsEnabled(sb);
    const rid = String(profile.restaurant_id);
    const [savedRes, recentRes] = await Promise.all([
      sb.from('saved_reports')
        .select('id, name, report_id, filters, columns, chart, is_favourite, created_at, updated_at')
        .eq('restaurant_id', rid).eq('user_id', user.id)
        .order('is_favourite', { ascending: false }).order('created_at', { ascending: false }).limit(100),
      sb.from('recent_reports')
        .select('report_id, filters, viewed_at')
        .eq('restaurant_id', rid).eq('user_id', user.id)
        .order('viewed_at', { ascending: false }).limit(10),
    ]);
    if (savedRes.error && isMissingTableError(savedRes.error)) {
      return NextResponse.json({ ready: false, saved: [], recent: [], message: NEEDS_SCRIPT });
    }
    if (savedRes.error || recentRes.error) {
      console.log('[v0] saved reports load failed:', savedRes.error?.message, recentRes.error?.message);
      throw new HttpError(500, 'Unable to load saved reports.');
    }
    const saved: SavedReportRow[] = ((savedRes.data ?? []) as Row[]).map((r) => ({
      id: String(r.id), name: String(r.name), report_id: String(r.report_id), filters: sanitizeState(r.filters),
      columns: Array.isArray(r.columns) ? (r.columns as string[]) : null, chart: r.chart ? String(r.chart) : null,
      is_favourite: !!r.is_favourite, created_at: String(r.created_at), updated_at: String(r.updated_at),
    }));
    const recent: RecentReportRow[] = ((recentRes.data ?? []) as Row[]).map((r) => ({
      report_id: String(r.report_id), filters: sanitizeState(r.filters), viewed_at: String(r.viewed_at),
    }));
    return NextResponse.json({ ready: true, saved, recent });
  } catch (error) {
    return fail(error);
  }
}

export async function POST(request: Request) {
  try {
    const { sb, user, profile } = await requireUser(['owner']);
    await assertReportsEnabled(sb);
    const rid = String(profile.restaurant_id);
    const body = await readJson(request, 16 * 1024);
    if (!body || typeof body !== 'object') throw new HttpError(400, 'Invalid request body');
    const input = body as Record<string, unknown>;
    const action = String(input.action ?? '');

    if (action === 'view') {
      const reportId = typeof input.reportId === 'string' ? input.reportId : '';
      if (!reportById(reportId)) throw new HttpError(400, 'Unknown report');
      const state = sanitizeState(input.state);
      const { error } = await sb.from('recent_reports').upsert({
        user_id: user.id, restaurant_id: rid, report_id: reportId, filters: state, viewed_at: new Date().toISOString(),
      }, { onConflict: 'user_id,report_id' });
      if (error && isMissingTableError(error)) return NextResponse.json({ ready: false, message: NEEDS_SCRIPT }, { status: 409 });
      if (error) throw new HttpError(500, 'Unable to record the recent view.');
      return NextResponse.json({ ok: true });
    }

    if (action === 'save') {
      const reportId = typeof input.reportId === 'string' ? input.reportId : '';
      const def = reportById(reportId);
      if (!def) throw new HttpError(400, 'Unknown report');
      const name = cleanName(input.name) ?? def.title.slice(0, 80);
      const state = sanitizeState(input.state);
      const { count, error: countError } = await sb.from('saved_reports').select('id', { count: 'exact', head: true }).eq('user_id', user.id).eq('restaurant_id', rid);
      if (countError && isMissingTableError(countError)) return NextResponse.json({ ready: false, message: NEEDS_SCRIPT }, { status: 409 });
      if ((count ?? 0) >= 60) throw new HttpError(400, 'You can keep up to 60 saved reports. Delete one you no longer need.');
      const { data, error } = await sb.from('saved_reports').insert({
        restaurant_id: rid, user_id: user.id, name, report_id: reportId, filters: state,
        columns: state.columns ?? null, chart: state.chart ?? null,
      }).select('id, name, report_id, filters, columns, chart, is_favourite, created_at, updated_at').single();
      if (error && isMissingTableError(error)) return NextResponse.json({ ready: false, message: NEEDS_SCRIPT }, { status: 409 });
      if (error || !data) throw new HttpError(500, 'Unable to save this report.');
      return NextResponse.json({ ok: true, saved: data });
    }

    if (action === 'update') {
      if (!isId(input.id)) throw new HttpError(400, 'Invalid saved report');
      const patch: Row = {};
      if (input.name !== undefined) {
        const name = cleanName(input.name);
        if (!name) throw new HttpError(400, 'Enter a name between 1 and 80 characters.');
        patch.name = name;
      }
      if (typeof input.isFavourite === 'boolean') patch.is_favourite = input.isFavourite;
      if (input.state !== undefined) {
        const state: ReportState = sanitizeState(input.state);
        patch.filters = state;
        patch.columns = state.columns ?? null;
        patch.chart = state.chart ?? null;
      }
      if (Object.keys(patch).length === 0) throw new HttpError(400, 'Nothing to update');
      const { data, error } = await sb.from('saved_reports').update(patch)
        .eq('id', input.id).eq('user_id', user.id).eq('restaurant_id', rid)
        .select('id, name, report_id, filters, columns, chart, is_favourite, created_at, updated_at').maybeSingle();
      if (error && isMissingTableError(error)) return NextResponse.json({ ready: false, message: NEEDS_SCRIPT }, { status: 409 });
      if (error) throw new HttpError(500, 'Unable to update this saved report.');
      if (!data) throw new HttpError(404, 'Saved report not found');
      return NextResponse.json({ ok: true, saved: data });
    }

    if (action === 'delete') {
      if (!isId(input.id)) throw new HttpError(400, 'Invalid saved report');
      const { error } = await sb.from('saved_reports').delete().eq('id', input.id).eq('user_id', user.id).eq('restaurant_id', rid);
      if (error && isMissingTableError(error)) return NextResponse.json({ ready: false, message: NEEDS_SCRIPT }, { status: 409 });
      if (error) throw new HttpError(500, 'Unable to delete this saved report.');
      return NextResponse.json({ ok: true });
    }

    throw new HttpError(400, 'Unsupported action');
  } catch (error) {
    return fail(error);
  }
}
