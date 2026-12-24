begin;
\ir fixtures/shops.psql
select no_plan();

-- Every table has row rules on, including ones added later.
select is_empty(
  $$ select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity $$,
  'every table has row-level security');
select is_empty(
  $$ select table_name, privilege_type from information_schema.role_table_grants where table_schema = 'public' and grantee = 'anon' $$,
  'customers have no direct access to any table');
select is_empty(
  $$ select p.proname from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
     and has_function_privilege('anon', p.oid, 'execute') $$,
  'customers cannot call any of our functions');
select is_empty(
  $$ select p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef $$,
  'no function in the public API skips row rules by itself');
select is((select public from storage.buckets where id = 'order-files'), false, 'the file bucket is private');
select is_empty(
  $$ select policyname from pg_policies where schemaname = 'storage' and tablename = 'objects' $$,
  'only the server can reach stored files');

create temp table o as select pg_temp.new_order('cash') as a, pg_temp.new_order('cash', shop => 'b') as b;
grant select on o to authenticated;
select private.move_order(a, 'awaiting_approval', 'system', null, null) from o;
select private.move_order(b, 'awaiting_approval', 'system', null, null) from o;
insert into public.shop_payment_accounts (shop_id, provider, key_id_encrypted, key_secret_encrypted, webhook_secret_encrypted)
  values ('a0000000-0000-0000-0000-000000000000', 'razorpay', 'x', 'x', 'x');

-- The owner of shop A and shop B's data.
select pg_temp.login('a1');
select results_eq('select id from public.shops', $$ values ('a0000000-0000-0000-0000-000000000000'::uuid) $$, 'an owner sees only their shop');
select results_eq('select id from public.orders', 'select a from o', 'an owner sees only their orders');
select results_eq('select order_id from public.order_files', 'select a from o', 'an owner sees only their files');
select results_eq('select distinct order_id from public.order_events', 'select a from o', 'an owner sees only their order history');
select is((select count(*)::int from public.devices), 1, 'an owner sees only their devices');
select is((select count(*)::int from public.printers), 2, 'an owner sees only their printers');
select is((select count(*)::int from public.rates), 1, 'an owner sees only their rates');
select is((select count(*)::int from public.shop_members), 2, 'an owner sees only their members');
select throws_ok($$ select public.transition_order((select b from o), 'cancelled') $$, 'P0002', 'order not found', 'an owner cannot move another shop''s order');
select throws_ok($$ select public.transition_order(gen_random_uuid(), 'cancelled') $$, 'P0002', 'order not found', 'a missing order gives the same answer');
update public.shops set name = 'Hacked';
update public.rates set price_paise = 1;
update public.printers set enabled = false;
select throws_ok($$ insert into public.rates values ('b0000000-0000-0000-0000-000000000000', 'colour', 'single', 1) $$, '42501', null, 'an owner cannot add another shop''s rates');
select throws_ok('select status_token from public.orders', '42501', null, 'the customer''s private link is hidden from the shop');
select throws_ok('select pairing_code_hash from public.devices', '42501', null, 'the pairing code is hidden');
select throws_ok('select * from public.shop_payment_accounts', '42501', null, 'payment keys are hidden even from the owner');
select throws_ok('select * from public.payment_events', '42501', null, 'raw payment events are hidden');
select throws_ok($$ update public.orders set stage = 'collected' $$, '42501', null, 'nobody can set a stage directly');
select throws_ok($$ update public.orders set total_paise = 1 $$, '42501', null, 'nobody can change a price directly');
select throws_ok($$ update public.shops set slug = 'new-slug' $$, '42501', null, 'the QR address cannot change');
select throws_ok($$ insert into public.shop_members values ('b0000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-0000000000a1', 'owner') $$, '42501', null, 'nobody can add themselves to a shop');
select throws_ok($$ select public.confirm_payment('razorpay', 'x', 'y', 1) $$, '42501', null, 'a shop cannot confirm a payment');
select throws_ok($$ select private.move_order((select a from o), 'queued', 'payment', null, null) $$, '42501', null, 'the unchecked function cannot be called');
select pg_temp.logout();
select results_eq('select name from public.shops where slug like ''tap-shop-%'' order by slug', $$ values ('Hacked'), ('Shop B') $$, 'an owner can rename only their own shop');
select results_eq($$ select price_paise from public.rates where shop_id in ('a0000000-0000-0000-0000-000000000000', 'b0000000-0000-0000-0000-000000000000') order by price_paise $$, $$ values (1), (300) $$, 'an owner can change only their own rates');
select is((select enabled from public.printers where windows_name = 'BW B'), true, 'an owner cannot turn off another shop''s printer');

