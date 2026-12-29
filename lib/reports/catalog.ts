import type { FilterKey, KpiKey, ReportMeta } from './types';

const ORD: FilterKey[] = ['orderType', 'payment', 'staff'];
const ORDER_REG: FilterKey[] = ['orderType', 'payment', 'staff', 'orderStatus'];
const ITEM: FilterKey[] = ['station', 'category', 'item'];
const SALES_ALL: FilterKey[] = ['orderType', 'payment', 'staff', 'station', 'category', 'item'];
const ITEM_ORD: FilterKey[] = ['orderType', 'payment', 'staff', 'station', 'category', 'item'];
const KITCHEN: FilterKey[] = ['orderType', 'station', 'category', 'item'];
const NONE: FilterKey[] = [];

const K_SALES: KpiKey[] = ['net', 'orders', 'aov', 'gross', 'discount', 'tax'];
const K_ORDERS: KpiKey[] = ['allOrders', 'orders', 'cancelledOrders', 'cancellationAmount', 'aov', 'net'];
const K_ITEMS: KpiKey[] = ['itemsSold', 'uniqueItems', 'net', 'gross', 'aov'];
const K_KITCHEN: KpiKey[] = ['orders', 'itemsSold', 'avgPrep', 'onTimeRate', 'avgCycle'];
const K_OPS: KpiKey[] = ['orders', 'itemsSold', 'avgCycle', 'cancellationAmount', 'net'];
const K_PAY: KpiKey[] = ['collected', 'net', 'uncollected', 'orders', 'aov'];
const K_STAFF: KpiKey[] = ['net', 'orders', 'aov', 'discount', 'cancelledOrders'];
const K_DISC: KpiKey[] = ['discount', 'discountRate', 'net', 'orders', 'cancellationAmount', 'gross'];
const K_CUST: KpiKey[] = ['orders', 'net', 'aov', 'uniqueItems'];
const K_TAX: KpiKey[] = ['gross', 'discount', 'net', 'tax', 'total', 'orders'];
const K_INV: KpiKey[] = ['net', 'itemsSold', 'gross', 'orders'];

const unavailable = (dependency: string, needsScript = false) => ({ kind: 'unavailable' as const, dependency, needsScript });

