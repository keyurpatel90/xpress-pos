import Link from 'next/link';
import { redirect } from 'next/navigation';
import { PrintReport } from '@/components/reports/PrintReport';
import { assertReportsEnabled, executeReport } from '@/lib/reports/service';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export default async function ReportPrintPage({ params, searchParams }: { params: { id: string }; searchParams: Record<string, string | string[] | undefined> }) {
  const sb = createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/app/reports/print/${params.id}`)}`);

  const { data: profile } = await sb.from('profiles').select('*').eq('id', user.id).maybeSingle();
  if (!profile || profile.role !== 'owner' || !profile.restaurant_id || profile.status === 'disabled') redirect('/app');

  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    if (typeof value === 'string') sp.set(key, value);
  }
  sp.set('id', params.id);
  sp.set('all', '1');
  sp.delete('page');
  sp.delete('pageSize');

  try {
    await assertReportsEnabled(sb);
    const { result } = await executeReport(sb, profile, sp);
    return <PrintReport result={result} />;
  } catch (e) {
    const message = (e as Error).message || 'Unable to build this printable report.';
    return (
      <div className="card mx-auto max-w-lg p-6 text-center">
        <p className="font-display text-lg font-bold text-ink">This report could not be printed</p>
        <p className="mt-1 text-sm text-ink-mute">{message}</p>
        <Link href="/app/reports" className="btn btn-primary btn-sm mt-4">Back to Reporting Centre</Link>
      </div>
    );
  }
}
