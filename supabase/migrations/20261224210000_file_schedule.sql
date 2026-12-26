-- Deletes customers' files when the guide says, and ends orders that were never finished: every 15 minutes.
-- Calls /api/cron/files through private.call_server, which needs app_url and cron_secret in Supabase Vault
-- (see 20261224160000_payment_schedule.sql). The route is safe to run twice.
select cron.schedule('delete-files', '*/15 * * * *', $$ select private.call_server('/api/cron/files') $$);
