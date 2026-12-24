-- The only way to change order stages, job stages and payment status.
--
-- The real work is in the private schema, which the API does not expose. The functions in public
-- are thin entry points. Every function locks the order first, then its jobs and payments, so two
-- requests cannot clash or wait on each other forever.

-- Allowed moves ------------------------------------------------------------
-- member: a shopkeeper. system: our server. payment: confirm_payment. device: the print functions.

create table private.order_moves (
  old_stage public.order_stage not null,
  new_stage public.order_stage not null,
  actors text[] not null,
  primary key (old_stage, new_stage)
);

insert into private.order_moves (old_stage, new_stage, actors) values
  ('uploaded', 'awaiting_payment', '{system}'),
  ('uploaded', 'awaiting_approval', '{system}'),
  ('uploaded', 'expired', '{system}'),
  ('awaiting_payment', 'queued', '{payment}'),
  ('awaiting_payment', 'scheduled', '{payment}'),
  ('awaiting_payment', 'awaiting_approval', '{payment}'),
  ('awaiting_payment', 'expired', '{system}'),
  ('awaiting_approval', 'queued', '{member}'),
  ('awaiting_approval', 'scheduled', '{member}'),
  ('awaiting_approval', 'cancelled', '{member,system}'),
  ('awaiting_approval', 'expired', '{system}'),
  ('scheduled', 'queued', '{member}'),
  ('scheduled', 'cancelled', '{member,system}'),
  ('scheduled', 'expired', '{system}'),
  ('queued', 'printing', '{device}'),
  ('queued', 'cancelled', '{member,system}'),
  ('printing', 'printed', '{device}'),
  ('printing', 'failed', '{device}'),
  ('printing', 'unsure', '{device}'),
  ('printed', 'collected', '{member}'),
  ('printed', 'queued', '{member}'),
  ('printed', 'expired', '{system}'),
  ('failed', 'queued', '{member}'),
  ('failed', 'cancelled', '{member,system}'),
  ('unsure', 'printed', '{member}'),
  ('unsure', 'queued', '{member}');

-- Pickup codes -------------------------------------------------------------

create function private.set_pickup_code() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  -- 32 characters, without I, O, 0 and 1, which are easy to mix up.
  letters constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  bytes bytea;
begin
  for attempt in 1..50 loop
    bytes := extensions.gen_random_bytes(4);
    select string_agg(substr(letters, (get_byte(bytes, i) & 31) + 1, 1), '' order by i)
      into new.pickup_code from generate_series(0, 3) i;
    if not exists (
      select 1 from public.orders o
      where o.shop_id = new.shop_id and o.pickup_code = new.pickup_code
        and o.stage not in ('collected', 'cancelled', 'expired')
    ) then
      return new;
    end if;
  end loop;
  raise exception 'no free pickup code';
end $$;

create trigger set_pickup_code before insert on public.orders
  for each row execute function private.set_pickup_code();

-- Locking the price --------------------------------------------------------

create function private.keep_locked_order() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.stage <> 'uploaded' and
    (old.payment_method, old.settings, old.mixed_file_mode, old.double_sided, old.margin_code, old.sheet_count,
     old.colour_sheets, old.total_paise, old.pickup_time, old.print_after, old.shop_id, old.pickup_code)
    is distinct from
    (new.payment_method, new.settings, new.mixed_file_mode, new.double_sided, new.margin_code, new.sheet_count,
     new.colour_sheets, new.total_paise, new.pickup_time, new.print_after, new.shop_id, new.pickup_code)
  then
    raise exception 'order is locked: make a new order instead' using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger keep_locked_order before update on public.orders
  for each row execute function private.keep_locked_order();

create function private.keep_locked_files() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Marking a file as deleted is always allowed.
  if tg_op = 'UPDATE' and (old.print_ready_path, old.page_count, old.sha256)
    is not distinct from (new.print_ready_path, new.page_count, new.sha256) then
    return new;
  end if;
  -- "for share" makes this wait if the order is being locked right now.
  perform 1 from public.orders where id = new.order_id and stage = 'uploaded' for share;
  if not found then
    raise exception 'order is locked: make a new order instead' using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger keep_locked_files before insert or update on public.order_files
  for each row execute function private.keep_locked_files();

