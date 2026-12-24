-- Saves an order's price, settings and print-ready PDF together. If they were saved one by one, two
-- requests at the same moment could join the price of one page to a PDF with 200.
-- Returns the stored files that the order no longer needs, so the server can delete them.

create function private.save_print_plan(
  p_order_id uuid, p_files text[], p_print_ready_path text, p_sha256 text, p_settings jsonb, p_double_sided boolean,
  p_margin_code boolean, p_sheet_count integer, p_colour_sheets integer[], p_total_paise integer
) returns setof text
language plpgsql security definer set search_path = '' as $$
begin
  if p_print_ready_path is null or p_sha256 is null or p_settings is null or p_double_sided is null or p_margin_code is null
    or p_sheet_count is null or p_colour_sheets is null or p_total_paise is null or coalesce(cardinality(p_files), 0) = 0
    or exists (select 1 from unnest(p_colour_sheets) s where s is null or s < 1 or s > p_sheet_count) then
    raise exception 'print plan is not complete' using errcode = 'invalid_parameter_value';
  end if;

  perform 1 from public.orders where id = p_order_id and stage = 'uploaded' and expires_at > now() for update;
  if not found then
    raise exception 'order is locked: make a new order instead' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.order_files where order_id = p_order_id and deleted_at is null and storage_path = any (p_files))
    <> cardinality(p_files) then
    raise exception 'file not found' using errcode = 'no_data_found';
  end if;

  return query
    select print_ready_path from public.order_files where order_id = p_order_id and print_ready_path is not null
    union all
    select storage_path from public.order_files
      where order_id = p_order_id and deleted_at is null and storage_path <> all (p_files);

  update public.order_files set deleted_at = now()
    where order_id = p_order_id and deleted_at is null and storage_path <> all (p_files);
  update public.order_files set print_ready_path = null, sha256 = null
    where order_id = p_order_id and print_ready_path is not null;
  -- One PDF for the whole order, kept with its first file.
  update public.order_files set print_ready_path = p_print_ready_path, sha256 = p_sha256
    where order_id = p_order_id and storage_path = p_files[1];
  update public.orders set settings = p_settings, double_sided = p_double_sided, margin_code = p_margin_code,
    sheet_count = p_sheet_count, colour_sheets = p_colour_sheets, total_paise = p_total_paise
    where id = p_order_id;
end $$;

create function public.save_print_plan(
  p_order_id uuid, p_files text[], p_print_ready_path text, p_sha256 text, p_settings jsonb, p_double_sided boolean,
  p_margin_code boolean, p_sheet_count integer, p_colour_sheets integer[], p_total_paise integer
) returns setof text language sql security invoker set search_path = '' as $$
  select private.save_print_plan(p_order_id, p_files, p_print_ready_path, p_sha256, p_settings, p_double_sided,
    p_margin_code, p_sheet_count, p_colour_sheets, p_total_paise)
$$;

revoke execute on function public.save_print_plan, private.save_print_plan from public, anon, authenticated;
grant execute on function public.save_print_plan, private.save_print_plan to service_role;

-- Nobody pays for, or approves, an order that has nothing ready to print.
create function private.need_print_ready() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.order_files
    where order_id = new.id and deleted_at is null and print_ready_path is not null and sha256 is not null
  ) then
    raise exception 'order has no print-ready file' using errcode = 'check_violation';
  end if;
  return new;
end $$;
revoke execute on function private.need_print_ready from public, anon, authenticated;

create trigger need_print_ready before update on public.orders
  for each row when (old.stage = 'uploaded' and new.stage in ('awaiting_payment', 'awaiting_approval'))
  execute function private.need_print_ready();

-- The print-ready PDF can be a little larger than the customer's files. Those stay limited to 25 MB by the server.
update storage.buckets set file_size_limit = 52428800 where id = 'order-files';
