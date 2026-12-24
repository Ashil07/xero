begin;
\ir fixtures/shops.psql
select no_plan();

create function pg_temp.refund(o uuid) returns text language sql as $$ select refund_status::text from public.orders where id = o $$;
-- A paid order in any stage, with its payment.
create function pg_temp.paid_order(s public.order_stage, how text, pay text) returns uuid language plpgsql as $$
declare
  new_id uuid := pg_temp.order_in(s, true, case how when 'cash' then 'cash' else 'online' end::public.payment_method);
begin
  alter table public.payments disable trigger user;
  insert into public.payments (order_id, provider, provider_payment_id, amount_paise, status, paid_at)
    values (new_id, how, case when how <> 'cash' then pay end, 100, 'paid', now());
  alter table public.payments enable trigger user;
  return new_id;
end $$;
create function pg_temp.pay(o uuid) returns uuid language sql security definer as $$ select id from public.payments where order_id = o $$;

create temp table o as select pg_temp.unpaid_online('rzp_late') as late, pg_temp.unpaid_online('rzp_twice') as twice,
  pg_temp.paid_order('scheduled', 'razorpay', 'pay_cancelled') as cancelled, pg_temp.paid_order('scheduled', 'cash', null) as cash,
  pg_temp.paid_order('printed', 'razorpay', 'pay_printed') as printed, pg_temp.paid_order('queued', 'razorpay', 'pay_queued') as queued;
grant select on o to service_role, authenticated;

-- A payment after expiry.
select pg_temp.login('server');
select public.transition_order((select late from o), 'expired');
select public.confirm_payment('razorpay', 'rzp_late', 'pay_late', 300);
select is(public.save_refund(pg_temp.pay((select late from o)), 'waiting', null, 'low_balance')::text, 'refund_due', 'a refund that could not be sent stays due');
select throws_ok($$ select public.save_refund(pg_temp.pay((select late from o)), 'waiting') $$, '22023', null, 'and must say why');
select throws_ok($$ select public.save_refund(pg_temp.pay((select late from o)), 'done') $$, '22023', null, 'a refund is done only with its number');
select is(public.save_refund(pg_temp.pay((select late from o)), 'pending', 'rfnd_1')::text, 'refund_due', 'a pending refund is not done yet');
select pg_temp.logout();
select results_eq($$ select refund_problem, provider_refund_id from public.payments where provider_payment_id = 'pay_late' $$, $$ values (null::text, 'rfnd_1') $$, 'the old problem is cleared');
select is(pg_temp.refund((select late from o)), 'requested', 'the order still waits for its refund');
select pg_temp.login('server');
select is(public.save_refund(pg_temp.pay((select late from o)), 'done', 'rfnd_1')::text, 'refunded', 'then it is done');
select is(public.save_refund(pg_temp.pay((select late from o)), 'waiting', null, 'no_answer')::text, 'refunded', 'a late answer cannot undo it');
select throws_ok($$ select public.save_refund(pg_temp.pay((select queued from o)), 'done', 'rfnd_x') $$, '23514', null, 'a good payment cannot be marked as refunded');
select throws_ok($$ select public.save_refund(pg_temp.pay((select cash from o)), 'done', 'rfnd_x') $$, 'P0002', null, 'and Razorpay cannot return cash');

-- Paying twice.
select public.confirm_payment('razorpay', 'rzp_twice', 'pay_first', 300);
select public.confirm_payment('razorpay', 'rzp_twice', 'pay_second', 300);
select pg_temp.logout();
select private.save_refund((select id from public.payments where provider_payment_id = 'pay_second'), 'done', 'rfnd_2', null);
select is(pg_temp.refund((select late from o)), 'done', 'the late order is refunded');
select is(pg_temp.refund((select twice from o)), 'none', 'returning a second payment leaves the order as it was');
select is((select status::text from public.payments where provider_payment_id = 'pay_first'), 'paid', 'and its first payment');

-- Who may do what. a1 owns shop A, a2 works there, b1 owns shop B.
select pg_temp.login('a2');
select public.transition_order((select cancelled from o), 'cancelled');
select public.transition_order((select cash from o), 'cancelled');
select throws_ok($$ select public.save_refund(pg_temp.pay((select cancelled from o)), 'done', 'rfnd_x') $$, '42501', null, 'staff cannot say that Razorpay sent it');
select throws_ok($$ select public.refund_given_by_hand(pg_temp.pay((select cancelled from o))) $$, '23514', null, 'or return it by hand while Razorpay can');
select throws_ok($$ select public.refund_order((select printed from o)) $$, '42501', null, 'staff cannot refund a printed order');
select pg_temp.login('b1');
select throws_ok($$ select public.refund_given_by_hand(pg_temp.pay((select cash from o))) $$, 'P0002', null, 'another shop cannot touch the cash');
select throws_ok($$ select public.refund_order((select printed from o)) $$, 'P0002', null, 'or refund the order');
select pg_temp.login('anon');
select throws_ok($$ select public.refund_order((select printed from o)) $$, '42501', null, 'nobody can without a login');

-- Cash goes back over the counter.
select pg_temp.login('a2');
select lives_ok($$ select public.refund_given_by_hand(pg_temp.pay((select cash from o))) $$, 'staff can give cash back');
select lives_ok($$ select public.refund_given_by_hand(pg_temp.pay((select cash from o))) $$, 'pressing twice does no harm');
select pg_temp.logout();
select is(pg_temp.refund((select cash from o)), 'done', 'the cash order is refunded');
select results_eq($$ select actor_id::text, count(*)::int from public.order_events where order_id = (select cash from o) and reason = 'refund given by hand' group by 1 $$, $$ values ('00000000-0000-0000-0000-0000000000a2', 1) $$, 'who gave it back is saved once');

-- Razorpay cannot send it.
select private.save_refund(pg_temp.pay((select cancelled from o)), 'failed', 'rfnd_3', null);
select is(pg_temp.refund((select cancelled from o)), 'failed', 'a failed refund shows on the order');
select pg_temp.login('a2');
select throws_ok($$ select public.refund_given_by_hand(pg_temp.pay((select cancelled from o))) $$, '42501', null, 'staff cannot settle a failed online refund');
select pg_temp.login('a1');
select lives_ok($$ select public.refund_given_by_hand(pg_temp.pay((select cancelled from o))) $$, 'the owner can');

-- The owner refunds a printed order.
select lives_ok($$ select public.refund_order((select printed from o), 'bad print') $$, 'the owner can refund a printed order');
select throws_ok($$ select public.refund_order((select printed from o)) $$, '23514', null, 'but only once');
select throws_ok($$ select public.refund_order((select queued from o)) $$, '23514', null, 'an order that is not printed is cancelled instead');
select pg_temp.logout();
select is(pg_temp.refund((select cancelled from o)), 'done', 'the failed refund is settled');
select results_eq($$ select status::text, amount_paise from public.payments where provider_payment_id = 'pay_printed' $$, $$ values ('refund_due', 100) $$, 'the printed order gets all its money back');
select is(pg_temp.stage((select printed from o)), 'printed', 'and can still be collected');

select * from finish();
rollback;
