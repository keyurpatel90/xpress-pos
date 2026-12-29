import type { SupabaseClient } from '@supabase/supabase-js';
import type { Row } from '@/lib/types';
import { addDays, businessDate, localParts } from './dates';
import type { ReportCapabilities } from './types';

export type DsItem = {
  id: string;
  order_id: string;
  menu_item_id: string | null;
  name: string;
  unit_price: number;
  qty: number;
  tax_rate: number;
  modifier_total: number;
  modifiers: { name: string; price: number }[];
  station: string;
  status: string;
  kot_no: number;
  created_at: string;
  preparing_at: string | null;
  ready_at: string | null;
  served_at: string | null;
};

export type DsPayment = {
  id: string;
  method: string;
  amount: number;
  created_at: string;
};

export type DsOrder = {
  id: string;
  order_no: number;
  order_type: string;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  status: string;
  subtotal: number;
  discount_type: string;
  discount_value: number;
  discount_amount: number;
  loyalty_points_used: number;
  loyalty_discount: number;
  service_charge: number;
  tax_amount: number;
  round_off: number;
  total: number;
  invoice_no: string | null;
  paid_at: string | null;
  kot_count: number;
  created_by: string | null;
  created_at: string;
  items: DsItem[];
  payments: DsPayment[];
};

export type StaffInfo = { id: string; name: string; role: string };
export type MenuInfo = { id: string; name: string; category_id: string | null; category: string; price: number; station: string; tax_rate: number | null };
export type InvItem = { id: string; name: string; unit: string; quantity: number; reorder_level: number; cost_per_unit: number; supplier: string | null };
export type StockMove = { id: string; inventory_item_id: string; change: number; reason: string; created_at: string; note: string | null };
export type RecipeLine = { menu_item_id: string; inventory_item_id: string; quantity: number };
export type CustomerInfo = { id: string; name: string; phone: string | null; created_at: string; visits: number; total_spent: number };

export type ReportSettings = {
  slaMinutes: number;
  sensitivity: 'low' | 'medium' | 'high';
  businessDayCloseMinutes: number;
  defaultPreset: string;
  persisted: boolean;
};

export type Dataset = {
  restaurant: {
    id: string;
    name: string;
    timezone: string;
    currency: string;
    taxInclusive: boolean;
    serviceChargePct: number;
  };
  profile: { id: string; role: string; fullName: string };
  orders: DsOrder[];
  staff: Record<string, StaffInfo>;
  menu: MenuInfo[];
  categories: Record<string, string>;
  recipes: RecipeLine[];
  inventory: InvItem[];
  movements: StockMove[];
  customers: Record<string, CustomerInfo>;
  settings: ReportSettings;
  capabilities: ReportCapabilities & { customers: boolean };
  loadedAt: string;
  latestPaidAt: string | null;
};

export type LoadWindow = { from: string; to: string; previousFrom?: string };

const PAGE = 400;
const MAX_ORDERS = 24000;

const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v) || 0);

function normalizeItem(raw: Row): DsItem {
  const mods = Array.isArray(raw.modifiers) ? raw.modifiers : [];
  return {
    id: String(raw.id),
    order_id: String(raw.order_id),
    menu_item_id: raw.menu_item_id ? String(raw.menu_item_id) : null,
    name: String(raw.name ?? 'Item'),
    unit_price: num(raw.unit_price),
    qty: num(raw.qty),
    tax_rate: num(raw.tax_rate),
    modifier_total: num(raw.modifier_total),
    modifiers: mods.map((m: Row) => ({ name: String(m?.name ?? 'Option'), price: num(m?.price) })),
    station: String(raw.station ?? 'Kitchen'),
    status: String(raw.status ?? 'new'),
    kot_no: num(raw.kot_no) || 1,
    created_at: String(raw.created_at ?? ''),
    preparing_at: raw.preparing_at ? String(raw.preparing_at) : null,
    ready_at: raw.ready_at ? String(raw.ready_at) : null,
    served_at: raw.served_at ? String(raw.served_at) : null,
  };
}

