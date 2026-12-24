-- Sending money back. A payment stays "refund_due" until the customer's money has really been returned.

alter table public.payments
  add column provider_refund_id text,
  add column refund_checked_at timestamptz,
  -- Why the money is not back yet. "failed" means Razorpay cannot send it, so the shop must return it by hand.
  add column refund_problem text check (refund_problem in ('no_account', 'no_answer', 'low_balance', 'refused', 'failed')),
  add column refunded_at timestamptz,
  add constraint payments_refund_id_once unique (provider, provider_refund_id);
create index on public.payments (refund_checked_at nulls first) where status = 'refund_due';

-- Works out the order's refund status from its payments. An order whose own payment still stands keeps "none",
-- even if a second payment for it is returned.
create function private.update_refund_status(p_order_id uuid) returns void
language sql set search_path = '' as $$
  update public.orders o set refund_status = (
    select case
      when bool_or(p.status = 'refund_due' and p.refund_problem = 'failed') then 'failed'
      when bool_or(p.status = 'refund_due') then 'requested'
      else 'done'
    end::public.refund_status
    from public.payments p where p.order_id = o.id and p.status in ('refund_due', 'refunded'))
  where o.id = p_order_id and o.refund_status <> 'none'
    and exists (select 1 from public.payments p where p.order_id = o.id and p.status in ('refund_due', 'refunded'));
$$;

-- Saves what Razorpay said about a refund. Call only after asking Razorpay. Safe to repeat.
--   done: the money was sent.  pending: Razorpay is working on it.
--   failed: Razorpay cannot send it.  waiting: not sent yet, and p_problem says why. It is tried again.
create function private.save_refund(p_payment_id uuid, p_state text, p_refund_id text, p_problem text)
returns public.payment_status language plpgsql security definer set search_path = '' as $$
declare
  pay public.payments;
begin
  if p_state is null or p_state not in ('done', 'pending', 'failed', 'waiting')
    or (p_state <> 'waiting' and p_refund_id is null)
    or (p_state = 'waiting' and (p_problem is null or p_problem = 'failed')) then
    raise exception 'refund details are missing' using errcode = 'invalid_parameter_value';
  end if;
  -- Lock the order before the payment, like every other function here.
  perform 1 from public.orders o join public.payments p on p.order_id = o.id where p.id = p_payment_id for update of o;
  select * into pay from public.payments where id = p_payment_id and provider <> 'cash' for update;
  if not found then
    raise exception 'payment not found' using errcode = 'no_data_found';
  end if;
  if pay.status = 'refunded' then
    return pay.status; -- An older answer that arrived late changes nothing.
  end if;
  if pay.status <> 'refund_due' then
    raise exception 'this payment is not to be refunded' using errcode = 'check_violation';
  end if;
  update public.payments set
    status = case when p_state = 'done' then 'refunded' else status end,
    provider_refund_id = coalesce(p_refund_id, provider_refund_id),
    refunded_at = case when p_state = 'done' then now() end,
    refund_problem = case p_state when 'failed' then 'failed' when 'waiting' then p_problem end,
    refund_checked_at = now()
  where id = pay.id returning * into pay;
  perform private.update_refund_status(pay.order_id);
  return pay.status;
end $$;

create function public.save_refund(p_payment_id uuid, p_state text, p_refund_id text default null, p_problem text default null)
returns public.payment_status language sql security invoker set search_path = '' as $$
  select private.save_refund(p_payment_id, p_state, p_refund_id, p_problem)
$$;

-- The shop gave the money back itself. Members do this for cash. For an online payment it is only for the owner,
-- and only after Razorpay could not send it, so that the customer is not paid twice.
create function private.refund_given_by_hand(p_payment_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  pay public.payments;
begin
  select o2.* into o from public.orders o2 join public.payments p on p.order_id = o2.id
    where p.id = p_payment_id and o2.shop_id in (select private.member_shops()) for update of o2;
  if not found then
    raise exception 'payment not found' using errcode = 'no_data_found';
  end if;
  select * into pay from public.payments where id = p_payment_id for update;
  if pay.status = 'refunded' then
    return; -- Pressing the button twice changes nothing.
  end if;
  if pay.status <> 'refund_due' or (pay.provider <> 'cash' and pay.refund_problem is distinct from 'failed') then
    raise exception 'this payment cannot be returned by hand' using errcode = 'check_violation';
  end if;
  if pay.provider <> 'cash' and o.shop_id not in (select private.owned_shops()) then
    raise exception 'only the owner can do this' using errcode = 'insufficient_privilege';
  end if;
  -- Without a problem and without Razorpay's number, this shows that it was given by hand.
  update public.payments set status = 'refunded', refunded_at = now(), refund_problem = null, provider_refund_id = null
    where id = pay.id;
  perform private.update_refund_status(o.id);
  insert into public.order_events (order_id, old_stage, new_stage, actor_kind, actor_id, reason)
    values (o.id, o.stage, o.stage, 'member', (select auth.uid()), 'refund given by hand');
end $$;

create function public.refund_given_by_hand(p_payment_id uuid) returns void
language sql security invoker set search_path = '' as $$ select private.refund_given_by_hand(p_payment_id) $$;

-- The owner returns the money for an order that was already printed. Orders that are not printed yet are cancelled
-- instead, which starts a refund by itself.
create function private.refund_order(p_order_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
begin
  select * into o from public.orders
    where id = p_order_id and shop_id in (select private.member_shops()) for update;
  if not found then
    raise exception 'order not found' using errcode = 'no_data_found';
  end if;
  if o.shop_id not in (select private.owned_shops()) then
    raise exception 'only the owner can do this' using errcode = 'insufficient_privilege';
  end if;
  if o.stage not in ('printed', 'collected', 'expired') then
    raise exception 'cancel this order instead' using errcode = 'check_violation';
  end if;
  update public.payments set status = 'refund_due' where order_id = o.id and status = 'paid';
  if not found then
    raise exception 'there is no payment to return' using errcode = 'check_violation';
  end if;
  update public.orders set refund_status = 'requested' where id = o.id;
  insert into public.order_events (order_id, old_stage, new_stage, actor_kind, actor_id, reason)
    values (o.id, o.stage, o.stage, 'member', (select auth.uid()), 'refund: ' || coalesce(nullif(trim(p_reason), ''), 'no reason given'));
end $$;

create function public.refund_order(p_order_id uuid, p_reason text default null) returns void
language sql security invoker set search_path = '' as $$ select private.refund_order(p_order_id, p_reason) $$;

revoke execute on function private.update_refund_status, private.save_refund, public.save_refund,
  private.refund_given_by_hand, public.refund_given_by_hand, private.refund_order, public.refund_order
  from public, anon, authenticated, service_role;
grant execute on function private.save_refund, public.save_refund to service_role;
grant execute on function private.refund_given_by_hand, public.refund_given_by_hand, private.refund_order, public.refund_order
  to authenticated;
