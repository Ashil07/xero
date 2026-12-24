-- A job is given a printer when its order is queued. If that printer's PC is offline then, or goes offline,
-- or the printer is switched off or its PC removed, the job used to wait for it for ever.
-- Now another suitable printer may take it, but only a job that was never sent to any printer
-- (still queued, attempts 0). A job that is printing, unsure, or queued again for a reprint never moves.
-- Taking a job still goes through start_print_job, which marks it printing in one step, so it prints once.

-- True if a printer cannot print at the moment: missing, switched off, or its PC removed or silent for 3 minutes.
create function private.printer_unusable(p_printer_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select not p.enabled or d.revoked_at is not null or coalesce(d.last_seen_at <= now() - interval '3 minutes', true)
    from public.printers p join public.devices d on d.id = p.device_id
    where p.id = p_printer_id
  ), true)
$$;

-- The queued jobs one printer may take, oldest first: its own, ones with no printer yet, and ones
-- never sent to a printer whose printer cannot print now. The last two only if this printer suits them.
create function private.jobs_for_printer(p_printer public.printers, p_limit integer) returns setof public.print_jobs
language sql stable security definer set search_path = '' as $$
  select j.* from public.print_jobs j
  where j.shop_id = p_printer.shop_id and j.stage = 'queued'
    and (j.printer_id = p_printer.id or (
      (case when j.needs_colour then p_printer.can_colour else p_printer.can_bw end)
      and (p_printer.can_double_sided or not j.needs_double_sided)
      and (j.printer_id is null or (j.attempts = 0 and private.printer_unusable(j.printer_id)))
    ))
  order by j.queued_at, j.id
  limit p_limit
$$;

-- Same as before, except that it looks for work with jobs_for_printer.
create or replace function private.start_print_job(p_printer_id uuid) returns setof public.print_jobs
language plpgsql security definer set search_path = '' as $$
declare
  printer public.printers;
  candidate public.print_jobs;
  job public.print_jobs;
  order_stage public.order_stage;
begin
  -- Holding the printer row stops two requests from starting two jobs on it.
  select * into printer from public.printers
    where id = p_printer_id and device_id = (select private.my_device()) for update;
  if not found then
    raise exception 'printer not found' using errcode = 'no_data_found';
  end if;
  if not printer.enabled or printer.paused or printer.busy_until > now()
    or exists (select 1 from public.print_jobs where printer_id = printer.id and stage = 'printing') then
    return;
  end if;

  loop
    select * into candidate from private.jobs_for_printer(printer, 1);
    if not found then
      return;
    end if;

    select stage into order_stage from public.orders where id = candidate.order_id for update;
    -- Another printer may have taken it, or someone cancelled it, while we waited. Then look again.
    -- The checks are repeated here, after the wait, so a job that has been sent to a printer is never moved.
    update public.print_jobs j set stage = 'printing', printer_id = printer.id, attempts = j.attempts + 1,
        started_at = now(), finished_at = null
      where j.id = candidate.id and j.stage = 'queued'
        and (j.printer_id is not distinct from candidate.printer_id)
        and (j.printer_id = printer.id or j.printer_id is null or j.attempts = 0)
      returning * into job;
    if found then
      if order_stage = 'queued' then
        perform private.move_order(job.order_id, 'printing', 'device', printer.device_id, null);
      end if;
      return next job;
      return;
    end if;
  end loop;
end $$;

-- What the PC downloads early: the next jobs this printer would take, in order.
create function private.next_print_jobs(p_printer_id uuid, p_limit integer) returns setof public.print_jobs
language plpgsql stable security definer set search_path = '' as $$
declare
  printer public.printers;
begin
  select * into printer from public.printers where id = p_printer_id and device_id = (select private.my_device());
  if not found then
    raise exception 'printer not found' using errcode = 'no_data_found';
  end if;
  return query select * from private.jobs_for_printer(printer, least(greatest(coalesce(p_limit, 3), 1), 10));
end $$;

create function public.next_print_jobs(p_printer_id uuid, p_limit integer default 3) returns setof public.print_jobs
language sql stable security invoker set search_path = '' as $$
  select * from private.next_print_jobs(p_printer_id, p_limit)
$$;

-- True if the PC asking may download this job's file: it is printing on one of its printers, or one of
-- its switched-on printers may take it next by the rule above. Used by our server before it makes a download link.
create function private.pc_may_download(p_job_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.print_jobs j join public.printers p on p.id = j.printer_id
    where j.id = p_job_id and j.stage = 'printing' and p.device_id = (select private.my_device())
  ) or exists (
    select 1 from public.printers p
    where p.device_id = (select private.my_device()) and p.enabled
      and exists (select 1 from private.jobs_for_printer(p, 1000) x where x.id = p_job_id)
  )
$$;

create function public.pc_may_download(p_job_id uuid) returns boolean
language sql stable security invoker set search_path = '' as $$
  select private.pc_may_download(p_job_id)
$$;

-- jobs_for_printer trusts the printer it is given and skips row rules, so nobody may call it directly.
-- Only the functions above use it. next_print_jobs checks the printer belongs to the PC asking.
revoke execute on function private.printer_unusable, private.jobs_for_printer, private.next_print_jobs, public.next_print_jobs,
  private.pc_may_download, public.pc_may_download
  from public, anon, authenticated;
grant execute on function private.next_print_jobs, public.next_print_jobs, private.pc_may_download, public.pc_may_download
  to authenticated;
