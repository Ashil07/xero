begin;
\ir fixtures/shops.psql
select no_plan();

create temp table o as select pg_temp.new_order('cash') as mine, pg_temp.new_order('cash') as other, pg_temp.new_order('cash') as old;
update public.orders set expires_at = now() - interval '1 minute' where id = (select old from o);
insert into public.order_files (order_id, storage_path, mime_type, page_count) select mine, 'tap/second', 'application/pdf', 2 from o;
grant select on o to authenticated, service_role;

create function pg_temp.save(o uuid, files text[], total int default 500, sheets int default 3, colour int[] default '{2}') returns setof text
language sql as $$
  select public.save_print_plan(o, files, 'tap/new-pdf', repeat('b', 64), '{"copies": 1}', true, false, sheets, colour, total)
$$;

select pg_temp.login('a1');
select throws_ok($$ select pg_temp.save((select mine from o), array['tap/second']) $$, '42501', null, 'a shopkeeper cannot set a price');
select pg_temp.login('server');
select throws_ok($$ select pg_temp.save((select old from o), array['tap/' || (select old from o)]) $$, '23514', null, 'a timed out order cannot be saved');
select throws_ok($$ select pg_temp.save((select mine from o), array['tap/second', 'tap/' || (select other from o)]) $$, 'P0002', null, 'a file of another order is refused');
select throws_ok($$ select pg_temp.save((select mine from o), '{}') $$, '22023', null, 'an order needs a file');
select throws_ok($$ select pg_temp.save((select mine from o), array['tap/second'], colour => '{4}') $$, '22023', null, 'colour sheets must be in the order');
select is((select total_paise from public.orders where id = (select mine from o)), 100, 'a refused plan changes nothing');

select set_eq($$ select pg_temp.save((select mine from o), array['tap/second']) $$,
  $$ select unnest(array['tap/ready/' || mine, 'tap/' || mine]) from o $$, 'the old PDF and the file that was left out can be deleted');
select results_eq($$ select total_paise, sheet_count, colour_sheets, double_sided, margin_code from public.orders where id = (select mine from o) $$,
  $$ values (500, 3, '{2}'::int[], true, false) $$, 'the price and settings are saved');
select results_eq($$ select storage_path, print_ready_path from public.order_files where order_id = (select mine from o) and deleted_at is null $$,
  $$ values ('tap/second', 'tap/new-pdf') $$, 'only the chosen file is left, with the new PDF');

-- Without a PDF the order cannot go ahead.
update public.order_files set print_ready_path = null, sha256 = null where storage_path = 'tap/second';
select throws_ok($$ select public.transition_order((select mine from o), 'awaiting_approval') $$, '23514', 'order has no print-ready file', 'an order needs its PDF');
select lives_ok($$ select pg_temp.save((select mine from o), array['tap/second'], 700) $$, 'the plan can be saved again before payment');
select is(public.transition_order((select mine from o), 'awaiting_approval')::text, 'awaiting_approval', 'with its PDF the order goes ahead');
select throws_ok($$ select pg_temp.save((select mine from o), array['tap/second'], 1) $$, '23514', null, 'a locked order cannot get a new price');
select is((select total_paise from public.orders where id = (select mine from o)), 700, 'the locked price stays');

select pg_temp.logout();
select * from finish();
rollback;
