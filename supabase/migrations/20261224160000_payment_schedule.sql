-- Calls our server every 5 minutes, so a payment is found even if its webhook never came.
--
-- The database needs two secrets in Supabase Vault: app_url, such as https://example.com, and
-- cron_secret, the same as CRON_SECRET on the server. Without them nothing is called.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Calls one of our scheduled routes. Returns the request's number, or null if the secrets are not set.
create function private.call_server(p_path text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  app_url text;
  cron_secret text;
begin
  select decrypted_secret into app_url from vault.decrypted_secrets where name = 'app_url';
  select decrypted_secret into cron_secret from vault.decrypted_secrets where name = 'cron_secret';
  if app_url is null or cron_secret is null then
    return null;
  end if;
  -- The secret must not travel unprotected. host.docker.internal is this computer, for local tests.
  if app_url !~ '^(https://|http://host\.docker\.internal(:|/|$))' then
    raise exception 'app_url must start with https://' using errcode = 'invalid_parameter_value';
  end if;
  return net.http_post(
    url := rtrim(app_url, '/') || p_path,
    headers := jsonb_build_object('content-type', 'application/json', 'authorization', 'Bearer ' || cron_secret),
    timeout_milliseconds := 60000
  );
end $$;

-- Only the schedule calls it.
revoke execute on function private.call_server from public, anon, authenticated, service_role;

select cron.schedule('check-payments', '*/5 * * * *', $$ select private.call_server('/api/cron/payments') $$);