function normalizeOrder(raw: Row): DsOrder {
  const items = Array.isArray(raw.order_items) ? raw.order_items.map(normalizeItem) : [];
  const payments = Array.isArray(raw.order_payments)
    ? raw.order_payments.map((p: Row) => ({ id: String(p.id), method: String(p.method ?? 'other'), amount: num(p.amount), created_at: String(p.created_at ?? '') }))
    : [];
  return {
    id: String(raw.id),
    order_no: num(raw.order_no),
    order_type: String(raw.order_type ?? 'dine_in'),
    customer_id: raw.customer_id ? String(raw.customer_id) : null,
    customer_name: raw.customer_name ? String(raw.customer_name) : null,
    customer_phone: raw.customer_phone ? String(raw.customer_phone) : null,
    status: String(raw.status ?? 'open'),
    subtotal: num(raw.subtotal),
    discount_type: String(raw.discount_type ?? 'none'),
    discount_value: num(raw.discount_value),
    discount_amount: num(raw.discount_amount),
    loyalty_points_used: num(raw.loyalty_points_used),
    loyalty_discount: num(raw.loyalty_discount),
    service_charge: num(raw.service_charge),
    tax_amount: num(raw.tax_amount),
    round_off: num(raw.round_off),
    total: num(raw.total),
    invoice_no: raw.invoice_no ? String(raw.invoice_no) : null,
    paid_at: raw.paid_at ? String(raw.paid_at) : null,
    kot_count: num(raw.kot_count) || 1,
    created_by: raw.created_by ? String(raw.created_by) : null,
    created_at: String(raw.created_at ?? ''),
    items,
    payments,
  };
}

const ORDER_FIELDS = `id, order_no, order_type, customer_id, customer_name, customer_phone, status, subtotal,
  discount_type, discount_value, discount_amount, loyalty_points_used, loyalty_discount, service_charge,
  tax_amount, round_off, total, invoice_no, paid_at, kot_count, created_by, created_at`;

const ITEM_FIELDS_BASE = `id, order_id, menu_item_id, name, unit_price, qty, tax_rate, modifiers, modifier_total, station, status, kot_no, created_at`;
const ITEM_FIELDS_KITCHEN = `${ITEM_FIELDS_BASE}, preparing_at, ready_at, served_at`;
const PAYMENT_FIELDS = 'id, method, amount, created_at';

async function paginate<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string; code?: string } | null }>,
  max = 20000,
): Promise<{ rows: T[]; error: string | null; truncated: boolean }> {
  const rows: T[] = [];
  let offset = 0;
  while (offset < max) {
    const { data, error } = await build(offset, offset + PAGE - 1);
    if (error) return { rows, error: error.message, truncated: false };
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < PAGE) return { rows, error: null, truncated: false };
    offset += PAGE;
  }
  return { rows, error: null, truncated: true };
}

async function fetchOrders(
  sb: SupabaseClient,
  restaurantId: string,
  opts: { status: 'paid' | 'other' | 'open'; startIso: string | null; endIso: string | null; kitchen: boolean },
): Promise<{ rows: DsOrder[]; error: string | null }> {
  const select = `${ORDER_FIELDS},
    order_items(${opts.kitchen ? ITEM_FIELDS_KITCHEN : ITEM_FIELDS_BASE}),
    order_payments(${PAYMENT_FIELDS})`;
  const pageSize = PAGE;
  const rows: DsOrder[] = [];
  let offset = 0;
  while (rows.length < MAX_ORDERS) {
    let q = sb.from('orders').select(select).eq('restaurant_id', restaurantId);
    if (opts.status === 'paid') {
      q = q.eq('status', 'paid').gte('paid_at', opts.startIso!).lt('paid_at', opts.endIso!).order('paid_at', { ascending: true }).order('id', { ascending: true });
    } else if (opts.status === 'other') {
      q = q.in('status', ['cancelled', 'open']).gte('created_at', opts.startIso!).lt('created_at', opts.endIso!).order('created_at', { ascending: true }).order('id', { ascending: true });
    } else {
      q = q.eq('status', 'open').order('created_at', { ascending: true }).order('id', { ascending: true });
    }
    const { data, error } = await q.range(offset, offset + pageSize - 1);
    if (error) return { rows: [], error: error.message };
    const batch = (data ?? []).map(normalizeOrder);
    rows.push(...batch);
    if (batch.length < pageSize) break;
    offset += pageSize;
  }
  return { rows, error: null };
}

/**
 * Loads every record the reports need for a date window, in the restaurant timezone.
 * The previous-period range is loaded together with the current one so comparisons use one pass.
 */
