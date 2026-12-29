export type Row = Record<string, unknown>;

export type SectionId =
  | 'dashboard' | 'sales' | 'orders' | 'menu' | 'kitchen' | 'payments' | 'staff'
  | 'discounts' | 'customers' | 'outlets' | 'tax' | 'inventory' | 'ai' | 'saved';

export type FilterKey = 'orderType' | 'station' | 'category' | 'item' | 'payment' | 'staff' | 'orderStatus';

export type Filters = Partial<Record<FilterKey, string>> & {
  /** Business date (YYYY-MM-DD) applied from a chart drill-down. */
  date?: string;
  /** Local hour of day (0–23) applied from a chart drill-down. */
  hour?: string;
};

export type AppliedFilterKey = FilterKey | 'date' | 'hour';

export type PeriodPreset =
  | 'today' | 'yesterday' | 'this_week' | 'last_week' | 'this_month' | 'last_month'
  | 'last_7' | 'last_30' | 'last_90' | 'custom';

export type ValueFormat = 'currency' | 'number' | 'decimal' | 'percent' | 'minutes' | 'duration' | 'text';

export type SeriesKey =
  | 'net' | 'gross' | 'discount' | 'tax' | 'service' | 'total' | 'orders' | 'collected'
  | 'cancellations' | 'aov' | 'items' | 'cancelledOrders';

export type KpiKey =
  | 'net' | 'gross' | 'orders' | 'allOrders' | 'aov' | 'discount' | 'discountRate' | 'tax' | 'service' | 'total'
  | 'collected' | 'itemsSold' | 'avgItems' | 'cancellationAmount' | 'cancellationRate' | 'cancelledOrders'
  | 'openOrders' | 'avgCycle' | 'avgPrep' | 'onTimeRate' | 'uncollected' | 'uniqueItems' | 'refunds';

export type BreakdownDim =
  | 'item' | 'category' | 'station' | 'order_type' | 'payment' | 'staff' | 'discount_type' | 'tax_rate'
  | 'modifier' | 'cancelled_item' | 'item_price' | 'item_pareto' | 'menu_mix' | 'order_status'
  | 'customer' | 'hour' | 'weekday' | 'item_discount_alloc';

export type OrderStatusFilter = 'paid' | 'open' | 'cancelled';

export type Kpi = {
  key: string;
  label: string;
  help: string;
  format: ValueFormat;
  value: number | null;
  previous?: number | null;
  delta?: number | null;
  deltaUnit?: 'pp' | 'percent';
  higherIsBetter?: boolean;
  unavailable?: string;
  href?: string;
  spark?: number[];
  compareLabel?: string;
};

export type ColorKey = 'violet' | 'slate' | 'amber' | 'emerald' | 'rose' | 'sky';

export type ChartSeries = { name: string; values: number[]; color?: ColorKey };

export type ChartSpec = {
  key: string;
  type: 'line' | 'bar' | 'hbar' | 'donut' | 'stacked' | 'heatmap';
  title: string;
  subtitle?: string;
  format: ValueFormat;
  categories: string[];
  series: ChartSeries[];
  heat?: { rows: string[]; cols: string[]; values: number[][]; rowLabels?: string[]; rowValues?: string[]; colValues?: string[] };
  /** Raw values aligned with `categories` (defaults to the labels when omitted). */
  categoryValues?: string[];
  drill?: { reportId: string; param?: DrillParam; second?: DrillParam };
  empty?: string;
  link?: { href: string; label: string };
};

export type DrillParam = 'date' | 'hour' | 'orderType' | 'payment' | 'staff' | 'station' | 'category' | 'item' | 'orderStatus';

export type ColumnSpec = {
  key: string;
  label: string;
  format?: ValueFormat;
  align?: 'left' | 'right' | 'center';
  strong?: boolean;
  optional?: boolean;
  hideOnMobile?: boolean;
};

export type TableSpec = {
  key: string;
  title?: string;
  description?: string;
  columns: ColumnSpec[];
  rows: Row[];
  totals?: Row | null;
  total: number;
  page: number;
  pageSize: number;
  defaultSort?: { key: string; dir: 'asc' | 'desc' };
  searchPlaceholder?: string;
  note?: string;
  rowLink?: { key: string; base: string };
};

