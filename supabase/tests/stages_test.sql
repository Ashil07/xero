begin;
\ir fixtures/shops.psql
select no_plan();

-- Try every possible move, as each kind of caller. Only the moves in the guide may work.
create temp table expected (old_stage public.order_stage, new_stage public.order_stage, actors text[]);
insert into expected values
  ('uploaded', 'awaiting_payment', '{system}'), ('uploaded', 'awaiting_approval', '{system}'), ('uploaded', 'expired', '{system}'),
  ('awaiting_payment', 'queued', '{payment}'), ('awaiting_payment', 'scheduled', '{payment}'),
  ('awaiting_payment', 'awaiting_approval', '{payment}'), ('awaiting_payment', 'expired', '{system}'),
  ('awaiting_approval', 'queued', '{member}'), ('awaiting_approval', 'scheduled', '{member}'),
  ('awaiting_approval', 'cancelled', '{member,system}'), ('awaiting_approval', 'expired', '{system}'),
  ('scheduled', 'queued', '{member}'), ('scheduled', 'cancelled', '{member,system}'), ('scheduled', 'expired', '{system}'),
  ('queued', 'printing', '{device}'), ('queued', 'cancelled', '{member,system}'),
  ('printing', 'printed', '{device}'), ('printing', 'failed', '{device}'), ('printing', 'unsure', '{device}'),
  ('printed', 'collected', '{member}'), ('printed', 'queued', '{member}'), ('printed', 'expired', '{system}'),
  ('failed', 'queued', '{member}'), ('failed', 'cancelled', '{member,system}'),
  ('unsure', 'printed', '{member}'), ('unsure', 'queued', '{member}');

create function pg_temp.moves_that_work() returns table (old_stage public.order_stage, new_stage public.order_stage, actor text)
language plpgsql as $$
declare
  is_cash boolean;
  is_paid boolean;
begin
  foreach old_stage in array enum_range(null::public.order_stage) loop
    foreach new_stage in array enum_range(null::public.order_stage) loop
      foreach actor in array array['member', 'system', 'payment', 'device'] loop
        -- Give each move the payment details it needs, so only the stage rule can refuse it.
        is_cash := new_stage = 'awaiting_approval' and old_stage = 'uploaded' or old_stage = 'awaiting_approval' and new_stage = 'expired';
        is_paid := old_stage <> 'uploaded' and not is_cash;
        begin
          perform private.move_order(
            pg_temp.order_in(old_stage, is_paid, case when is_cash then 'cash' else 'online' end::public.payment_method),
            new_stage, actor, null, null);
          return next;
        exception when check_violation then null;
        end;
      end loop;
    end loop;
  end loop;
end $$;

select set_eq('select * from pg_temp.moves_that_work()', 'select old_stage, new_stage, unnest(actors) from expected',
  'exactly the moves in the guide work, and only for the right caller');

-- Through the real entry point.
create temp table o as select pg_temp.order_in('awaiting_payment', false) as unpaid, pg_temp.new_order('cash') as cash,
  pg_temp.order_in('awaiting_approval') as paid_review, pg_temp.order_in('queued') as queued, pg_temp.order_in('scheduled') as scheduled,
  pg_temp.new_order('online') as wrong_method;
grant select on o to authenticated, service_role;

select pg_temp.login('a1');
select throws_ok($$ select public.transition_order((select unpaid from o), 'queued') $$, '23514', null, 'a shopkeeper cannot queue an unpaid online order');
select throws_ok($$ select public.transition_order((select cash from o), 'queued') $$, '23514', null, 'a shopkeeper cannot skip a stage');
select pg_temp.login('server');
select throws_ok($$ select public.transition_order((select unpaid from o), 'queued') $$, '23514', null, 'the server cannot queue without confirm_payment');
select throws_ok($$ select public.transition_order((select wrong_method from o), 'awaiting_approval') $$, '23514', null, 'an online order cannot wait for cash');
select throws_ok($$ select public.transition_order((select paid_review from o), 'expired') $$, '23514', null, 'a paid order cannot expire while waiting for approval');
select is(public.transition_order((select cash from o), 'awaiting_approval')::text, 'awaiting_approval', 'the server can submit a cash order');
select pg_temp.logout();
select is((select expires_at from public.orders where id = (select cash from o)), now() + interval '15 minutes', 'an unpaid cash order expires after 15 minutes');

-- The price is locked now.
select pg_temp.login('server');
select throws_ok($$ update public.orders set total_paise = 1 where id = (select cash from o) $$, '23514', null, 'a locked price cannot change');
select throws_ok($$ update public.orders set settings = '{"copies": 9}' where id = (select cash from o) $$, '23514', null, 'locked settings cannot change');
select throws_ok($$ insert into public.order_files (order_id, storage_path, mime_type) select cash, 'tap/swap', 'application/pdf' from o $$, '23514', null, 'a file cannot be added after locking');
select throws_ok($$ update public.order_files set page_count = 9 where order_id = (select cash from o) $$, '23514', null, 'a locked file cannot change');
select lives_ok($$ update public.order_files set deleted_at = now() where order_id = (select wrong_method from o) $$, 'a file can always be marked as deleted');
select throws_ok($$ select public.transition_order((select wrong_method from o), 'awaiting_payment') $$, '23514', null, 'an order without a file cannot go ahead');

-- Staff approve cash, which records the payment and creates the print job.
select pg_temp.login('a2');
select is(public.transition_order((select cash from o), 'queued', 'cash taken')::text, 'queued', 'staff can approve a cash order');
select pg_temp.logout();
select results_eq($$ select provider, amount_paise, status::text from public.payments where order_id = (select cash from o) $$,
  $$ values ('cash', 100, 'paid') $$, 'approving cash records the payment');
select is((select count(*)::int from public.print_jobs where order_id = (select cash from o)), 1, 'approving creates one print job');
select results_eq($$ select new_stage::text, actor_kind, actor_id, reason from public.order_events where order_id = (select cash from o) order by id $$,
  $$ values ('awaiting_approval', 'system', null::uuid, null::text), ('queued', 'member', '00000000-0000-0000-0000-0000000000a2'::uuid, 'cash taken') $$,
  'every change saves who made it');

-- Cancelling a paid order starts a refund, also for staff.
select pg_temp.login('a2');
select is(public.transition_order((select cash from o), 'cancelled')::text, 'cancelled', 'staff can cancel a paid order');
select pg_temp.logout();
select is((select refund_status::text from public.orders where id = (select cash from o)), 'requested', 'cancelling a paid order starts a refund');
select is((select status::text from public.payments where order_id = (select cash from o)), 'refund_due', 'the payment is marked for refund');
select is((select stage::text from public.print_jobs where order_id = (select cash from o)), 'cancelled', 'its print job is cancelled');
select pg_temp.login('server');
select public.transition_order((select scheduled from o), 'expired');
select pg_temp.logout();
select is((select refund_status::text from public.orders where id = (select scheduled from o)), 'requested', 'paid but never printed is refunded');

-- Codes.
select is((select count(*)::int from public.orders where pickup_code !~ '^[A-HJ-NP-Z2-9]{4}$'), 0, 'pickup codes have 4 clear characters');
select is((select count(*)::int from public.orders where length(status_token) <> 64), 0, 'private links use a long random token');

select * from finish();
rollback;
