import { Suspense } from 'react';
import { Loading } from '@/components/ui';
import { DashboardView } from '@/components/reports/DashboardView';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export default async function ReportsPage() {
  const sb = createClient();
  const { data: { user } } = await sb.auth.getUser();
  let restaurantName = 'Your restaurant';
  if (user) {
    const { data: profile } = await sb.from('profiles').select('restaurant_id').eq('id', user.id).maybeSingle();
    if (profile?.restaurant_id) {
      const { data: r } = await sb.from('restaurants').select('name').eq('id', profile.restaurant_id).maybeSingle();
      if (r?.name) restaurantName = String(r.name);
    }
  }
  return (
    <Suspense fallback={<Loading variant="report" />}>
      <DashboardView restaurantName={restaurantName} />
    </Suspense>
  );
}