const REPORTS: ReportMeta[] = [
  // ---------------------------------------------------------------- Dashboard
  {
    id: 'owner-dashboard', section: 'dashboard', title: 'Owner Dashboard',
    description: 'Revenue, orders, kitchen speed and collections for the selected period, compared with the period before it.',
    filters: ['orderType', 'payment', 'staff'], builder: { kind: 'dashboard' },
  },

  // ---------------------------------------------------------------- A. Sales & Revenue
  {
    id: 'daily-sales-summary', no: 1, section: 'sales', title: 'Daily Sales Summary',
    description: 'Net sales, bills, discounts and tax for every business day in the selected range.',
    filters: ORD, kpis: K_SALES, builder: { kind: 'timeseries', groupBy: 'day', series: ['net', 'gross', 'discount', 'tax'], chart: 'bar' },
  },
  {
    id: 'hourly-sales-report', no: 2, section: 'sales', title: 'Hourly Sales Report',
    description: 'How sales and bills are spread across the hours of the day — useful for staffing and prep planning.',
    filters: ORD, kpis: K_SALES, builder: { kind: 'timeseries', groupBy: 'hour', series: ['net', 'orders'], chart: 'bar' },
  },
  {
    id: 'daily-sales-trend', no: 3, section: 'sales', title: 'Daily Sales Trend',
    description: 'Net sales trend by day to see momentum, dips and the effect of offers or weekends.',
    filters: ORD, kpis: K_SALES, builder: { kind: 'timeseries', groupBy: 'day', series: ['net'], chart: 'line' },
  },
  {
    id: 'weekly-sales-report', no: 4, section: 'sales', title: 'Weekly Sales Report',
    description: 'Net sales and bills week by week (Monday to Sunday).',
    filters: ORD, kpis: K_SALES, builder: { kind: 'timeseries', groupBy: 'week', series: ['net', 'orders'], chart: 'bar' },
  },
  {
    id: 'monthly-sales-report', no: 5, section: 'sales', title: 'Monthly Sales Report',
    description: 'Monthly revenue, bills and average bill value across the selected range.',
    filters: ORD, kpis: K_SALES, builder: { kind: 'timeseries', groupBy: 'month', series: ['net', 'orders'], chart: 'bar' },
  },
  {
    id: 'yearly-sales-report', no: 6, section: 'sales', title: 'Yearly Sales Report',
    description: 'Year-on-year sales totals for long-range planning.',
    filters: ORD, kpis: K_SALES, builder: { kind: 'timeseries', groupBy: 'year', series: ['net', 'orders'], chart: 'bar' },
  },
  {
    id: 'sales-period-comparison', no: 7, section: 'sales', title: 'Sales Period Comparison',
    description: 'Compares net sales day by day for the selected period against the period immediately before it.',
    filters: ORD, kpis: K_SALES, builder: { kind: 'compare', metric: 'net' },
  },
  {
    id: 'day-of-week-sales', no: 8, section: 'sales', title: 'Day-of-Week Sales Analysis',
    description: 'Which weekdays bring the most revenue and bills, averaged per business day.',
    filters: ORD, kpis: K_SALES, builder: { kind: 'timeseries', groupBy: 'weekday', series: ['net', 'orders'], chart: 'bar' },
  },
  {
    id: 'outlet-wise-sales', no: 9, section: 'sales', title: 'Outlet-Wise Sales Report',
    description: 'Compares sales across outlets.',
    filters: NONE, builder: unavailable('Multi-outlet data: each Xpress POS restaurant account is a single outlet, and there is no outlets table.'),
  },
  {
    id: 'station-wise-sales', no: 10, section: 'sales', title: 'Station-Wise Sales Report',
    description: 'Revenue and quantity produced by each kitchen station based on the items billed.',
    filters: ITEM, kpis: K_ITEMS, builder: { kind: 'breakdown', dim: 'station', chart: 'hbar', metric: 'net', top: 15 },
  },
  {
    id: 'counter-wise-sales', no: 11, section: 'sales', title: 'Counter-Wise Sales Report',
    description: 'Sales by billing counter.',
    filters: NONE, builder: unavailable('Counters are not modelled: orders and staff logins do not carry a counter or terminal identifier.'),
  },
  {
    id: 'order-type-wise-sales', no: 12, section: 'sales', title: 'Order-Type-Wise Sales',
    description: 'How much revenue and how many bills come from dine-in, takeaway and delivery.',
    filters: ORD, kpis: K_SALES, builder: { kind: 'breakdown', dim: 'order_type', chart: 'donut', metric: 'net' },
  },
  {
    id: 'channel-wise-sales', no: 13, section: 'sales', title: 'Channel-Wise Sales Report',
    description: 'Sales grouped by ordering channel (walk-in, phone, aggregators).',
    filters: NONE, builder: unavailable('Order source/channel is not captured on orders. Order type (dine-in, takeaway, delivery) is available as a proxy — see Order-Type-Wise Sales.'),
  },
  {
    id: 'peak-business-hours', no: 14, section: 'sales', title: 'Peak Business Hours Report',
    description: 'Busiest hours by bills and net sales, with the share of daily revenue each hour carries.',
    filters: ORD, kpis: K_SALES, builder: { kind: 'timeseries', groupBy: 'hour', series: ['net', 'orders'], chart: 'bar', title: 'Sales by peak hour' },
    notes: ['Hours use the restaurant timezone. Business dates use the configured day-closing time.'],
  },
  {
    id: 'average-order-value', no: 15, section: 'sales', title: 'Average Order Value Report',
    description: 'Average Order Value (net sales ÷ completed bills) over time and per order type.',
    filters: ORD, kpis: K_SALES, builder: { kind: 'aov' },
  },
  {
    id: 'gross-vs-net-sales', no: 16, section: 'sales', title: 'Gross Sales vs Net Sales',
    description: 'Item sales before discounts, the deductions that reduce them and the resulting net sales.',
    filters: ORD, kpis: K_SALES, builder: { kind: 'grossVsNet' },
  },
  {
    id: 'sales-target-vs-actual', no: 17, section: 'sales', title: 'Sales Target vs Actual Report',
    description: 'Actual sales against sales targets.',
    filters: NONE, builder: unavailable('Sales targets are not stored. Add a target per outlet and period to unlock this report.'),
  },

  // ---------------------------------------------------------------- B. Orders
  {
    id: 'complete-order-register', no: 18, section: 'orders', title: 'Complete Order Register',
    description: 'Every order placed in the period with status, bill value, payments and the cashier who took it.',
    filters: ORDER_REG, kpis: K_ORDERS, builder: { kind: 'orders', mode: 'register' },
  },
  {
    id: 'order-volume-trend', no: 19, section: 'orders', title: 'Order Volume Trend',
    description: 'Orders and bills per day so you can separate traffic changes from average bill changes.',
    filters: ORD, kpis: K_ORDERS, builder: { kind: 'orders', mode: 'volume_trend' },
  },
  {
    id: 'order-status-summary', no: 20, section: 'orders', title: 'Order Status Summary',
    description: 'Paid, open and cancelled orders with their bill values for the selected period.',
    filters: ORD, kpis: K_ORDERS, builder: { kind: 'orders', mode: 'status_summary' },
  },
  {
    id: 'open-and-pending-orders', no: 21, section: 'orders', title: 'Open and Pending Orders',
    description: 'Orders that are still open right now and have not been settled yet.',
    filters: ['orderType', 'staff'], kpis: ['openOrders', 'uncollected', 'net'], builder: { kind: 'orders', mode: 'open' },
  },
  {
    id: 'order-completion-time', no: 22, section: 'orders', title: 'Order Completion Time Report',
    description: 'Time from opening an order to collecting payment (bill settlement), as an average, median and slowest bucket.',
    filters: ORD, kpis: ['avgCycle', 'orders', 'net'], builder: { kind: 'orders', mode: 'completion_time' },
  },
  {
    id: 'delayed-orders', no: 23, section: 'orders', title: 'Delayed Orders Report',
    description: 'Bills that took longer than the typical service window to settle, with the cashier and order type.',
    filters: ORD, kpis: ['orders', 'avgCycle', 'net'], builder: { kind: 'orders', mode: 'delayed' },
  },
  {
    id: 'cancelled-orders', no: 24, section: 'orders', title: 'Cancelled Orders Report',
    description: 'Orders cancelled before settlement, the value of items voided and who was logged in.',
    filters: ['orderType', 'staff'], kpis: ['cancelledOrders', 'cancellationAmount', 'allOrders'], builder: { kind: 'orders', mode: 'cancelled' },
  },
  {
    id: 'rejected-orders', no: 25, section: 'orders', title: 'Rejected Orders Report',
    description: 'Orders rejected by the kitchen or counter.',
    filters: NONE, builder: unavailable('Rejections are not recorded separately. The order engine only stores open, paid and cancelled — cancelled orders are covered by the Cancelled Orders Report.'),
  },
  {
    id: 'order-type-performance', no: 26, section: 'orders', title: 'Order-Type Performance',
    description: 'Bills, net sales, average bill and item count for dine-in, takeaway and delivery.',
    filters: ORD, kpis: K_ORDERS, builder: { kind: 'orders', mode: 'type_performance' },
  },
  {
    id: 'order-channel-performance', no: 27, section: 'orders', title: 'Order-Channel Performance',
    description: 'Order volume and value by ordering channel.',
    filters: NONE, builder: unavailable('Order source/channel is not captured on orders. Use Order-Type Performance for dine-in, takeaway and delivery.'),
  },
  {
    id: 'average-items-per-order', no: 28, section: 'orders', title: 'Average Items per Order',
    description: 'Average quantity of items per bill, overall and by order type.',
    filters: ORD, kpis: ['avgItems', 'itemsSold', 'orders', 'net'], builder: { kind: 'orders', mode: 'avg_items' },
  },
  {
    id: 'repeat-order-frequency', no: 29, section: 'orders', title: 'Repeat Order Frequency',
    description: 'How often identified customers return within the period, using the customer attached to each bill.',
    filters: ORD, kpis: ['orders', 'net', 'aov'], builder: { kind: 'orders', mode: 'repeat' },
  },

  // ---------------------------------------------------------------- C. Menu & Item Performance
  {
    id: 'item-wise-sales', no: 30, section: 'menu', title: 'Item-Wise Sales Report',
    description: 'Quantity sold, item revenue, share of sales and tax for every menu item.',
    filters: ITEM_ORD, kpis: K_ITEMS, builder: { kind: 'breakdown', dim: 'item', chart: 'hbar', metric: 'net', top: 40 },
  },
  {
    id: 'category-wise-sales', no: 31, section: 'menu', title: 'Category-Wise Sales Report',
    description: 'Revenue and quantity by menu category so you can see which sections of the menu carry the business.',
    filters: ['orderType', 'payment', 'staff', 'category', 'item'], kpis: K_ITEMS, builder: { kind: 'breakdown', dim: 'category', chart: 'donut', metric: 'net' },
  },
  {
    id: 'best-selling-items', no: 32, section: 'menu', title: 'Best-Selling Items',
    description: 'Your top items ranked by quantity sold, with revenue earned.',
    filters: ITEM_ORD, kpis: K_ITEMS, builder: { kind: 'breakdown', dim: 'item', chart: 'hbar', metric: 'qty', top: 15 },
  },
  {
    id: 'slow-moving-items', no: 33, section: 'menu', title: 'Slow-Moving Items',
    description: 'Menu items with the lowest quantity sold in the period — candidates to rework, reprice or remove.',
    filters: ITEM, kpis: K_ITEMS, builder: { kind: 'breakdown', dim: 'item', chart: 'hbar', metric: 'qty', top: 25, sort: 'asc' },
    notes: ['Only items that were sold at least once in the period are listed. Menu items with zero sales are visible on the Menu page.'],
  },
  {
    id: 'menu-mix-analysis', no: 34, section: 'menu', title: 'Menu Mix Analysis',
    description: 'Menu engineering view: quantity share, revenue share and popularity × revenue class for each item.',
    filters: ITEM_ORD, kpis: K_ITEMS, builder: { kind: 'breakdown', dim: 'menu_mix', chart: 'hbar', metric: 'qty', top: 20 },
  },
  {
    id: 'item-wise-hourly-sales', no: 35, section: 'menu', title: 'Item-Wise Hourly Sales',
    description: 'Heatmap of top items by hour of day to see what sells when.',
    filters: ITEM_ORD, kpis: K_ITEMS, builder: { kind: 'matrix', dim: 'hour', top: 10 },
  },
  {
    id: 'item-wise-daily-sales', no: 36, section: 'menu', title: 'Item-Wise Daily Sales',
    description: 'Heatmap of top items across business days in the period.',
    filters: ITEM_ORD, kpis: K_ITEMS, builder: { kind: 'matrix', dim: 'day', top: 10 },
  },
  {
    id: 'modifier-addon-performance', no: 37, section: 'menu', title: 'Modifier and Add-On Performance',
    description: 'How often each modifier or add-on was chosen and the extra revenue it brought in.',
    filters: ['orderType', 'payment', 'staff', 'station', 'category', 'item'], kpis: ['itemsSold', 'net', 'orders', 'aov'], builder: { kind: 'breakdown', dim: 'modifier', chart: 'hbar', metric: 'qty', top: 20 },
    notes: ['Modifiers are stored on each order item when the item is added to an order.'],
  },
  {
    id: 'combo-performance', no: 38, section: 'menu', title: 'Combo Performance Report',
    description: 'Performance of combo offers.',
    filters: NONE, builder: unavailable('Combo selections are not stored on order items, so billed combos cannot be identified reliably.'),
  },
  {
    id: 'item-cancellation', no: 39, section: 'menu', title: 'Item Cancellation Report',
    description: 'Items voided or cancelled before billing, with the value lost and the orders affected.',
    filters: ['orderType', 'staff', 'station', 'category', 'item'], kpis: ['cancellationAmount', 'itemsSold', 'orders', 'net'], builder: { kind: 'breakdown', dim: 'cancelled_item', chart: 'hbar', metric: 'cancellations', top: 25 },
  },
  {
    id: 'item-price-performance', no: 40, section: 'menu', title: 'Item Price Performance',
    description: 'Average price actually billed per item against the current menu price.',
    filters: ITEM, kpis: K_ITEMS, builder: { kind: 'breakdown', dim: 'item_price', chart: 'bar', metric: 'qty', top: 30 },
    notes: ['Billed price includes modifier charges. A difference from the current menu price usually means the item was repriced after these bills.'],
  },
  {
    id: 'item-revenue-contribution', no: 41, section: 'menu', title: 'Item Revenue Contribution',
    description: 'Pareto view: items ranked by revenue with cumulative contribution to total sales.',
    filters: ITEM_ORD, kpis: K_ITEMS, builder: { kind: 'breakdown', dim: 'item_pareto', chart: 'hbar', metric: 'net', top: 25 },
  },
  {
    id: 'item-profitability', no: 42, section: 'menu', title: 'Item-Wise Profitability',
    description: 'Food cost from recipes against item revenue to show gross margin per item, where recipe costing is set up.',
    filters: ITEM_ORD, kpis: K_ITEMS, builder: { kind: 'inventory', mode: 'recipe_margin', top: 40 },
  },

  // ---------------------------------------------------------------- D. Kitchen Performance
  {
    id: 'kot-summary', no: 43, section: 'kitchen', title: 'KOT Summary Report',
    description: 'Every kitchen order ticket in the period with its station, items, current status and age.',
    filters: KITCHEN, kpis: K_OPS, builder: { kind: 'kitchenOps', mode: 'kot_summary' },
  },
  {
    id: 'kot-station-wise', no: 44, section: 'kitchen', title: 'KOT Station-Wise Report',
    description: 'Tickets, items and quantity sent to each kitchen station.',
    filters: KITCHEN, kpis: K_OPS, builder: { kind: 'kitchenOps', mode: 'kot_station' },
  },
  {
    id: 'average-food-preparation-time', no: 45, section: 'kitchen', title: 'Average Food Preparation Time',
    description: 'Average time from the kitchen starting an item to marking it ready, with the slowest station.',
    filters: KITCHEN, kpis: K_KITCHEN, builder: { kind: 'kitchenTime', mode: 'summary' },
  },
  {
    id: 'item-wise-preparation-time', no: 46, section: 'kitchen', title: 'Item-Wise Preparation Time',
    description: 'Average and slowest preparation time for each menu item.',
    filters: KITCHEN, kpis: K_KITCHEN, builder: { kind: 'kitchenTime', mode: 'item' },
  },
  {
    id: 'hourly-kitchen-preparation-time', no: 47, section: 'kitchen', title: 'Hourly Kitchen Preparation Time',
    description: 'Preparation time by hour of day to see when the kitchen slows down.',
    filters: KITCHEN, kpis: K_KITCHEN, builder: { kind: 'kitchenTime', mode: 'hour' },
  },
  {
    id: 'kitchen-station-workload', no: 48, section: 'kitchen', title: 'Kitchen Station Workload',
    description: 'Live load on each station: items waiting, items being prepared, items ready and the oldest ticket.',
    filters: KITCHEN, kpis: K_OPS, builder: { kind: 'kitchenOps', mode: 'station_workload' },
  },
  {
    id: 'pending-kot-ageing', no: 49, section: 'kitchen', title: 'Pending KOT Ageing Report',
    description: 'Open kitchen items bucketed by how long they have been waiting — the fastest way to spot a stuck ticket.',
    filters: KITCHEN, kpis: K_OPS, builder: { kind: 'kitchenOps', mode: 'pending_ageing' },
  },
  {
    id: 'kitchen-sla-compliance', no: 50, section: 'kitchen', title: 'Kitchen SLA Compliance',
    description: 'Share of items prepared within the target time configured for this restaurant.',
    filters: KITCHEN, kpis: K_KITCHEN, builder: { kind: 'kitchenTime', mode: 'sla' },
  },
  {
    id: 'delayed-kot', no: 51, section: 'kitchen', title: 'Delayed KOT Report',
    description: 'Tickets that took longer than the target to be prepared and marked ready.',
    filters: KITCHEN, kpis: K_KITCHEN, builder: { kind: 'kitchenTime', mode: 'delayed' },
  },
  {
    id: 'orders-completed-per-hour', no: 52, section: 'kitchen', title: 'Orders Completed per Hour',
    description: 'Bills settled and dishes finished by hour of day.',
    filters: KITCHEN, kpis: K_KITCHEN, builder: { kind: 'kitchenOps', mode: 'orders_per_hour' },
  },
  {
    id: 'kitchen-throughput-trend', no: 53, section: 'kitchen', title: 'Kitchen Throughput Trend',
    description: 'Dishes served, tickets handled and bills settled for each day to track kitchen capacity.',
    filters: KITCHEN, kpis: K_KITCHEN, builder: { kind: 'kitchenOps', mode: 'throughput' },
  },
  {
    id: 'kot-status-report', no: 54, section: 'kitchen', title: 'KOT Status Report',
    description: 'Live count of kitchen items in each status (new, preparing, ready, served) by station.',
    filters: KITCHEN, kpis: K_OPS, builder: { kind: 'kitchenOps', mode: 'kot_status' },
  },
  {
    id: 'kot-modification-refire', no: 55, section: 'kitchen', title: 'KOT Modification and Re-fire Report',
    description: 'Tickets modified or re-fired after being sent.',
    filters: NONE, builder: unavailable('Kitchen item status history is not stored, so modifications and re-fires cannot be identified. Adding items to an open order creates a new KOT number (kot_count).'),
  },

  // ---------------------------------------------------------------- E. Payments & Cash Management
  {
    id: 'payment-collection-by-method', no: 56, section: 'payments', title: 'Payment Collection by Method',
    description: 'Amount collected through cash, UPI, card and other methods, with the share of each.',
    filters: ['orderType', 'payment', 'staff'], kpis: K_PAY, builder: { kind: 'payments', mode: 'method' },
  },
  {
    id: 'payment-transaction-register', no: 57, section: 'payments', title: 'Payment Transaction Register',
    description: 'Each payment line recorded at settlement — including both lines of a split payment — with invoice and cashier.',
    filters: ['orderType', 'payment', 'staff'], kpis: K_PAY, builder: { kind: 'payments', mode: 'register' },
  },
  {
    id: 'split-payment-report', no: 58, section: 'payments', title: 'Split Payment Report',
    description: 'Bills settled with more than one payment method or line, showing each line and the total.',
    filters: ['orderType', 'staff'], kpis: K_PAY, builder: { kind: 'payments', mode: 'split' },
  },
  {
    id: 'paid-vs-pending-payments', no: 59, section: 'payments', title: 'Paid vs Pending Payments',
    description: 'Settled collections against the value of bills that are still open (pending collection).',
    filters: ['orderType', 'staff'], kpis: K_PAY, builder: { kind: 'payments', mode: 'settled_vs_open' },
    notes: ['Pending collection is the bill value of orders that are still open right now. Xpress POS does not store partial payments before settlement, so there is no separate pending-payment record.'],
  },
  {
    id: 'failed-payment-report', no: 60, section: 'payments', title: 'Failed Payment Report',
    description: 'Payments that failed or were declined.',
    filters: NONE, builder: unavailable('Payment lines are written only when an order is settled successfully. Failed or pending attempts are not recorded.'),
  },
  {
    id: 'refund-register', no: 61, section: 'payments', title: 'Refund Register',
    description: 'Refunds issued against bills.',
    filters: NONE, builder: unavailable('Refunds and credit notes are not stored in the current order schema. Only cancelled orders and cancelled items are recorded.'),
  },
  {
    id: 'cash-drawer-shift-summary', no: 62, section: 'payments', title: 'Cash Drawer Shift Summary',
    description: 'Cash drawer opening, closing and shift totals.',
    filters: NONE, builder: unavailable('Cash shifts are not tracked: there is no shift, opening float or closing count in the schema.'),
  },
  {
    id: 'cashier-settlement-report', no: 63, section: 'payments', title: 'Cashier Settlement Report',
    description: 'Cash handed over by each cashier at the end of a shift.',
    filters: NONE, builder: unavailable('Cashier shifts and handovers are not recorded. Use Sales by Cashier for bills taken by each login.'),
  },
  {
    id: 'cash-variance-report', no: 64, section: 'payments', title: 'Cash Variance Report',
    description: 'Difference between expected and counted cash.',
    filters: NONE, builder: unavailable('Counted cash and opening float are not stored, so a variance cannot be calculated.'),
  },
  {
    id: 'payment-reconciliation', no: 65, section: 'payments', title: 'Payment Reconciliation Report',
    description: 'Checks that the payments recorded against each settled bill add up to the bill total and flags any mismatch.',
    filters: ORD, kpis: K_PAY, builder: { kind: 'payments', mode: 'reconcile' },
  },
  {
    id: 'sales-vs-actual-collections', no: 66, section: 'payments', title: 'Sales vs Actual Collections',
    description: 'Bills settled compared with money actually collected, by day and payment method.',
    filters: ORD, kpis: K_PAY, builder: { kind: 'payments', mode: 'sales_vs_collected' },
  },

  // ---------------------------------------------------------------- F. Staff Performance & Audit
  {
    id: 'sales-by-cashier', no: 67, section: 'staff', title: 'Sales by Cashier',
    description: 'Net sales and bill totals for orders created by each staff login.',
    filters: ORD, kpis: K_STAFF, builder: { kind: 'breakdown', dim: 'staff', chart: 'hbar', metric: 'net', top: 25 },
    notes: ['Staff attribution uses the login that created the order (orders.created_by). Xpress POS does not record a separate cashier at settlement.'],
  },
  {
    id: 'orders-handled-by-cashier', no: 68, section: 'staff', title: 'Orders Handled by Cashier',
    description: 'All orders raised by each staff login, including open and cancelled ones.',
    filters: ORD, kpis: K_STAFF, builder: { kind: 'breakdown', dim: 'staff', chart: 'hbar', metric: 'allOrders', top: 25 },
  },
  {
    id: 'orders-processed-by-employee', no: 69, section: 'staff', title: 'Orders Processed by Employee',
    description: 'Bills settled (paid) by each staff login.',
    filters: ORD, kpis: K_STAFF, builder: { kind: 'breakdown', dim: 'staff', chart: 'hbar', metric: 'orders', top: 25 },
  },
  {
    id: 'average-order-value-by-staff', no: 70, section: 'staff', title: 'Average Order Value by Staff',
    description: 'Average net sale per settled bill for each staff login.',
    filters: ORD, kpis: K_STAFF, builder: { kind: 'breakdown', dim: 'staff', chart: 'hbar', metric: 'aov', top: 25 },
  },
  {
    id: 'discounts-given-by-staff', no: 71, section: 'staff', title: 'Discounts Given by Staff',
    description: 'Discount value and discount rate on bills created by each staff login.',
    filters: ORD, kpis: K_STAFF, builder: { kind: 'breakdown', dim: 'staff', chart: 'hbar', metric: 'discount', top: 25 },
  },
  {
    id: 'cancellations-by-staff', no: 72, section: 'staff', title: 'Cancellations by Staff',
    description: 'Orders cancelled by each staff login and the value of items voided.',
    filters: ['orderType', 'staff'], kpis: K_STAFF, builder: { kind: 'breakdown', dim: 'staff', chart: 'hbar', metric: 'cancellations', top: 25 },
  },
  {
    id: 'voided-orders-by-staff', no: 73, section: 'staff', title: 'Voided Orders by Staff',
    description: 'Value of items voided from orders created by each staff login.',
    filters: ['orderType', 'staff'], kpis: K_STAFF, builder: { kind: 'breakdown', dim: 'staff', chart: 'hbar', metric: 'voids', top: 25 },
  },
  {
    id: 'refunds-processed-by-staff', no: 74, section: 'staff', title: 'Refunds Processed by Staff',
    description: 'Refunds issued by each employee.',
    filters: NONE, builder: unavailable('Refunds are not stored in the current schema.'),
  },
  {
    id: 'bill-modification-report', no: 75, section: 'staff', title: 'Bill Modification Report',
    description: 'Bills that were edited after they were created.',
    filters: NONE, builder: unavailable('Order edits are not versioned, so previous versions of a bill cannot be compared. Orders that received more than one KOT can be seen in the KOT Summary Report.'),
  },
  {
    id: 'staff-activity-audit-trail', no: 76, section: 'staff', title: 'Staff Activity Audit Trail',
    description: 'Chronological audit log of staff actions.',
    filters: NONE, builder: unavailable('There is no audit log of staff actions in the schema. Order creation (created_by) and payment settlement are the only attributed events.'),
  },

  // ---------------------------------------------------------------- G. Discounts & Promotions
  {
    id: 'discount-summary', no: 77, section: 'discounts', title: 'Discount Summary',
    description: 'Total discounts (bill-level + loyalty points) and how much of gross sales they represent.',
    filters: ORD, kpis: K_DISC, builder: { kind: 'discounts', mode: 'summary' },
  },
  {
    id: 'discount-type-analysis', no: 78, section: 'discounts', title: 'Discount-Type Analysis',
    description: 'Percent discounts, flat discounts and loyalty redemptions compared side by side.',
    filters: ORD, kpis: K_DISC, builder: { kind: 'discounts', mode: 'type' },
  },
  {
    id: 'coupon-promotion-usage', no: 79, section: 'discounts', title: 'Coupon and Promotion Usage',
    description: 'Redemptions by coupon or promotion code.',
    filters: NONE, builder: unavailable('Coupons and promotion codes are not stored on orders. Discounts only carry a type (percent or flat) and value.'),
  },
  {
    id: 'item-wise-discount', no: 80, section: 'discounts', title: 'Item-Wise Discount Report',
    description: 'Discount attributed to each item by allocating bill-level discounts in proportion to item value.',
    filters: ITEM_ORD, kpis: K_DISC, builder: { kind: 'discounts', mode: 'item_alloc' },
    notes: ['Xpress POS applies discounts to the bill, not to individual items. The item figures here are an exact pro-rata allocation of the bill discount.'],
  },
  {
    id: 'order-type-wise-discount', no: 81, section: 'discounts', title: 'Order-Type-Wise Discount Report',
    description: 'Discount value and rate for dine-in, takeaway and delivery orders.',
    filters: ORD, kpis: K_DISC, builder: { kind: 'discounts', mode: 'order_type' },
  },
  {
    id: 'staff-wise-discount', no: 82, section: 'discounts', title: 'Staff-Wise Discount Report',
    description: 'Discounts and discount rate by staff login.',
    filters: ORD, kpis: K_DISC, builder: { kind: 'discounts', mode: 'staff' },
  },
  {
    id: 'complimentary-orders', no: 83, section: 'discounts', title: 'Complimentary Orders Report',
    description: 'Orders given away free of charge.',
    filters: NONE, builder: unavailable('Complimentary items are not flagged separately. A 100% flat discount is billed as a normal discounted order.'),
  },
  {
    id: 'discount-trend', no: 84, section: 'discounts', title: 'Discount Trend Analysis',
    description: 'Daily discount value against net sales to see whether discounting is creeping up.',
    filters: ORD, kpis: K_DISC, builder: { kind: 'discounts', mode: 'trend' },
  },

  // ---------------------------------------------------------------- H. Customer Analytics
  {
    id: 'new-vs-repeat-customers', no: 85, section: 'customers', title: 'New vs Repeat Customers',
    description: 'Identified customers who ordered for the first time in the period versus those who returned.',
    filters: ORD, kpis: K_CUST, builder: { kind: 'customers', mode: 'new_vs_repeat' },
    notes: ['A new customer is a customer record created during the selected period. Bills without a linked customer are grouped as "Walk-in / unidentified".'],
  },
  {
    id: 'top-customers-by-spending', no: 86, section: 'customers', title: 'Top Customers by Spending',
    description: 'Customers ranked by net spend in the period with visit count and average bill.',
    filters: ORD, kpis: K_CUST, builder: { kind: 'customers', mode: 'top' },
  },
  {
    id: 'customer-wise-spending', no: 87, section: 'customers', title: 'Customer-Wise Spending',
    description: 'Complete list of customers who ordered in the period and what they spent.',
    filters: ORD, kpis: K_CUST, builder: { kind: 'customers', mode: 'spending' },
  },
  {
    id: 'customer-visit-frequency', no: 88, section: 'customers', title: 'Customer Visit Frequency',
    description: 'How many bills each customer placed and how customers are distributed across visit buckets.',
    filters: ORD, kpis: K_CUST, builder: { kind: 'customers', mode: 'frequency' },
  },
  {
    id: 'customer-retention-analysis', no: 89, section: 'customers', title: 'Customer Retention Analysis',
    description: 'Customers who ordered in the previous period and again in this period, against the previous period base.',
    filters: ORD, kpis: K_CUST, builder: { kind: 'customers', mode: 'retention' },
  },
  {
    id: 'average-time-between-orders', no: 90, section: 'customers', title: 'Average Time Between Orders',
    description: 'Average gap between consecutive bills for returning customers.',
    filters: ORD, kpis: K_CUST, builder: { kind: 'customers', mode: 'gap' },
  },
  {
    id: 'customer-menu-preferences', no: 91, section: 'customers', title: 'Customer Menu Preferences',
    description: 'What your top customers order most, based on their settled bills in the period.',
    filters: ORD, kpis: K_CUST, builder: { kind: 'customers', mode: 'preferences' },
  },
  {
    id: 'customer-feedback-summary', no: 92, section: 'customers', title: 'Customer Feedback Summary',
    description: 'Ratings and feedback left by customers.',
    filters: NONE, builder: unavailable('Customer feedback and ratings are not collected in the schema.'),
  },

  // ---------------------------------------------------------------- I. Outlet & Station Analytics
  {
    id: 'outlet-performance-comparison', no: 93, section: 'outlets', title: 'Outlet Performance Comparison',
    description: 'Compare outlets on sales, bills and average bill.',
    filters: NONE, builder: unavailable('This account operates a single outlet; there is no outlets table to compare against.'),
  },
  {
    id: 'outlet-sales-trend', no: 94, section: 'outlets', title: 'Outlet Sales Trend',
    description: 'Sales trend across outlets.',
    filters: NONE, builder: unavailable('Single-outlet account: use Daily Sales Trend in Sales & Revenue.'),
  },
  {
    id: 'station-wise-revenue', no: 95, section: 'outlets', title: 'Station-Wise Revenue',
    description: 'Revenue attributed to each kitchen station from the items billed.',
    filters: ITEM, kpis: K_ITEMS, builder: { kind: 'breakdown', dim: 'station', chart: 'hbar', metric: 'net', top: 15 },
  },
  {
    id: 'station-wise-order-volume', no: 96, section: 'outlets', title: 'Station-Wise Order Volume',
    description: 'Number of orders and items handled by each kitchen station.',
    filters: ITEM, kpis: K_ITEMS, builder: { kind: 'breakdown', dim: 'station', chart: 'hbar', metric: 'orders', top: 15 },
  },
  {
    id: 'counter-performance-comparison', no: 97, section: 'outlets', title: 'Counter Performance Comparison',
    description: 'Performance by billing counter.',
    filters: NONE, builder: unavailable('Counters/terminals are not modelled in the schema.'),
  },
  {
    id: 'outlet-peak-hours', no: 98, section: 'outlets', title: 'Outlet Peak Hours',
    description: 'Peak hours for this outlet by bills and net sales.',
    filters: ORD, kpis: K_SALES, builder: { kind: 'timeseries', groupBy: 'hour', series: ['net', 'orders'], chart: 'bar', title: 'Peak hours' },
    notes: ['Single-outlet account: this report covers your outlet only.'],
  },
  {
    id: 'outlet-wise-kitchen-sla', no: 99, section: 'outlets', title: 'Outlet-Wise Kitchen SLA',
    description: 'Kitchen SLA compliance for this outlet.',
    filters: KITCHEN, kpis: K_KITCHEN, builder: { kind: 'kitchenTime', mode: 'sla' },
  },
  {
    id: 'outlet-revenue-contribution', no: 100, section: 'outlets', title: 'Outlet Revenue Contribution',
    description: 'Each outlet’s share of total revenue.',
    filters: NONE, builder: unavailable('Single-outlet account: there is no outlets table, so contribution across outlets cannot be calculated.'),
  },

  // ---------------------------------------------------------------- J. Tax & Accounting
  {
    id: 'tax-gst-summary', no: 101, section: 'tax', title: 'Tax/GST Summary',
    description: 'Taxable value, CGST, SGST, IGST and gross value by bill, following the app’s GST rules (delivery bills are treated as inter-state).',
    filters: ORD, kpis: K_TAX, builder: { kind: 'tax', mode: 'summary' },
  },
  {
    id: 'tax-slab-wise', no: 102, section: 'tax', title: 'Tax Slab-Wise Report',
    description: 'Taxable value and tax grouped by the tax rate applied to each item.',
    filters: ITEM_ORD, kpis: K_TAX, builder: { kind: 'tax', mode: 'slab' },
  },
  {
    id: 'invoice-register', no: 103, section: 'tax', title: 'Invoice Register',
    description: 'Every settled bill with its invoice number, taxable value, tax and total.',
    filters: ORD, kpis: K_TAX, builder: { kind: 'tax', mode: 'invoice' },
  },
  {
    id: 'day-end-closing', no: 104, section: 'tax', title: 'Day-End Closing Report',
    description: 'Business-day closing sheet: bills, gross, discounts, net, service charge, tax, round-off, cancellations and collections by payment method.',
    filters: ORD, kpis: K_TAX, builder: { kind: 'tax', mode: 'day_end' },
  },
  {
    id: 'sales-reconciliation', no: 105, section: 'tax', title: 'Sales Reconciliation Report',
    description: 'Reconciles bill totals against payment collections day by day and lists exceptions.',
    filters: ORD, kpis: K_TAX, builder: { kind: 'tax', mode: 'reconcile' },
  },
  {
    id: 'tax-exemption-zero-rated', no: 106, section: 'tax', title: 'Tax Exemption and Zero-Rated Sales',
    description: 'Item sales billed at a 0% tax rate.',
    filters: ITEM_ORD, kpis: K_TAX, builder: { kind: 'tax', mode: 'zero_rated' },
    notes: ['The schema stores one tax rate per item and does not distinguish exempt sales from zero-rated sales; both appear together here.'],
  },

  // ---------------------------------------------------------------- K. Inventory & Food Cost
  {
    id: 'ingredient-consumption', no: 107, section: 'inventory', title: 'Ingredient Consumption Report',
    description: 'Stock deducted for sales and cancellations by ingredient, from recorded stock movements.',
    filters: NONE, kpis: K_INV, builder: { kind: 'inventory', mode: 'consumption' },
  },
  {
    id: 'theoretical-ingredient-consumption', no: 108, section: 'inventory', title: 'Theoretical Ingredient Consumption',
    description: 'Ingredient quantities that recipes say should have been used for the items sold.',
    filters: NONE, kpis: K_INV, builder: { kind: 'inventory', mode: 'theoretical' },
  },
  {
    id: 'actual-vs-theoretical-stock', no: 109, section: 'inventory', title: 'Actual vs Theoretical Stock',
    description: 'Compares ingredient deductions actually recorded with recipe-based theoretical usage to expose variance.',
    filters: NONE, kpis: K_INV, builder: { kind: 'inventory', mode: 'variance' },
  },
  {
    id: 'current-stock-summary', no: 110, section: 'inventory', title: 'Current Stock Summary',
    description: 'Current quantity, reorder level and stock value of every inventory item.',
    filters: NONE, kpis: K_INV, builder: { kind: 'inventory', mode: 'current' },
  },
  {
    id: 'low-stock-report', no: 111, section: 'inventory', title: 'Low Stock Report',
    description: 'Ingredients at or below their reorder level.',
    filters: NONE, kpis: K_INV, builder: { kind: 'inventory', mode: 'low' },
  },
  {
    id: 'purchase-summary', no: 112, section: 'inventory', title: 'Purchase Summary',
    description: 'Stock purchased in the period from purchase movements, with estimated purchase value.',
    filters: NONE, kpis: K_INV, builder: { kind: 'inventory', mode: 'purchases' },
  },
  {
    id: 'vendor-wise-purchase', no: 113, section: 'inventory', title: 'Vendor-Wise Purchase Report',
    description: 'Purchases grouped by the supplier recorded on each inventory item.',
    filters: NONE, kpis: K_INV, builder: { kind: 'inventory', mode: 'vendor' },
  },
  {
    id: 'wastage-report', no: 114, section: 'inventory', title: 'Wastage Report',
    description: 'Stock written off as wastage, with estimated cost.',
    filters: NONE, kpis: K_INV, builder: { kind: 'inventory', mode: 'wastage' },
  },
  {
    id: 'food-cost-percentage', no: 115, section: 'inventory', title: 'Food Cost Percentage Report',
    description: 'Theoretical food cost from recipes as a share of net sales, by day.',
    filters: ORD, kpis: K_INV, builder: { kind: 'inventory', mode: 'food_cost' },
  },
  {
    id: 'recipe-cost-profitability', no: 116, section: 'inventory', title: 'Recipe Cost and Profitability Report',
    description: 'Recipe cost, selling price, gross margin and margin percent for each menu item with a recipe.',
    filters: ITEM_ORD, kpis: K_INV, builder: { kind: 'inventory', mode: 'recipe_margin', top: 40 },
  },
];

export const ASK_EXAMPLES = [
  'How much did I sell yesterday?',
  "Compare today's sales with the previous Monday",
  'Which are my top five selling items this month?',
  'Which items have declining sales?',
  'What are my peak sales hours?',
  'Which kitchen station is taking the longest to prepare orders?',
  'What is my average preparation time during lunch hours?',
  'Why were more orders cancelled this week?',
  'How much revenue did I lose through discounts?',
  'Which payment method is used most frequently?',
  'Which employee processed the highest number of orders?',
  'What should I improve to increase my revenue?',
  'Give me a complete business summary for yesterday',
];

export const CATALOG: ReportMeta[] = REPORTS;

const BY_ID = new Map(REPORTS.map((r) => [r.id, r]));
export const reportById = (id: string) => BY_ID.get(id) ?? null;
export const reportsBySection = (section: string) => REPORTS.filter((r) => r.section === section);

export function searchReports(query: string, section?: string) {
  const q = query.trim().toLowerCase();
  return REPORTS.filter((r) => {
    if (section && section !== 'all' && r.section !== section) return false;
    if (!q) return true;
    return `${r.no ?? ''} ${r.title} ${r.description} ${r.keywords ?? ''}`.toLowerCase().includes(q);
  });
}