create function private.check_new_payment() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.provider <> 'cash' and new.status = 'created' and not exists (
    select 1 from public.orders o
    where o.id = new.order_id and o.stage = 'awaiting_payment' and o.total_paise = new.amount_paise
  ) then
    raise exception 'payment must match an order that is waiting for payment' using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger check_new_payment before insert on public.payments
  for each row execute function private.check_new_payment();

-- Print jobs ---------------------------------------------------------------

-- Best printer for a job: one whose PC is online, then black and white ones for black and white
-- work, then the shortest queue. Empty if the shop has no suitable printer.
create function private.pick_printer(p_shop_id uuid, p_colour boolean, p_double_sided boolean) returns uuid
language sql stable security definer set search_path = '' as $$
  select p.id
  from public.printers p
  join public.devices d on d.id = p.device_id
  where p.shop_id = p_shop_id and p.enabled and d.revoked_at is null
    and (case when p_colour then p.can_colour else p.can_bw end)
    and (p.can_double_sided or not p_double_sided)
  order by
    coalesce(d.last_seen_at > now() - interval '3 minutes', false) desc,
    p.can_colour = p_colour desc,
    (select count(*) from public.print_jobs j where j.printer_id = p.id and j.stage in ('queued', 'printing')),
    p.id
  limit 1
$$;

create function private.create_jobs(p_order public.orders) returns void
language plpgsql security definer set search_path = '' as $$
declare
  all_sheets integer[] := array(select generate_series(1, p_order.sheet_count));
  bw_sheets integer[] := array(select s from unnest(all_sheets) s where s <> all (p_order.colour_sheets) order by s);
  has_colour boolean := cardinality(p_order.colour_sheets) > 0;
begin
  if has_colour and cardinality(bw_sheets) > 0 and p_order.mixed_file_mode = 'split' then
    insert into public.print_jobs (order_id, shop_id, printer_id, needs_colour, needs_double_sided, sheets) values
      (p_order.id, p_order.shop_id, private.pick_printer(p_order.shop_id, true, p_order.double_sided),
        true, p_order.double_sided, array(select s from unnest(p_order.colour_sheets) s order by s)),
      (p_order.id, p_order.shop_id, private.pick_printer(p_order.shop_id, false, p_order.double_sided),
        false, p_order.double_sided, bw_sheets);
  else
    insert into public.print_jobs (order_id, shop_id, printer_id, needs_colour, needs_double_sided, sheets) values
      (p_order.id, p_order.shop_id, private.pick_printer(p_order.shop_id, has_colour, p_order.double_sided),
        has_colour, p_order.double_sided, all_sheets);
  end if;
end $$;

-- Moving an order ----------------------------------------------------------
-- The caller must already have checked who is asking.