-- Staff.
update public.rates set price_paise = 200 where price_paise = 1;
select pg_temp.login('a2');
update public.rates set price_paise = 5;
update public.shops set cash_paused = true;
delete from public.rates;
select throws_ok($$ insert into public.rates values ('a0000000-0000-0000-0000-000000000000', 'colour', 'single', 1) $$, '42501', null, 'staff cannot add rates');
update public.printers set paused = true where windows_name = 'BW A';
select pg_temp.logout();
select is((select price_paise from public.rates where shop_id::text like 'a%'), 200, 'staff cannot change or remove rates');
select is((select cash_paused from public.shops where slug = 'tap-shop-a'), false, 'staff cannot change shop settings');
select is((select paused from public.printers where windows_name = 'BW A'), true, 'staff can pause a printer');

-- The shop's PC.
select pg_temp.login('a3');
select results_eq('select id from public.orders', 'select a from o', 'a PC sees only its shop''s orders');
select is((select count(*)::int from public.payments), 0, 'a PC does not see payments');
select is((select count(*)::int from public.rates), 0, 'a PC does not see rates');
select throws_ok($$ select public.transition_order((select a from o), 'queued') $$, 'P0002', null, 'a PC cannot approve orders');
select throws_ok($$ select * from public.start_print_job('b1000000-0000-0000-0000-000000000000') $$, 'P0002', 'printer not found', 'a PC cannot use another shop''s printer');
select lives_ok($$ insert into public.printers (shop_id, device_id, windows_name) values ('a0000000-0000-0000-0000-000000000000', 'ad000000-0000-0000-0000-000000000000', 'New') $$, 'a PC can add its own printer');
select throws_ok($$ insert into public.printers (shop_id, device_id, windows_name) values ('b0000000-0000-0000-0000-000000000000', 'ad000000-0000-0000-0000-000000000000', 'Bad') $$, '42501', null, 'a PC cannot add a printer to another shop');
select lives_ok('select public.device_heartbeat()', 'a PC can send a sign of life');
select pg_temp.logout();
update public.devices set revoked_at = now() where name = 'PC A';
select pg_temp.login('a3');
select is((select count(*)::int from public.orders), 0, 'a cancelled PC sees nothing');
select throws_ok('select public.device_heartbeat()', 'P0002', null, 'a cancelled PC cannot send a sign of life');
select throws_ok($$ select * from public.start_print_job('a1000000-0000-0000-0000-000000000000') $$, 'P0002', null, 'a cancelled PC cannot print');
select pg_temp.logout();

-- A login with no shop, and nobody at all.
select pg_temp.login('b3');
select is((select count(*)::int from public.orders where id = (select a from o)), 0, 'another shop''s PC sees nothing here');
select pg_temp.login('anon');
select throws_ok('select id from public.shops', '42501', null, 'customers cannot read shops directly');
select throws_ok($$ select public.transition_order(gen_random_uuid(), 'queued') $$, '42501', null, 'customers cannot move orders');

-- Our own server cannot skip the functions either.
select pg_temp.login('server');
select throws_ok($$ update public.orders set stage = 'queued' $$, '42501', null, 'the server cannot set a stage directly');
select throws_ok($$ update public.payments set status = 'paid' $$, '42501', null, 'the server cannot mark a payment as paid directly');
select throws_ok($$ insert into public.orders (shop_id, stage) values ('a0000000-0000-0000-0000-000000000000', 'queued') $$, '42501', null, 'the server cannot create an order that skips payment');
select pg_temp.logout();

select * from finish();
rollback;