export type InsightSeverity = 'high' | 'medium' | 'low' | 'info';

export type Insight = {
  id: string;
  kind: string;
  severity: InsightSeverity;
  title: string;
  evidence: string;
  period: string;
  why: string;
  action: string;
  reportId?: string;
  reportHref?: string;
};

export type ReportUnavailable = { dependency: string; message: string; needsScript?: boolean };

export type ReportResult = {
  id: string;
  title: string;
  description: string;
  section: SectionId;
  generatedAt: string;
  period: { from: string; to: string; label: string; preset: string; tz: string };
  previous: { from: string; to: string; label: string } | null;
  compare: boolean;
  filters: { key: AppliedFilterKey; value: string; label: string }[];
  kpis: Kpi[];
  charts: ChartSpec[];
  tables: TableSpec[];
  insights?: Insight[];
  unavailable?: ReportUnavailable;
  notes: string[];
  freshness: { latestPaidAt: string | null; note: string };
  capabilities: ReportCapabilities;
  currency: string;
  meta?: { summaryFacts?: Record<string, string | number | null> };
};

export type ReportCapabilities = {
  kitchenTimestamps: boolean;
  recipes: boolean;
  inventory: boolean;
  savedReports: boolean;
  refunds: boolean;
};

export type ReportQuery = {
  sort?: string;
  dir?: 'asc' | 'desc';
  q?: string;
  page?: number;
  pageSize?: number;
};

/** Shareable state of a report view: saved with a report, stored in recent views, and encoded in URLs. */
export type ReportState = {
  filters: Filters;
  preset?: string;
  from?: string;
  to?: string;
  compare?: boolean;
  columns?: string[];
  chart?: string;
};

export type SavedReportRow = {
  id: string;
  name: string;
  report_id: string;
  filters: ReportState;
  columns: string[] | null;
  chart: string | null;
  is_favourite: boolean;
  created_at: string;
  updated_at: string;
};

export type RecentReportRow = {
  report_id: string;
  filters: ReportState;
  viewed_at: string;
};

export type ReportRequestParams = {
  id: string;
  preset: PeriodPreset;
  from: string;
  to: string;
  compare: boolean;
  filters: Filters;
  query: ReportQuery;
};

export type ReportMeta = {
  id: string;
  no?: number;
  title: string;
  section: SectionId;
  description: string;
  filters: FilterKey[];
  kpis?: KpiKey[];
  builder: Builder;
  notes?: string[];
  keywords?: string;
};

export type Builder =
  | { kind: 'dashboard' }
  | { kind: 'unavailable'; dependency: string; needsScript?: boolean }
  | { kind: 'timeseries'; groupBy: 'day' | 'week' | 'month' | 'year' | 'hour' | 'weekday'; series: SeriesKey[]; chart: 'line' | 'bar' | 'stacked'; title?: string }
  | { kind: 'breakdown'; dim: BreakdownDim; chart: 'hbar' | 'donut' | 'bar'; top?: number; metric?: 'net' | 'qty' | 'orders' | 'cancellations' | 'allOrders' | 'aov' | 'discount' | 'voids'; sort?: 'asc' | 'desc' }
  | { kind: 'compare'; metric: SeriesKey }
  | { kind: 'matrix'; dim: 'hour' | 'day'; top?: number }
  | { kind: 'orders'; mode: 'volume_trend' | 'status_summary' | 'completion_time' | 'delayed' | 'type_performance' | 'avg_items' | 'repeat' | 'register' | 'cancelled' | 'open' }
  | { kind: 'kitchenTime'; mode: 'summary' | 'item' | 'station' | 'hour' | 'sla' | 'delayed' }
  | { kind: 'kitchenOps'; mode: 'kot_summary' | 'kot_station' | 'station_workload' | 'pending_ageing' | 'kot_status' | 'throughput' | 'orders_per_hour' }
  | { kind: 'payments'; mode: 'method' | 'register' | 'split' | 'settled_vs_open' | 'reconcile' | 'sales_vs_collected' }
  | { kind: 'discounts'; mode: 'summary' | 'type' | 'item_alloc' | 'order_type' | 'staff' | 'trend' }
  | { kind: 'customers'; mode: 'new_vs_repeat' | 'top' | 'spending' | 'frequency' | 'retention' | 'gap' | 'preferences' }
  | { kind: 'tax'; mode: 'summary' | 'slab' | 'invoice' | 'day_end' | 'reconcile' | 'zero_rated' }
  | { kind: 'inventory'; mode: 'consumption' | 'theoretical' | 'variance' | 'food_cost' | 'recipe_margin' | 'current' | 'low' | 'purchases' | 'vendor' | 'wastage'; top?: number }
  | { kind: 'aov' }
  | { kind: 'grossVsNet' };

