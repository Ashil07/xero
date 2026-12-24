begin;
\ir fixtures/shops.psql
select no_plan();

select results_eq($$ select schedule, active from cron.job where jobname = 'check-payments' $$, $$ values ('*/5 * * * *', true) $$, 'the payment check runs every 5 minutes');

delete from vault.secrets where name in ('app_url', 'cron_secret');
select is(private.call_server('/api/cron/payments'), null, 'without its secrets nothing is called');

select vault.create_secret('https://shop.test/', 'app_url');
select is(private.call_server('/api/cron/payments'), null, 'one secret is not enough');
select vault.create_secret('only-for-this-test', 'cron_secret');
create temp table sent as select private.call_server('/api/cron/payments') as id;
select results_eq(
  $$ select method::text, url, headers ->> 'authorization' from net.http_request_queue where id = (select id from sent) $$,
  $$ values ('POST', 'https://shop.test/api/cron/payments', 'Bearer only-for-this-test') $$, 'the server is called with the secret');

select vault.update_secret((select id from vault.secrets where name = 'app_url'), 'http://shop.test');
select throws_ok($$ select private.call_server('/x') $$, '22023', null, 'the secret never travels without https');

select pg_temp.login('a1');
select throws_ok($$ select private.call_server('/x') $$, '42501', null, 'a shopkeeper cannot call it');
select throws_ok($$ select * from vault.decrypted_secrets $$, '42501', null, 'or read the secrets');
select pg_temp.login('server');
select throws_ok($$ select private.call_server('/x') $$, '42501', null, 'the server cannot call it either');
select pg_temp.logout();

select * from finish();
rollback;
