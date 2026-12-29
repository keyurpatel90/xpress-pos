import { NextResponse } from 'next/server';
import { fail, requireUser } from '@/lib/auth';
import type { Row } from '@/lib/types';
import { assertReportsEnabled } from '@/lib/reports/service';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const { sb, profile } = await requireUser(['owner']);
    await assertReportsEnabled(sb);
    const rid = String(profile.restaurant_id);

    const [catsRes, itemsRes, staffRes, settingsRes, savedProbe] = await Promise.all([
      sb.from('categories').select('id, name').eq('restaurant_id', rid).order('name'),
      sb.from('menu_items').select('id, name, category_id, station').eq('restaurant_id', rid).order('name'),
      sb.from('profiles').select('id, full_name, role, status').eq('restaurant_id', rid).neq('status', 'disabled'),
      sb.from('report_settings').select('sla_minutes, alert_sensitivity, business_day_close_minutes, default_preset').eq('restaurant_id', rid).maybeSingle(),
      sb.from('saved_reports').select('id').limit(1),
    ]);

    const categories = ((catsRes.data ?? []) as Row[]).map((c) => ({ value: String(c.id), label: String(c.name ?? 'Category') }));
    const stations = new Set<string>();
    for (const it of (itemsRes.data ?? []) as Row[]) if (it.station) stations.add(String(it.station));
    const items = ((itemsRes.data ?? []) as Row[]).map((i) => ({ value: String(i.id), label: String(i.name ?? 'Item') }));
    const staff = ((staffRes.data ?? []) as Row[]).map((p) => ({ value: String(p.id), label: String(p.full_name || 'Staff') })).sort((a, b) => a.label.localeCompare(b.label));
    staff.push({ value: '__unknown__', label: 'Unknown / import' });

    const s = (settingsRes.data ?? {}) as Row;
    const persisted = !!settingsRes.data && !settingsRes.error;
    const savedReady = !savedProbe.error;

    return NextResponse.json({
      options: {
        orderType: [{ value: 'dine_in', label: 'Dine-in' }, { value: 'takeaway', label: 'Takeaway' }, { value: 'delivery', label: 'Delivery' }],
        payment: [{ value: 'cash', label: 'Cash' }, { value: 'upi', label: 'UPI' }, { value: 'card', label: 'Card' }, { value: 'other', label: 'Other' }],
        orderStatus: [{ value: 'paid', label: 'Paid' }, { value: 'open', label: 'Open' }, { value: 'cancelled', label: 'Cancelled' }],
        staff,
        station: [...stations].sort().map((v) => ({ value: v, label: v })),
        category: categories.sort((a, b) => a.label.localeCompare(b.label)),
        item: items.sort((a, b) => a.label.localeCompare(b.label)),
      },
      settings: {
        persisted,
        slaMinutes: Number(s.sla_minutes) || 20,
        alertSensitivity: s.alert_sensitivity === 'low' || s.alert_sensitivity === 'high' ? s.alert_sensitivity : 'medium',
        businessDayCloseMinutes: Number(s.business_day_close_minutes) || 0,
        defaultPreset: String(s.default_preset || 'today'),
      },
      capabilities: { savedReports: savedReady },
    });
  } catch (error) {
    return fail(error);
  }
}