export type SectionMeta = {
  id: SectionId;
  label: string;
  short: string;
  icon: string;
  href: string;
  blurb: string;
};

export const SECTION_LIST: SectionMeta[] = [
  { id: 'dashboard', label: 'Owner Dashboard', short: 'Dashboard', icon: 'home', href: '/app/reports', blurb: 'Today at a glance, trends and alerts.' },
  { id: 'sales', label: 'Sales & Revenue', short: 'Sales', icon: 'chart', href: '/app/reports/s/sales', blurb: 'Revenue by day, hour, order type and station.' },
  { id: 'orders', label: 'Orders', short: 'Orders', icon: 'receipt', href: '/app/reports/s/orders', blurb: 'Order volume, status, speed and cancellations.' },
  { id: 'menu', label: 'Menu & Item Performance', short: 'Menu', icon: 'menu', href: '/app/reports/s/menu', blurb: 'What sells, what drags and where revenue comes from.' },
  { id: 'kitchen', label: 'Kitchen Performance', short: 'Kitchen', icon: 'flame', href: '/app/reports/s/kitchen', blurb: 'KOTs, station load, ageing and preparation time.' },
  { id: 'payments', label: 'Payments & Cash Management', short: 'Payments', icon: 'card', href: '/app/reports/s/payments', blurb: 'How customers pay and what is still uncollected.' },
  { id: 'staff', label: 'Staff Performance', short: 'Staff', icon: 'badge', href: '/app/reports/s/staff', blurb: 'Bills, discounts and voids by cashier.' },
  { id: 'discounts', label: 'Discounts & Cancellations', short: 'Discounts', icon: 'minus', href: '/app/reports/s/discounts', blurb: 'Margin given away through discounts and voids.' },
  { id: 'customers', label: 'Customer Analytics', short: 'Customers', icon: 'users', href: '/app/reports/s/customers', blurb: 'New vs repeat guests, spending and loyalty.' },
  { id: 'outlets', label: 'Outlet & Station Analytics', short: 'Outlets', icon: 'layers', href: '/app/reports/s/outlets', blurb: 'Station-level performance for this outlet.' },
  { id: 'tax', label: 'Tax & Accounting', short: 'Tax', icon: 'book', href: '/app/reports/s/tax', blurb: 'GST, invoices and day-end closing.' },
  { id: 'inventory', label: 'Inventory & Food Cost', short: 'Inventory', icon: 'box', href: '/app/reports/s/inventory', blurb: 'Stock, consumption, wastage and recipes.' },
  { id: 'ai', label: 'AI Insights', short: 'Ask Xpress', icon: 'sparkle', href: '/app/reports/s/ai', blurb: 'Ask questions in plain language and read alerts.' },
  { id: 'saved', label: 'Saved Reports', short: 'Saved', icon: 'book', href: '/app/reports/s/saved', blurb: 'Your saved views, favourites and preferences.' },
];

export const sectionBySlug = (slug: string) => SECTION_LIST.find((s) => s.id === slug) ?? null;

export const FILTER_LABELS: Record<AppliedFilterKey, string> = {
  date: 'Business date',
  hour: 'Hour',
  orderType: 'Order type',
  station: 'Kitchen station',
  category: 'Menu category',
  item: 'Menu item',
  payment: 'Payment method',
  staff: 'Cashier',
  orderStatus: 'Order status',
};

export const ORDER_TYPE_LABEL: Record<string, string> = { dine_in: 'Dine-in', takeaway: 'Takeaway', delivery: 'Delivery' };
export const PAYMENT_LABEL: Record<string, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', other: 'Other' };
export const ORDER_STATUS_LABEL: Record<string, string> = { paid: 'Paid', open: 'Open', cancelled: 'Cancelled' };