create function private.move_order(
  p_order_id uuid, p_to public.order_stage, p_actor_kind text, p_actor_id uuid, p_reason text
) returns public.orders
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  old_stage public.order_stage;
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'order not found' using errcode = 'no_data_found';
  end if;
  old_stage := o.stage;

  if not exists (
    select 1 from private.order_moves m
    where m.old_stage = o.stage and m.new_stage = p_to and p_actor_kind = any (m.actors)
  ) then
    raise exception 'order cannot move from % to %', o.stage, p_to using errcode = 'check_violation';
  end if;

  if o.stage = 'uploaded' and p_to in ('awaiting_payment', 'awaiting_approval') then
    if o.payment_method is distinct from
      (case when p_to = 'awaiting_payment' then 'online' else 'cash' end)::public.payment_method then
      raise exception 'payment method does not match %', p_to using errcode = 'check_violation';
    end if;
    if not exists (select 1 from public.order_files f where f.order_id = o.id and f.deleted_at is null) then
      raise exception 'order has no file' using errcode = 'check_violation';
    end if;
    if exists (select 1 from unnest(o.colour_sheets) s where s < 1 or s > o.sheet_count) then
      raise exception 'colour sheets are outside the order' using errcode = 'check_violation';
    end if;
  end if;

  -- An approved online order is already paid, so only an unpaid cash order can expire here.
  if o.stage = 'awaiting_approval' and p_to = 'expired' and o.paid_at is not null then
    raise exception 'a paid order cannot expire while waiting for approval' using errcode = 'check_violation';
  end if;

  -- Approving a cash order means the shopkeeper has taken the money.
  if o.stage = 'awaiting_approval' and p_to in ('queued', 'scheduled') and o.paid_at is null then
    if o.payment_method <> 'cash' then
      raise exception 'online order is not paid' using errcode = 'check_violation';
    end if;
    o.paid_at := now();
    insert into public.payments (order_id, provider, amount_paise, status, paid_at)
    values (o.id, 'cash', o.total_paise, 'paid', now());
  end if;

  if p_to = 'printed' and p_actor_kind = 'member' then
    -- The shopkeeper checked the paper and says it came out.
    if exists (select 1 from public.print_jobs j where j.order_id = o.id and j.stage not in ('printed', 'unsure', 'cancelled')) then
      raise exception 'other parts of this order are not printed yet' using errcode = 'check_violation';
    end if;
    update public.print_jobs set stage = 'printed', finished_at = now() where order_id = o.id and stage = 'unsure';
  end if;

  if p_to = 'queued' then
    if o.paid_at is null then
      raise exception 'order is not paid' using errcode = 'check_violation';
    end if;
    if o.stage in ('failed', 'unsure') then
      update public.print_jobs set stage = 'queued', queued_at = clock_timestamp(), started_at = null, finished_at = null
        where order_id = o.id and stage in ('failed', 'unsure');
    elsif o.stage = 'printed' then
      update public.print_jobs set stage = 'queued', queued_at = clock_timestamp(), started_at = null, finished_at = null
        where order_id = o.id and stage = 'printed';
    else
      perform private.create_jobs(o);
    end if;
  end if;

  if p_to = 'cancelled' then
    -- A job already at the printer is never interrupted.
    update public.print_jobs set stage = 'cancelled', finished_at = now()
      where order_id = o.id and stage in ('queued', 'failed', 'unsure');
  end if;

  -- Paid but never printed: give the money back.
  if o.paid_at is not null and (p_to = 'cancelled' or (p_to = 'expired' and o.stage = 'scheduled')) then
    o.refund_status := 'requested';
    update public.payments set status = 'refund_due' where order_id = o.id and status = 'paid';
  end if;

  update public.orders set
    stage = p_to,
    paid_at = o.paid_at,
    refund_status = o.refund_status,
    expires_at = case when p_to in ('awaiting_payment', 'awaiting_approval') and o.paid_at is null
      then now() + interval '15 minutes' end
  where id = o.id
  returning * into o;

  insert into public.order_events (order_id, old_stage, new_stage, actor_kind, actor_id, reason)
  values (o.id, old_stage, p_to, p_actor_kind, p_actor_id, p_reason);
  return o;
end $$;

-- True only for our server's secret key.
create function private.is_server() returns boolean
language sql stable set search_path = '' as $$
  select current_setting('role', true) = 'service_role'
$$;

create function private.transition_order(p_order_id uuid, p_to public.order_stage, p_reason text) returns public.order_stage
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
begin
  if private.is_server() then
    o := private.move_order(p_order_id, p_to, 'system', null, p_reason);
  else
    -- The same message for "not yours" and "does not exist", so nobody can probe for orders.
    if not exists (
      select 1 from public.orders where id = p_order_id and shop_id in (select private.member_shops())
    ) then
      raise exception 'order not found' using errcode = 'no_data_found';
    end if;
    o := private.move_order(p_order_id, p_to, 'member', (select auth.uid()), p_reason);
  end if;
  return o.stage;
end $$;

create function public.transition_order(p_order_id uuid, p_to public.order_stage, p_reason text default null)
returns public.order_stage language sql security invoker set search_path = '' as $$
  select private.transition_order(p_order_id, p_to, p_reason)
$$;

-- Payments -----------------------------------------------------------------
-- Call only after checking the webhook signature, or after asking Razorpay directly.
-- Returns what happened: confirmed, already_confirmed, late_refund, amount_mismatch or extra_payment.
-- Every rupee that arrives ends up as "paid" on one order or as "refund_due".

