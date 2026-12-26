-- When the owner removes a PC while it is printing, its job stayed "printing" for ever: the PC can no longer
-- report how it ended. Our server now calls this right after removing a PC. Each job that PC was printing
-- becomes "unsure", the same as after a crash, so the shopkeeper checks the paper. Nothing is printed again by itself.

create function private.stop_removed_pc(p_device_id uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  job record;
  stopped integer := 0;
  order_stage public.order_stage;
  next_stage public.order_stage;
begin
  if not private.is_server() then
    raise exception 'only our server can do this' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.devices where id = p_device_id and revoked_at is not null) then
    raise exception 'remove the PC first' using errcode = 'check_violation';
  end if;

  for job in
    select j.id, j.order_id from public.print_jobs j join public.printers p on p.id = j.printer_id
    where p.device_id = p_device_id and j.stage = 'printing'
    order by j.order_id
  loop
    -- The order first, then its jobs, like every other function, so nothing waits on anything for ever.
    select stage into order_stage from public.orders where id = job.order_id for update;
    update public.print_jobs set stage = 'unsure', finished_at = now() where id = job.id and stage = 'printing';
    if found then
      stopped := stopped + 1;
      if order_stage = 'printing' then
        select case
            when bool_or(stage = 'unsure') then 'unsure'
            when bool_or(stage = 'failed') then 'failed'
            when bool_and(stage in ('printed', 'cancelled')) then 'printed'
          end::public.order_stage
          into next_stage from public.print_jobs where order_id = job.order_id;
        if next_stage is not null then
          perform private.move_order(job.order_id, next_stage, 'device', p_device_id, 'The PC was removed while printing');
        end if;
      end if;
    end if;
  end loop;
  return stopped;
end $$;

create function public.stop_removed_pc(p_device_id uuid) returns integer
language sql security invoker set search_path = '' as $$
  select private.stop_removed_pc(p_device_id)
$$;

revoke execute on function private.stop_removed_pc, public.stop_removed_pc from public, anon, authenticated;
grant execute on function private.stop_removed_pc, public.stop_removed_pc to service_role;