export async function loadDataset(
  sb: SupabaseClient,
  profile: Row,
  window: LoadWindow,
): Promise<{ dataset: Dataset; truncated: boolean }> {
  const restaurantId = String(profile.restaurant_id);

  const [restaurantRes, profilesRes, categoriesRes, menuRes, settingsRes, savedProbe, recipesRes, invRes, customersRes] = await Promise.all([
    sb.from('restaurants').select('id, name, timezone, currency_code, tax_inclusive, service_charge_pct').eq('id', restaurantId).maybeSingle(),
    sb.from('profiles').select('id, full_name, role').eq('restaurant_id', restaurantId),
    sb.from('categories').select('id, name').eq('restaurant_id', restaurantId),
    sb.from('menu_items').select('id, name, category_id, price, station, tax_rate').eq('restaurant_id', restaurantId),
    sb.from('report_settings').select('sla_minutes, alert_sensitivity, business_day_close_minutes, default_preset').eq('restaurant_id', restaurantId).maybeSingle(),
    sb.from('saved_reports').select('id').limit(1),
    sb.from('recipes').select('menu_item_id, inventory_item_id, quantity').eq('restaurant_id', restaurantId),
    sb.from('inventory_items').select('id, name, unit, quantity, reorder_level, cost_per_unit, supplier').eq('restaurant_id', restaurantId),
    paginate<Row>((a, b) => sb.from('customers').select('id, name, phone, created_at, visits, total_spent').eq('restaurant_id', restaurantId).order('id').range(a, b), 20000),
  ]);

  const restaurant = (restaurantRes.data ?? {}) as Row;
  const tz = String(restaurant.timezone || 'Asia/Kolkata');
  const currency = String(restaurant.currency_code || 'INR');

  const settingsRow = settingsRes.data as Row | null;
  const settings: ReportSettings = {
    slaMinutes: num(settingsRow?.sla_minutes) || 20,
    sensitivity: (settingsRow?.alert_sensitivity === 'low' || settingsRow?.alert_sensitivity === 'high') ? settingsRow.alert_sensitivity : 'medium',
    businessDayCloseMinutes: Math.min(720, Math.max(0, num(settingsRow?.business_day_close_minutes))),
    defaultPreset: String(settingsRow?.default_preset || 'today'),
    persisted: !!settingsRow,
  };
  const closeMinutes = settings.businessDayCloseMinutes;

  const staff: Record<string, StaffInfo> = {};
  for (const p of (profilesRes.data ?? []) as Row[]) {
    staff[String(p.id)] = { id: String(p.id), name: String(p.full_name || 'Staff'), role: String(p.role || 'staff') };
  }
  const categories: Record<string, string> = {};
  for (const c of (categoriesRes.data ?? []) as Row[]) categories[String(c.id)] = String(c.name || 'Uncategorised');
  const menu: MenuInfo[] = ((menuRes.data ?? []) as Row[]).map((m) => ({
    id: String(m.id),
    name: String(m.name || 'Item'),
    category_id: m.category_id ? String(m.category_id) : null,
    category: m.category_id ? categories[String(m.category_id)] ?? 'Uncategorised' : 'Uncategorised',
    price: num(m.price),
    station: String(m.station || 'Kitchen'),
    tax_rate: m.tax_rate === null || m.tax_rate === undefined ? null : num(m.tax_rate),
  }));

  const customers: Record<string, CustomerInfo> = {};
  for (const c of customersRes.rows) {
    customers[String(c.id)] = {
      id: String(c.id), name: String(c.name || 'Customer'), phone: c.phone ? String(c.phone) : null,
      created_at: String(c.created_at || ''), visits: num(c.visits), total_spent: num(c.total_spent),
    };
  }

  // Dates of the combined window, including the previous comparison period.
  const winFrom = window.previousFrom ?? window.from;
  const startDate = addDays(winFrom, -1);
  const endDate = addDays(window.to, 1);
  const startMs = new Date(`${startDate}T00:00:00.000Z`).getTime() - closeMinutes * 60000;
  const endMs = new Date(`${addDays(endDate, 1)}T00:00:00.000Z`).getTime() - closeMinutes * 60000;
  const startIso = new Date(startMs).toISOString();
  const endIso = new Date(endMs).toISOString();

  let kitchen = true;
  let paid = await fetchOrders(sb, restaurantId, { status: 'paid', startIso, endIso, kitchen });
  if (paid.error && /preparing_at|ready_at|served_at|column/i.test(paid.error)) {
    kitchen = false;
    paid = await fetchOrders(sb, restaurantId, { status: 'paid', startIso, endIso, kitchen });
  }
  const other = kitchen
    ? await fetchOrders(sb, restaurantId, { status: 'other', startIso, endIso, kitchen })
    : await fetchOrders(sb, restaurantId, { status: 'other', startIso, endIso, kitchen: false });
  const open = kitchen
    ? await fetchOrders(sb, restaurantId, { status: 'open', startIso, endIso, kitchen })
    : await fetchOrders(sb, restaurantId, { status: 'open', startIso, endIso, kitchen: false });

  const byId = new Map<string, DsOrder>();
  for (const o of [...paid.rows, ...other.rows, ...open.rows]) byId.set(o.id, o);
  const orders = [...byId.values()];

  const kitchenTimestamps = kitchen && orders.some((o) => o.items.some((i) => i.ready_at || i.preparing_at || i.served_at));

  let movements: StockMove[] = [];
  let invAvailable = false;
  if (!invRes.error && Array.isArray(invRes.data) && invRes.data.length > 0) {
    invAvailable = true;
    const moves = await paginate<Row>((a, b) => sb
      .from('stock_movements')
      .select('id, inventory_item_id, change, reason, created_at, note')
      .eq('restaurant_id', restaurantId)
      .gte('created_at', new Date(startMs).toISOString())
      .lt('created_at', new Date(endMs).toISOString())
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(a, b), 40000);
    movements = moves.rows.map((m) => ({
      id: String(m.id), inventory_item_id: String(m.inventory_item_id), change: num(m.change),
      reason: String(m.reason || 'correction'), created_at: String(m.created_at || ''), note: m.note ? String(m.note) : null,
    }));
  } else if (invRes.error && invRes.error.code !== '42P01' && !/does not exist|permission/i.test(invRes.error.message)) {
    invAvailable = false;
  }

  const inventory: InvItem[] = invAvailable
    ? ((invRes.data ?? []) as Row[]).map((i) => ({
        id: String(i.id), name: String(i.name || 'Item'), unit: String(i.unit || 'unit'),
        quantity: num(i.quantity), reorder_level: num(i.reorder_level), cost_per_unit: num(i.cost_per_unit),
        supplier: i.supplier ? String(i.supplier) : null,
      }))
    : [];

  const recipes: RecipeLine[] = (!recipesRes.error && Array.isArray(recipesRes.data))
    ? (recipesRes.data as Row[]).map((r) => ({ menu_item_id: String(r.menu_item_id), inventory_item_id: String(r.inventory_item_id), quantity: num(r.quantity) }))
    : [];

  const latestPaidAt = paid.rows.reduce<string | null>((latest, o) => {
    if (!o.paid_at) return latest;
    return !latest || o.paid_at > latest ? o.paid_at : latest;
  }, null);

  const savedReady = !savedProbe.error;

  const dataset: Dataset = {
    restaurant: {
      id: restaurantId,
      name: String(restaurant.name || 'Restaurant'),
      timezone: tz,
      currency,
      taxInclusive: !!restaurant.tax_inclusive,
      serviceChargePct: num(restaurant.service_charge_pct),
    },
    profile: { id: String(profile.id ?? ''), role: String(profile.role ?? 'owner'), fullName: String(profile.full_name ?? '') },
    orders,
    staff,
    menu,
    categories,
    recipes,
    inventory,
    movements,
    customers,
    settings,
    capabilities: {
      kitchenTimestamps,
      recipes: recipes.length > 0 && inventory.length > 0,
      inventory: inventory.length > 0,
      savedReports: savedReady,
      refunds: false,
      customers: Object.keys(customers).length > 0,
    },
    loadedAt: new Date().toISOString(),
    latestPaidAt,
  };

  return { dataset, truncated: paid.rows.length >= MAX_ORDERS };
}

export function businessDateOf(iso: string | null | undefined, dataset: Dataset) {
  return businessDate(iso, dataset.restaurant.timezone, dataset.settings.businessDayCloseMinutes);
}

export function localHourOf(iso: string | null | undefined, tz: string) {
  return localParts(iso, tz)?.hour ?? 0;
}
