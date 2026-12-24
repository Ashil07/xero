-- Who can see and change what. Customers have no access here at all: they go through API routes.

-- Start from nothing, whatever this project's default access is.
revoke all on all tables in schema public from anon, authenticated, service_role;
revoke all on all sequences in schema public from anon, authenticated, service_role;
alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon, authenticated, service_role;

grant usage on schema private to authenticated, service_role;

alter table public.shops enable row level security;
alter table public.shop_members enable row level security;
alter table public.shop_payment_accounts enable row level security;
alter table public.devices enable row level security;
alter table public.printers enable row level security;
alter table public.rates enable row level security;
alter table public.orders enable row level security;
alter table public.order_files enable row level security;
alter table public.print_jobs enable row level security;
alter table public.payments enable row level security;
alter table public.payment_events enable row level security;
alter table public.order_events enable row level security;

-- These read the membership tables without triggering those tables' own rules.
create function private.member_shops() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select shop_id from public.shop_members where user_id = (select auth.uid())
$$;

create function private.owned_shops() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select shop_id from public.shop_members where user_id = (select auth.uid()) and role = 'owner'
$$;

create function private.my_device() returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.devices where user_id = (select auth.uid()) and revoked_at is null
$$;

-- Shops this login can see, as a member or as a paired PC.
create function private.visible_shops() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select shop_id from public.shop_members where user_id = (select auth.uid())
  union
  select shop_id from public.devices where user_id = (select auth.uid()) and revoked_at is null
$$;

grant execute on function private.member_shops(), private.owned_shops(), private.my_device(), private.visible_shops()
  to authenticated;

-- Reading ------------------------------------------------------------------

grant select on public.shops, public.shop_members, public.printers, public.rates, public.order_files,
  public.print_jobs, public.payments, public.order_events to authenticated;
-- Everything except the pairing code.
grant select (id, shop_id, name, user_id, pairing_expires_at, paired_at, revoked_at, last_seen_at, created_at)
  on public.devices to authenticated;
-- Everything except status_token, so "select *" on orders is refused. Name the columns you need.
grant select (id, order_number, shop_id, stage, payment_method, pickup_code, settings, mixed_file_mode, double_sided,
  margin_code, sheet_count, colour_sheets, total_paise, refund_status, pickup_time, print_after, expires_at, paid_at,
  created_at) on public.orders to authenticated;

create policy "see own shop" on public.shops for select to authenticated
  using (id in (select private.visible_shops()));
create policy "see members of own shop" on public.shop_members for select to authenticated
  using (shop_id in (select private.member_shops()));
create policy "see devices of own shop" on public.devices for select to authenticated
  using (shop_id in (select private.visible_shops()));
create policy "see printers of own shop" on public.printers for select to authenticated
  using (shop_id in (select private.visible_shops()));
create policy "see rates of own shop" on public.rates for select to authenticated
  using (shop_id in (select private.member_shops()));
create policy "see orders of own shop" on public.orders for select to authenticated
  using (shop_id in (select private.visible_shops()));
create policy "see jobs of own shop" on public.print_jobs for select to authenticated
  using (shop_id in (select private.visible_shops()));
-- These follow the order: whoever can see the order can see its files and history.
create policy "see files of visible orders" on public.order_files for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id));
create policy "see history of visible orders" on public.order_events for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id));
create policy "members see payments" on public.payments for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id and o.shop_id in (select private.member_shops())));

-- Changing settings --------------------------------------------------------

-- The slug is in the printed QR code, so it cannot be changed here.
grant update (name, opening_hours, online_approval, cash_enabled, cash_paused, mixed_file_mode)
  on public.shops to authenticated;
create policy "owner changes shop" on public.shops for update to authenticated
  using (id in (select private.owned_shops())) with check (id in (select private.owned_shops()));

grant insert, update (price_paise), delete on public.rates to authenticated;
create policy "owner adds rates" on public.rates for insert to authenticated
  with check (shop_id in (select private.owned_shops()));
create policy "owner changes rates" on public.rates for update to authenticated
  using (shop_id in (select private.owned_shops())) with check (shop_id in (select private.owned_shops()));
create policy "owner removes rates" on public.rates for delete to authenticated
  using (shop_id in (select private.owned_shops()));

-- A PC lists its own printers. Shop members decide what each printer handles.
grant insert (shop_id, device_id, windows_name) on public.printers to authenticated;
create policy "device adds its printers" on public.printers for insert to authenticated
  with check (
    device_id = (select private.my_device())
    and shop_id = (select d.shop_id from public.devices d where d.id = device_id)
  );
grant update (can_bw, can_colour, can_double_sided, enabled, paused, busy_until) on public.printers to authenticated;
create policy "members change printers" on public.printers for update to authenticated
  using (shop_id in (select private.member_shops())) with check (shop_id in (select private.member_shops()));

-- The server ---------------------------------------------------------------
-- It skips row rules, but still cannot set a stage, a refund or a payment status directly.

grant select, insert, update, delete on public.shops, public.shop_members, public.shop_payment_accounts,
  public.devices, public.printers, public.rates to service_role;
grant select on public.orders, public.order_files, public.print_jobs, public.payments, public.payment_events,
  public.order_events to service_role;
grant insert (shop_id, payment_method, settings, mixed_file_mode, double_sided, margin_code, sheet_count, colour_sheets,
  total_paise, pickup_time, print_after) on public.orders to service_role;
grant update (payment_method, settings, mixed_file_mode, double_sided, margin_code, sheet_count, colour_sheets,
  total_paise, pickup_time, print_after) on public.orders to service_role;
grant insert (order_id, storage_path, print_ready_path, mime_type, page_count, sha256) on public.order_files to service_role;
grant update (print_ready_path, page_count, sha256, deleted_at) on public.order_files to service_role;
grant insert (order_id, provider, provider_order_id, amount_paise) on public.payments to service_role;

-- The print program listens for new jobs. Row rules above still apply.
alter publication supabase_realtime add table public.print_jobs;