create function private.confirm_payment(
  p_provider text, p_provider_order_id text, p_provider_payment_id text, p_amount_paise integer,
  p_event_id text, p_event_type text
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  pay public.payments;
  o public.orders;
  shop public.shops;
  outcome text;
begin
  if p_provider = 'cash' or p_provider_order_id is null or p_provider_payment_id is null or p_amount_paise is null then
    raise exception 'payment details are missing' using errcode = 'invalid_parameter_value';
  end if;

  -- Lock the order before the payment, like every other function here.
  select o2.* into o from public.orders o2
    join public.payments p on p.order_id = o2.id
    where p.provider = p_provider and p.provider_order_id = p_provider_order_id
    for update of o2;
  if not found then
    raise exception 'payment not found' using errcode = 'no_data_found';
  end if;
  select * into pay from public.payments
    where provider = p_provider and provider_order_id = p_provider_order_id for update;

  if pay.status <> 'created' then
    if pay.provider_payment_id = p_provider_payment_id or exists (
      select 1 from public.payments where provider = p_provider and provider_payment_id = p_provider_payment_id
    ) then
      outcome := 'already_confirmed';
    else
      insert into public.payments (order_id, provider, provider_payment_id, amount_paise, status, paid_at)
      values (o.id, p_provider, p_provider_payment_id, p_amount_paise, 'refund_due', now());
      outcome := 'extra_payment';
    end if;
  elsif p_amount_paise <> pay.amount_paise then
    -- Save what really arrived, so exactly that is refunded.
    update public.payments set provider_payment_id = p_provider_payment_id, amount_paise = p_amount_paise,
      status = 'refund_due', paid_at = now() where id = pay.id;
    outcome := 'amount_mismatch';
  elsif o.stage <> 'awaiting_payment' then
    update public.payments set provider_payment_id = p_provider_payment_id, status = 'refund_due', paid_at = now()
      where id = pay.id;
    if o.paid_at is null then
      update public.orders set refund_status = 'requested' where id = o.id;
      outcome := 'late_refund';
    else
      outcome := 'extra_payment';
    end if;
  else
    update public.payments set provider_payment_id = p_provider_payment_id, status = 'paid', paid_at = now()
      where id = pay.id;
    update public.orders set paid_at = now() where id = o.id;
    select * into shop from public.shops where id = o.shop_id;
    perform private.move_order(o.id,
      case
        when shop.online_approval then 'awaiting_approval'
        when not o.margin_code or o.print_after > now() then 'scheduled'
        else 'queued'
      end::public.order_stage,
      'payment', null, null);
    outcome := 'confirmed';
  end if;

  if p_event_id is not null then
    insert into public.payment_events (provider, provider_event_id, payment_id, type, result)
    values (p_provider, p_event_id, pay.id, coalesce(p_event_type, 'unknown'), outcome)
    on conflict (provider, provider_event_id) do nothing;
  end if;
  return outcome;
end $$;

create function public.confirm_payment(
  p_provider text, p_provider_order_id text, p_provider_payment_id text, p_amount_paise integer,
  p_event_id text default null, p_event_type text default null
) returns text language sql security invoker set search_path = '' as $$
  select private.confirm_payment(p_provider, p_provider_order_id, p_provider_payment_id, p_amount_paise, p_event_id, p_event_type)
$$;

-- Printing -----------------------------------------------------------------

-- The next job for this printer, now marked as printing. Returns no row if there is nothing to do.
create function private.start_print_job(p_printer_id uuid) returns setof public.print_jobs
language plpgsql security definer set search_path = '' as $$
declare
  printer public.printers;
  candidate public.print_jobs;
  job public.print_jobs;
  order_stage public.order_stage;
begin
  -- Holding the printer row stops two requests from starting two jobs on it.
  select * into printer from public.printers
    where id = p_printer_id and device_id = (select private.my_device()) for update;
  if not found then
    raise exception 'printer not found' using errcode = 'no_data_found';
  end if;
  if not printer.enabled or printer.paused or printer.busy_until > now()
    or exists (select 1 from public.print_jobs where printer_id = printer.id and stage = 'printing') then
    return;
  end if;

  loop
    select * into candidate from public.print_jobs j
      where j.shop_id = printer.shop_id and j.stage = 'queued'
        and (j.printer_id = printer.id or (
          j.printer_id is null
          and (case when j.needs_colour then printer.can_colour else printer.can_bw end)
          and (printer.can_double_sided or not j.needs_double_sided)
        ))
      order by j.queued_at, j.id limit 1;
    if not found then
      return;
    end if;

    select stage into order_stage from public.orders where id = candidate.order_id for update;
    -- Someone may have cancelled or taken it while we waited for the lock. Then look again.
    update public.print_jobs j set stage = 'printing', printer_id = printer.id, attempts = j.attempts + 1,
        started_at = now(), finished_at = null
      where j.id = candidate.id and j.stage = 'queued'
      returning * into job;
    if found then
      if order_stage = 'queued' then
        perform private.move_order(job.order_id, 'printing', 'device', printer.device_id, null);
      end if;
      return next job;
      return;
    end if;
  end loop;
end $$;

create function public.start_print_job(p_printer_id uuid) returns setof public.print_jobs
language sql security invoker set search_path = '' as $$
  select * from private.start_print_job(p_printer_id)
$$;

-- Report how a job ended: printed, failed or unsure. Safe to send twice, because the PC may resend
-- after losing its connection. A different second answer is refused.
create function private.finish_print_job(p_job_id uuid, p_result public.job_stage, p_reason text) returns public.job_stage
language plpgsql security definer set search_path = '' as $$
declare
  job public.print_jobs;
  v_order_id uuid;
  order_stage public.order_stage;
  next_stage public.order_stage;
begin
  if p_result is null or p_result not in ('printed', 'failed', 'unsure') then
    raise exception 'result must be printed, failed or unsure' using errcode = 'invalid_parameter_value';
  end if;
  select j.order_id into v_order_id from public.print_jobs j
    join public.printers p on p.id = j.printer_id
    where j.id = p_job_id and p.device_id = (select private.my_device());
  if not found then
    raise exception 'job not found' using errcode = 'no_data_found';
  end if;
  select stage into order_stage from public.orders where id = v_order_id for update;
  select * into job from public.print_jobs where id = p_job_id for update;

  if job.stage = p_result then
    return job.stage;
  elsif job.stage <> 'printing' then
    raise exception 'job is % and cannot become %', job.stage, p_result using errcode = 'check_violation';
  end if;
  update public.print_jobs set stage = p_result, finished_at = now() where id = job.id;

  if order_stage = 'printing' then
    select case
        when bool_or(stage = 'unsure') then 'unsure'
        when bool_or(stage = 'failed') then 'failed'
        when bool_and(stage in ('printed', 'cancelled')) then 'printed'
      end::public.order_stage
      into next_stage from public.print_jobs where order_id = v_order_id;
    if next_stage is not null then
      perform private.move_order(v_order_id, next_stage, 'device', (select private.my_device()), p_reason);
    end if;
  end if;
  return p_result;
end $$;

create function public.finish_print_job(p_job_id uuid, p_result public.job_stage, p_reason text default null)
returns public.job_stage language sql security invoker set search_path = '' as $$
  select private.finish_print_job(p_job_id, p_result, p_reason)
$$;

-- Sign of life from the shop's PC.
create function private.device_heartbeat() returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  seen timestamptz;
begin
  update public.devices set last_seen_at = now() where id = (select private.my_device()) returning last_seen_at into seen;
  if not found then
    raise exception 'device not found' using errcode = 'no_data_found';
  end if;
  return seen;
end $$;

create function public.device_heartbeat() returns timestamptz
language sql security invoker set search_path = '' as $$
  select private.device_heartbeat()
$$;

-- Who can call what --------------------------------------------------------

revoke execute on all functions in schema private from public, anon;
revoke execute on all functions in schema public from public, anon;

grant execute on function public.transition_order, private.transition_order to authenticated, service_role;
grant execute on function private.is_server to authenticated, service_role;
grant execute on function public.confirm_payment, private.confirm_payment to service_role;
grant execute on function public.start_print_job, private.start_print_job to authenticated;
grant execute on function public.finish_print_job, private.finish_print_job to authenticated;
grant execute on function public.device_heartbeat, private.device_heartbeat to authenticated;
