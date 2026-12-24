begin;
\ir fixtures/shops.psql
select no_plan();

create temp table o as select pg_temp.unpaid_online('rzp_1') as normal, pg_temp.unpaid_online('rzp_2') as late,
  pg_temp.unpaid_online('rzp_3') as wrong_amount, pg_temp.unpaid_online('rzp_4') as review, pg_temp.unpaid_online('rzp_5') as no_code,
  pg_temp.new_order('online') as uploaded;
grant select on o to service_role;
select is((select expires_at from public.orders where id = (select normal from o)), now() + interval '15 minutes', 'an unpaid online order expires after 15 minutes');

select pg_temp.login('server');
select throws_ok($$ insert into public.payments (order_id, provider, provider_order_id, amount_paise) select uploaded, 'razorpay', 'rzp_x', 100 from o $$, '23514', null, 'payment cannot start before the price is locked');
select throws_ok($$ insert into public.payments (order_id, provider, provider_order_id, amount_paise) select normal, 'razorpay', 'rzp_x', 1 from o $$, '23514', null, 'payment must be for the exact total');
select throws_ok($$ select public.confirm_payment('razorpay', 'unknown', 'pay_x', 300) $$, 'P0002', null, 'an unknown payment is refused');

select is(public.confirm_payment('razorpay', 'rzp_1', 'pay_1', 300, 'evt_1', 'payment.captured'), 'confirmed', 'a payment confirms the order');
select is(public.confirm_payment('razorpay', 'rzp_1', 'pay_1', 300, 'evt_1', 'payment.captured'), 'already_confirmed', 'the same webhook again does nothing');
select is(public.confirm_payment('razorpay', 'rzp_1', 'pay_1', 300, 'evt_1b', 'order.paid'), 'already_confirmed', 'a different webhook for the same payment does nothing');
select is(public.confirm_payment('razorpay', 'rzp_1', 'pay_1', 300), 'already_confirmed', 'the 5-minute check does nothing either');
select pg_temp.logout();
select is(pg_temp.stage((select normal from o)), 'queued', 'the paid order is queued');
select is((select count(*)::int from public.print_jobs where order_id = (select normal from o)), 1, 'it is queued exactly once');
select is((select count(*)::int from public.order_events where order_id = (select normal from o) and new_stage = 'queued'), 1, 'its history shows it once');
select is((select count(*)::int from public.payment_events where provider_event_id in ('evt_1', 'evt_1b')), 2, 'each webhook is saved once');

select pg_temp.login('server');
select is(public.confirm_payment('razorpay', 'rzp_1', 'pay_1_again', 300), 'extra_payment', 'a second real payment is caught');
select is(public.confirm_payment('razorpay', 'rzp_1', 'pay_1_again', 300), 'already_confirmed', 'and only once');
select public.transition_order((select late from o), 'expired');
select is(public.confirm_payment('razorpay', 'rzp_2', 'pay_2', 300), 'late_refund', 'a payment after expiry is refunded');
select is(public.confirm_payment('razorpay', 'rzp_2', 'pay_2', 300), 'already_confirmed', 'a late payment is refunded only once');
select is(public.confirm_payment('razorpay', 'rzp_3', 'pay_3', 100), 'amount_mismatch', 'a wrong amount does not count as paid');
select pg_temp.logout();
select is((select count(*)::int from public.payments where provider_payment_id = 'pay_1_again' and status = 'refund_due'), 1, 'the second payment is refunded');
select is((select refund_status::text from public.orders where id = (select normal from o)), 'none', 'the first payment still stands');
select is(pg_temp.stage((select late from o)), 'expired', 'a late payment does not bring the order back');
select is((select refund_status::text from public.orders where id = (select late from o)), 'requested', 'the late order shows a refund');
select is(pg_temp.stage((select wrong_amount from o)), 'awaiting_payment', 'a wrong amount never prints');
select results_eq($$ select amount_paise, status::text from public.payments where provider_order_id = 'rzp_3' $$, $$ values (100, 'refund_due') $$, 'exactly what arrived is refunded');
select is((select count(*)::int from public.print_jobs where order_id in (select late from o union select wrong_amount from o)), 0, 'neither has a print job');

-- Orders that must wait after payment.
update public.shops set online_approval = true where slug = 'tap-shop-a';
select private.confirm_payment('razorpay', 'rzp_4', 'pay_4', 300, null, null);
update public.shops set online_approval = false where slug = 'tap-shop-a';
alter table public.orders disable trigger keep_locked_order;
update public.orders set margin_code = false where id = (select no_code from o);
alter table public.orders enable trigger keep_locked_order;
select private.confirm_payment('razorpay', 'rzp_5', 'pay_5', 300, null, null);
select is(pg_temp.stage((select review from o)), 'awaiting_approval', 'a shop that reviews online orders gets to review');
select is((select expires_at from public.orders where id = (select review from o)), null, 'a paid order under review does not expire');
select is(pg_temp.stage((select no_code from o)), 'scheduled', 'without the margin code, a paid order waits for the customer');
select is((select count(*)::int from public.print_jobs where order_id in (select review from o union select no_code from o)), 0, 'waiting orders have no print job');

select * from finish();
rollback;
