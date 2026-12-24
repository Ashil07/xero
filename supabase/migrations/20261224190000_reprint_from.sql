-- Reprint from a page: when paper runs out or jams, the shopkeeper reprints only from the first sheet that
-- did not come out well. The guide asks to always offer this, because "printed" means Windows finished
-- the job, not that the paper surely came out.
--
-- It is the same move as a reprint (printed, failed or unsure to queued, by a shop member), and then
-- each job that goes back in the queue keeps only the sheets from p_from_sheet on. Whole sheets only, so the
-- front and back of one sheet are never split. A job with nothing left to reprint stays printed.
-- Without p_from_sheet it is a normal reprint of everything that goes back in the queue.

create function private.reprint_order(p_order_id uuid, p_from_sheet integer, p_reason text) returns public.order_stage
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
begin
  -- The same message for "not yours" and "does not exist", so nobody can probe for orders.
  select * into o from public.orders where id = p_order_id and shop_id in (select private.member_shops()) for update;
  if not found then
    raise exception 'order not found' using errcode = 'no_data_found';
  end if;
  if o.stage not in ('printed', 'failed', 'unsure') then
    raise exception 'only a printed, failed or unsure order can be printed again' using errcode = 'check_violation';
  end if;
  if p_from_sheet is not null and (p_from_sheet < 1 or p_from_sheet > o.sheet_count) then
    raise exception 'the order has sheets 1 to %', o.sheet_count using errcode = 'invalid_parameter_value';
  end if;

  -- Puts the jobs back in the queue and records who did it.
  perform private.move_order(p_order_id, 'queued', 'member', (select auth.uid()),
    coalesce(p_reason, case when p_from_sheet is null then 'reprint' else 'reprint from sheet ' || p_from_sheet end));

  if p_from_sheet is not null then
    -- Jobs with no sheet from there on are not printed again.
    update public.print_jobs set stage = 'printed', finished_at = coalesce(finished_at, now())
      where order_id = p_order_id and stage = 'queued' and not exists (select 1 from unnest(sheets) s where s >= p_from_sheet);
    update public.print_jobs set sheets = array(select s from unnest(sheets) s where s >= p_from_sheet order by s)
      where order_id = p_order_id and stage = 'queued';
    if not exists (select 1 from public.print_jobs where order_id = p_order_id and stage = 'queued') then
      raise exception 'nothing to print from sheet %', p_from_sheet using errcode = 'check_violation';
    end if;
  end if;
  return 'queued';
end $$;

create function public.reprint_order(p_order_id uuid, p_from_sheet integer default null, p_reason text default null)
returns public.order_stage language sql security invoker set search_path = '' as $$
  select private.reprint_order(p_order_id, p_from_sheet, p_reason)
$$;

revoke execute on function private.reprint_order, public.reprint_order from public, anon;
grant execute on function private.reprint_order, public.reprint_order to authenticated;
