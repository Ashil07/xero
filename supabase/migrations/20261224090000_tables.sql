-- Tables for shops, orders, printing and payments.
-- Money is always whole paise. Stages change only through the functions in
-- 20261224090200_functions.sql.

create schema if not exists private;

create type public.order_stage as enum (
  'uploaded', 'awaiting_payment', 'awaiting_approval', 'scheduled', 'queued', 'printing',
  'printed', 'failed', 'unsure', 'collected', 'cancelled', 'expired'
);
create type public.job_stage as enum ('queued', 'printing', 'printed', 'failed', 'unsure', 'cancelled');
create type public.refund_status as enum ('none', 'requested', 'done', 'failed');
create type public.payment_status as enum ('created', 'paid', 'refund_due', 'refunded', 'failed');
create type public.payment_method as enum ('online', 'cash');
create type public.member_role as enum ('owner', 'staff');
create type public.mixed_file_mode as enum ('colour_printer', 'split');
create type public.print_sides as enum ('single', 'double');
-- bw_in_mixed: optional rate for black and white sides printed on the colour printer.
create type public.rate_kind as enum ('bw', 'colour', 'bw_in_mixed');

create table public.shops (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 100),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) between 3 and 50),
  -- One key per day, for example {"mon": ["09:00", "21:00"]}. A missing day is closed.
  opening_hours jsonb not null default '{}' check (jsonb_typeof(opening_hours) = 'object'),
  online_approval boolean not null default false,
  cash_enabled boolean not null default true,
  cash_paused boolean not null default false,
  mixed_file_mode public.mixed_file_mode not null default 'colour_printer',
  created_at timestamptz not null default now()
);

create table public.shop_members (
  shop_id uuid not null references public.shops (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.member_role not null,
  created_at timestamptz not null default now(),
  primary key (shop_id, user_id)
);
create index on public.shop_members (user_id);

create table public.shop_payment_accounts (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  provider text not null check (provider in ('razorpay')),
  -- Encrypted by the server before they are saved.
  key_id_encrypted text not null,
  key_secret_encrypted text not null,
  webhook_secret_encrypted text not null,
  created_at timestamptz not null default now(),
  unique (shop_id, provider)
);

create table public.devices (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  name text not null check (length(name) between 1 and 100),
  -- The PC's own login. Empty until it is paired.
  user_id uuid unique references auth.users (id) on delete set null,
  pairing_code_hash text,
  pairing_expires_at timestamptz,
  paired_at timestamptz,
  revoked_at timestamptz,
  last_seen_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.devices (shop_id);

create table public.printers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  device_id uuid not null references public.devices (id) on delete cascade,
  windows_name text not null,
  can_bw boolean not null default true,
  can_colour boolean not null default false,
  can_double_sided boolean not null default false,
  enabled boolean not null default true,
  paused boolean not null default false,
  busy_until timestamptz,
  created_at timestamptz not null default now(),
  unique (device_id, windows_name)
);
create index on public.printers (shop_id);

create table public.rates (
  shop_id uuid not null references public.shops (id) on delete cascade,
  kind public.rate_kind not null,
  sides public.print_sides not null,
  -- Price of one printed side.
  price_paise integer not null check (price_paise between 0 and 1000000),
  primary key (shop_id, kind, sides)
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  order_number bigint generated always as identity unique,
  shop_id uuid not null references public.shops (id),
  stage public.order_stage not null default 'uploaded',
  payment_method public.payment_method,
  -- Shown at the counter. Set by a trigger.
  pickup_code text not null default '',
  -- The customer's private link. Never show this to shop members or devices.
  status_token text not null unique default encode(extensions.gen_random_bytes(32), 'hex'),
  settings jsonb,
  -- Copied from the shop when the order is made, so a later change does not affect it.
  mixed_file_mode public.mixed_file_mode not null default 'colour_printer',
  double_sided boolean not null default false,
  margin_code boolean not null default true,
  -- Sheets are numbered from 1 across all copies, in printing order.
  sheet_count integer check (sheet_count between 1 and 20000),
  colour_sheets integer[] not null default '{}',
  total_paise integer check (total_paise >= 0),
  refund_status public.refund_status not null default 'none',
  pickup_time timestamptz,
  print_after timestamptz,
  expires_at timestamptz default now() + interval '1 hour',
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  constraint priced_before_payment check (
    stage in ('uploaded', 'expired')
    or (payment_method is not null and settings is not null and sheet_count is not null and total_paise is not null)
  )
);
create index on public.orders (shop_id, stage);
create index on public.orders (expires_at) where expires_at is not null;
create unique index active_pickup_codes on public.orders (shop_id, pickup_code)
  where stage not in ('collected', 'cancelled', 'expired');

create table public.order_files (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  -- The customer's file name is never stored.
  storage_path text not null unique,
  print_ready_path text unique,
  mime_type text not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png')),
  page_count integer check (page_count between 1 and 200),
  -- Hash of the print-ready PDF, which the shop's PC checks before printing.
  sha256 text check (sha256 ~ '^[0-9a-f]{64}$'),
  deleted_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.order_files (order_id);

create table public.print_jobs (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  shop_id uuid not null references public.shops (id),
  -- Empty when no suitable printer exists yet. Any suitable printer can then take the job.
  printer_id uuid references public.printers (id) on delete set null,
  stage public.job_stage not null default 'queued',
  needs_colour boolean not null,
  needs_double_sided boolean not null,
  sheets integer[] not null check (cardinality(sheets) > 0),
  attempts integer not null default 0,
  queued_at timestamptz not null default clock_timestamp(),
  started_at timestamptz,
  finished_at timestamptz
);
create index on public.print_jobs (order_id);
create index on public.print_jobs (shop_id, stage, queued_at);
-- One job at a time on each printer.
create unique index one_printing_job_per_printer on public.print_jobs (printer_id) where stage = 'printing';

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id),
  provider text not null check (provider in ('razorpay', 'cash')),
  provider_order_id text,
  provider_payment_id text,
  amount_paise integer not null check (amount_paise >= 0),
  status public.payment_status not null default 'created',
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  unique (provider, provider_order_id),
  unique (provider, provider_payment_id)
);
create index on public.payments (order_id);

create table public.payment_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  provider_event_id text not null,
  payment_id uuid references public.payments (id),
  type text not null,
  result text not null,
  created_at timestamptz not null default now(),
  unique (provider, provider_event_id)
);

create table public.order_events (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.orders (id) on delete cascade,
  old_stage public.order_stage not null,
  new_stage public.order_stage not null,
  actor_kind text not null check (actor_kind in ('member', 'system', 'payment', 'device')),
  actor_id uuid,
  reason text,
  created_at timestamptz not null default clock_timestamp()
);
create index on public.order_events (order_id);

-- Customers' files. Private, with no access rules, so only the server can reach them.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('order-files', 'order-files', false, 26214400, array['application/pdf', 'image/jpeg', 'image/png']);
