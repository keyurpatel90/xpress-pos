import { NextResponse } from 'next/server';
import { fail, requireUser } from '@/lib/auth';
import { assertReportsEnabled, executeReport } from '@/lib/reports/service';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { sb, user, profile } = await requireUser(['owner']);
    await assertReportsEnabled(sb);
    const { searchParams } = new URL(request.url);
    const { result, dataset } = await executeReport(sb, profile, searchParams);

    // Remember the last view for "Recently opened" (best effort; needs supabase/reporting.sql).
    if (dataset.capabilities.savedReports) {
      const state = {
        filters: Object.fromEntries(result.filters.map((f) => [f.key, f.value])),
        preset: result.period.preset,
        from: result.period.from,
        to: result.period.to,
        compare: result.compare,
      };
      const { error } = await sb.from('recent_reports').upsert({
        user_id: user.id,
        restaurant_id: profile.restaurant_id,
        report_id: result.id,
        filters: state,
        viewed_at: new Date().toISOString(),
      }, { onConflict: 'user_id,report_id' });
      if (error) console.log('[v0] recent_reports upsert skipped:', error.message);
    }

    return NextResponse.json(result);
  } catch (error) {
    return fail(error);
  }
}
