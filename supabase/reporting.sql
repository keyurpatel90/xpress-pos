-- =====================================================================
--  Xpress POS — Smart Reporting Centre migration
--  Run this once in Supabase Dashboard > SQL Editor > New query.
--  Idempotent: safe to run again. Does NOT change any existing report,
--  order, payment or kitchen behaviour.
--
--  What it adds
--   1. Kitchen timestamps on order_items (preparing_at / ready_at / served_at)
--      + a trigger that stamps them whenever an item changes status.
--      Existing rows stay NULL: preparation-time reports only use real
--      timestamps and stay switched off until data has been captured.
--   2. saved_reports, recent_reports and report_settings tables with RLS
--      scoped to the signed-in user's restaurant.
--   3. Indexes used by the reporting queries.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. KITCHEN TIMESTAMPS
-- ---------------------------------------------------------------------
alter table public.order_items add column if not exists preparing_at timestamptz;
alter table public.order_items add column if not exists ready_at     timestamptz;
alter table public.order_items add column if not exists served_at    timestamptz;

create or replace function public.order_item_status_stamps() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.status is distinct from old.status then
    if new.status = 'preparing' then
      new.preparing_at := now();
      new.ready_at := null;
      new.served_at := null;
    elsif new.status = 'ready' then
      new.preparing_at := coalesce(old.preparing_at, new.preparing_at);
      new.ready_at := now();
      new.served_at := null;
    elsif new.status = 'served' then
      new.ready_at := coalesce(old.ready_at, new.ready_at);
      new.served_at := now();
    elsif new.status = 'cancelled' then
      -- keep whatever was captured before the item was voided
      null;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists order_items_status_stamps on public.order_items;
create trigger order_items_status_stamps
  before update of status on public.order_items
  for each row execute function public.order_item_status_stamps();

-- ---------------------------------------------------------------------
-- 2. REPORTING TABLES
-- ---------------------------------------------------------------------
create table if not exists public.report_settings (
  restaurant_id uuid primary key references public.restaurants(id) on delete cascade,
  sla_minutes int not null default 20 check (sla_minutes between 1 and 240),
  alert_sensitivity text not null default 'medium' check (alert_sensitivity in ('low', 'medium', 'high')),
  business_day_close_minutes int not null default 0 check (business_day_close_minutes between 0 and 720),
  default_preset text not null default 'today',
  updated_at timestamptz not null default now()
);

create table if not exists public.saved_reports (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 80),
  report_id text not null,
  filters jsonb not null default '{}'::jsonb,
  columns jsonb,
  chart text,
  is_favourite boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists saved_reports_owner_idx on public.saved_reports(restaurant_id, user_id, created_at desc);

create table if not exists public.recent_reports (
  user_id uuid not null references auth.users(id) on delete cascade,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  report_id text not null,
  filters jsonb not null default '{}'::jsonb,
  viewed_at timestamptz not null default now(),
  primary key (user_id, report_id)
);
create index if not exists recent_reports_owner_idx on public.recent_reports(restaurant_id, user_id, viewed_at desc);

create or replace function public.reporting_touch_updated_at() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists saved_reports_touch on public.saved_reports;
create trigger saved_reports_touch before update on public.saved_reports
  for each row execute function public.reporting_touch_updated_at();

drop trigger if exists report_settings_touch on public.report_settings;
create trigger report_settings_touch before update on public.report_settings
  for each row execute function public.reporting_touch_updated_at();

alter table public.report_settings  enable row level security;
alter table public.saved_reports    enable row level security;
alter table public.recent_reports   enable row level security;

grant select, insert, update, delete on public.report_settings, public.saved_reports, public.recent_reports to authenticated;
grant all on public.report_settings, public.saved_reports, public.recent_reports to service_role;

-- report_settings: every member of the restaurant may read; the owner writes.
drop policy if exists report_settings_select on public.report_settings;
create policy report_settings_select on public.report_settings for select to authenticated
  using (restaurant_id = (select public.current_restaurant_id()));
drop policy if exists report_settings_write on public.report_settings;
create policy report_settings_write on public.report_settings for all to authenticated
  using (restaurant_id = (select public.current_restaurant_id()) and (select public.current_role_name()) = 'owner')
  with check (restaurant_id = (select public.current_restaurant_id()) and (select public.current_role_name()) = 'owner');

-- saved_reports: private to the user who saved them, inside their own restaurant.
drop policy if exists saved_reports_select on public.saved_reports;
create policy saved_reports_select on public.saved_reports for select to authenticated
  using (user_id = auth.uid() and restaurant_id = (select public.current_restaurant_id()));
drop policy if exists saved_reports_insert on public.saved_reports;
create policy saved_reports_insert on public.saved_reports for insert to authenticated
  with check (user_id = auth.uid() and restaurant_id = (select public.current_restaurant_id()));
drop policy if exists saved_reports_update on public.saved_reports;
create policy saved_reports_update on public.saved_reports for update to authenticated
  using (user_id = auth.uid() and restaurant_id = (select public.current_restaurant_id()))
  with check (user_id = auth.uid() and restaurant_id = (select public.current_restaurant_id()));
drop policy if exists saved_reports_delete on public.saved_reports;
create policy saved_reports_delete on public.saved_reports for delete to authenticated
  using (user_id = auth.uid() and restaurant_id = (select public.current_restaurant_id()));

-- recent_reports: private to the user who opened the report.
drop policy if exists recent_reports_select on public.recent_reports;
create policy recent_reports_select on public.recent_reports for select to authenticated
  using (user_id = auth.uid() and restaurant_id = (select public.current_restaurant_id()));
drop policy if exists recent_reports_insert on public.recent_reports;
create policy recent_reports_insert on public.recent_reports for insert to authenticated
  with check (user_id = auth.uid() and restaurant_id = (select public.current_restaurant_id()));
drop policy if exists recent_reports_update on public.recent_reports;
create policy recent_reports_update on public.recent_reports for update to authenticated
  using (user_id = auth.uid() and restaurant_id = (select public.current_restaurant_id()))
  with check (user_id = auth.uid() and restaurant_id = (select public.current_restaurant_id()));
drop policy if exists recent_reports_delete on public.recent_reports;
create policy recent_reports_delete on public.recent_reports for delete to authenticated
  using (user_id = auth.uid() and restaurant_id = (select public.current_restaurant_id()));

-- ---------------------------------------------------------------------
-- 3. INDEXES FOR REPORTING QUERIES
-- ---------------------------------------------------------------------
create index if not exists orders_report_paid_idx       on public.orders (restaurant_id, paid_at) where status = 'paid';
create index if not exists orders_report_created_idx    on public.orders (restaurant_id, created_at desc);
create index if not exists orders_report_type_idx       on public.orders (restaurant_id, order_type, paid_at);
create index if not exists order_items_report_order_idx on public.order_items (restaurant_id, order_id);
create index if not exists order_items_report_item_idx  on public.order_items (restaurant_id, menu_item_id);
create index if not exists order_payments_report_order_idx on public.order_payments (restaurant_id, order_id);
create index if not exists order_payments_report_method_idx on public.order_payments (restaurant_id, method);
create index if not exists stock_movements_report_idx   on public.stock_movements (restaurant_id, reason, created_at desc);
create index if not exists customers_report_created_idx on public.customers (restaurant_id, created_at desc);

-- ---------------------------------------------------------------------
-- 4. STORAGE BUCKET NOTE
--    No storage changes are required for the Reporting Centre.
-- ---------------------------------------------------------------------
notify pgrst, 'reload schema';
