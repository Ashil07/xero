begin;
select plan(2);
select is((select schedule from cron.job where jobname = 'delete-files'), '*/15 * * * *', 'files are checked every 15 minutes');
select is((select command from cron.job where jobname = 'delete-files'), $$ select private.call_server('/api/cron/files') $$,
  'through our server''s files route');
select * from finish();
rollback;
