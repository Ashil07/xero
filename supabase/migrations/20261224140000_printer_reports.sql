-- The shop's PC reports every printer Windows has: what it can do, and why it cannot be used.
-- The shopkeeper then decides what each printer handles (can_bw, can_colour, can_double_sided, enabled).
-- Pairing needs no change here: its code is hashed into devices.pairing_code_hash, which already exists.

alter table public.printers
  -- What Windows says the printer can do. Only the PC sets these, through report_printers.
  add column windows_colour boolean not null default false,
  add column windows_double_sided boolean not null default false,
  -- Why it cannot print, or null if it is ready. The codes are PRINTER_PROBLEMS in packages/shared/src/printers.ts.
  add column problem text check (problem in (
    'not_paper', 'fax', 'no_a4', 'missing', 'offline', 'paused', 'no_paper', 'paper_jam', 'door_open', 'no_toner', 'error'
  )),
  -- A pretend printer on a developer's PC. The installed program can never report one.
  add column test_only boolean not null default false,
  -- When the PC last reported this printer.
  add column checked_at timestamptz,
  -- A file printer, a fax or a printer without A4 can never be switched on.
  add constraint lasting_problem_is_off check (not (enabled and coalesce(problem in ('not_paper', 'fax', 'no_a4'), false)));

-- The PC sends its whole list each time. p_printers is a JSON array of
-- {"name": text, "colour": bool, "double_sided": bool, "problem": text or null, "test_only": bool}.
-- New printers are added switched off. Printers no longer in the list are marked missing, not deleted,
-- because old print jobs point to them. Returns how many printers were reported.
create function private.report_printers(p_printers jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  me public.devices;
  item jsonb;
  names text[] := '{}';
begin
  select * into me from public.devices where id = (select private.my_device());
  if not found then
    raise exception 'device not found' using errcode = 'no_data_found';
  end if;
  if jsonb_typeof(p_printers) is distinct from 'array' or jsonb_array_length(p_printers) > 50 then
    raise exception 'send a list of up to 50 printers' using errcode = 'invalid_parameter_value';
  end if;

  for item in select * from jsonb_array_elements(p_printers) loop
    if jsonb_typeof(item->'name') is distinct from 'string' or length(item->>'name') not between 1 and 200
      or jsonb_typeof(item->'colour') is distinct from 'boolean'
      or jsonb_typeof(item->'double_sided') is distinct from 'boolean'
      or jsonb_typeof(item->'test_only') is distinct from 'boolean'
      or jsonb_typeof(item->'problem') not in ('string', 'null') then
      raise exception 'a printer in the list is not valid' using errcode = 'invalid_parameter_value';
    end if;
    if item->>'name' = any(names) then
      raise exception 'a printer is listed twice' using errcode = 'invalid_parameter_value';
    end if;
    names := names || (item->>'name');

    -- A new printer starts switched off and waits for the shopkeeper, so no order goes to a printer nobody chose.
    insert into public.printers as p (shop_id, device_id, windows_name, enabled, windows_colour, windows_double_sided, problem, test_only, checked_at)
    values (me.shop_id, me.id, item->>'name', false, (item->>'colour')::boolean, (item->>'double_sided')::boolean,
      item->>'problem', (item->>'test_only')::boolean, now())
    on conflict (device_id, windows_name) do update set
      windows_colour = excluded.windows_colour,
      windows_double_sided = excluded.windows_double_sided,
      problem = excluded.problem,
      test_only = excluded.test_only,
      checked_at = excluded.checked_at,
      -- If a printer turns out to be one that can never print, switch it off.
      enabled = p.enabled and not coalesce(excluded.problem in ('not_paper', 'fax', 'no_a4'), false);
  end loop;

  update public.printers set problem = 'missing', checked_at = now()
    where device_id = me.id and not (windows_name = any(names));

  return cardinality(names);
end $$;

create function public.report_printers(p_printers jsonb) returns integer
language sql security invoker set search_path = '' as $$
  select private.report_printers(p_printers)
$$;

revoke execute on function public.report_printers, private.report_printers from public, anon;
grant execute on function public.report_printers, private.report_printers to authenticated;
