begin;
\ir fixtures/shops.psql
select no_plan();

-- A PC removed while printing: its jobs become unsure, never printed again by themselves.
create function pg_temp.queued() returns uuid language plpgsql as $$
declare
  new_id uuid := pg_temp.new_order('cash', 2);
begin
  perform private.move_order(new_id, 'awaiting_approval', 'system', null, null);
  perform private.move_order(new_id, 'queued', 'member', null, null);
  return new_id;
end $$;
create temp table o (name text primary key, id uuid);
insert into o values ('printing', pg_temp.queued()), ('waiting', pg_temp.queued());

-- PC A starts the first order.
select pg_temp.login('a3');
select public.start_print_job('a1000000-0000-0000-0000-000000000000');
select pg_temp.logout();
select is(pg_temp.stage((select id from o where name = 'printing')), 'printing', 'PC A is printing the first order');

-- Our server cannot stop a PC that is still paired.
select pg_temp.login('server');
select throws_ok($$ select public.stop_removed_pc('ad000000-0000-0000-0000-000000000000') $$, '23514', null, 'a PC must be removed first');
select pg_temp.logout();

-- The owner removes PC A.
update public.devices set revoked_at = now() where name = 'PC A';
select pg_temp.login('a1');
select throws_ok($$ select public.stop_removed_pc('ad000000-0000-0000-0000-000000000000') $$, '42501', null, 'a shop member cannot call it');
select pg_temp.login('server');
select is(public.stop_removed_pc('ad000000-0000-0000-0000-000000000000'), 1, 'our server stops the job the removed PC was printing');
select is(public.stop_removed_pc('ad000000-0000-0000-0000-000000000000'), 0, 'calling it again changes nothing');
select pg_temp.logout();

select is(pg_temp.stage((select id from o where name = 'printing')), 'unsure', 'the order is unsure, so the shopkeeper checks the paper');
select is((select stage::text from public.print_jobs where order_id = (select id from o where name = 'printing')), 'unsure', 'and so is its job');
select is((select attempts from public.print_jobs where order_id = (select id from o where name = 'printing')), 1, 'it was sent once');
select is((select reason from public.order_events where order_id = (select id from o where name = 'printing') order by id desc limit 1),
  'The PC was removed while printing', 'the reason is saved');
select is(pg_temp.stage((select id from o where name = 'waiting')), 'queued', 'an order still waiting is not touched');

select * from finish();
rollback;
