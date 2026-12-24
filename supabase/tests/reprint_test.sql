begin;
\ir fixtures/shops.psql
select no_plan();

-- Reprint from a page. Shop A: owner a1, staff a2, PC A (a3) with "BW A" and "Colour A".
create function pg_temp.queued(sheets int default 1, colour int[] default '{}', mode public.mixed_file_mode default 'colour_printer')
returns uuid language plpgsql as $$
declare
  new_id uuid := pg_temp.new_order('cash', sheets, colour, mode => mode);
begin
  perform private.move_order(new_id, 'awaiting_approval', 'system', null, null);
  perform private.move_order(new_id, 'queued', 'member', null, null);
  return new_id;
end $$;
-- Prints every waiting job of the shop on PC A, with the given result.
create function pg_temp.print_all(result public.job_stage default 'printed') returns void language plpgsql as $$
declare
  job uuid;
begin
  perform pg_temp.login('a3');
  loop
    select id into job from public.start_print_job('a1000000-0000-0000-0000-000000000000');
    if job is null then
      select id into job from public.start_print_job('a2000000-0000-0000-0000-000000000000');
    end if;
    exit when job is null;
    perform public.finish_print_job(job, result);
  end loop;
  perform pg_temp.logout();
end $$;
create function pg_temp.jobs(o uuid) returns table (stage text, sheets int[], attempts int) language sql as $$
  select j.stage::text, j.sheets, j.attempts from public.print_jobs j where j.order_id = o order by j.sheets[1]
$$;
create temp table o (name text primary key, id uuid);
grant select on o to authenticated;
create function pg_temp.o(n text) returns uuid language sql as $$ select id from o where name = n $$;

-- 1. Paper ran out after sheet 2 of 4: staff reprint from sheet 3.
insert into o values ('four', pg_temp.queued(4));
select pg_temp.print_all();
select pg_temp.login('a2');
select is(public.reprint_order(pg_temp.o('four'), 3)::text, 'queued', 'staff can reprint from a sheet');
select pg_temp.logout();
select results_eq($$ select * from pg_temp.jobs(pg_temp.o('four')) $$, $$ values ('queued', '{3,4}'::int[], 1) $$,
  'only the sheets from there on go back in the queue');
create temp table started as select * from public.print_jobs limit 0;
grant select, insert on started to authenticated;
select pg_temp.login('a3');
insert into started select * from public.start_print_job('a1000000-0000-0000-0000-000000000000');
select is((select sheets from started), '{3,4}'::int[], 'the PC gets only those sheets');
select public.finish_print_job((select id from started), 'printed');
select pg_temp.logout();
select is((select attempts from public.print_jobs where order_id = pg_temp.o('four')), 2, 'it is the job''s second time at the printer');
select pg_temp.print_all();
select is(pg_temp.stage(pg_temp.o('four')), 'printed', 'the order is printed again');
select is((select reason from public.order_events where order_id = pg_temp.o('four') and new_stage = 'queued' order by id desc limit 1),
  'reprint from sheet 3', 'the reprint is recorded with the sheet');

-- 2. A split order: only the part with sheets from there on prints again.
insert into o values ('split', pg_temp.queued(4, '{2}', 'split'));
select pg_temp.print_all();
select pg_temp.login('a1');
select public.reprint_order(pg_temp.o('split'), 3);
select pg_temp.logout();
select results_eq($$ select * from pg_temp.jobs(pg_temp.o('split')) $$, $$ values ('printed', '{2}'::int[], 1), ('queued', '{3,4}'::int[], 1) $$,
  'the colour part before that sheet stays printed');
select pg_temp.print_all();

-- 3. Without a sheet it is a normal reprint of everything.
select pg_temp.login('a2');
select public.reprint_order(pg_temp.o('split'));
select pg_temp.logout();
select results_eq($$ select stage, sheets from pg_temp.jobs(pg_temp.o('split')) $$, $$ values ('queued', '{2}'::int[]), ('queued', '{3,4}'::int[]) $$,
  'a reprint without a sheet sends every printed part again');
select pg_temp.print_all();

-- 4. A failed order where only sheets before the given one were in the failed part: nothing changes.
insert into o values ('failed', pg_temp.queued(4, '{2}', 'split'));
select pg_temp.login('a3');
select public.finish_print_job((select id from public.start_print_job('a2000000-0000-0000-0000-000000000000')), 'failed', 'jam');
select public.finish_print_job((select id from public.start_print_job('a1000000-0000-0000-0000-000000000000')), 'printed');
select pg_temp.login('a2');
select throws_ok($$ select public.reprint_order(pg_temp.o('failed'), 3) $$, '23514', null, 'a reprint with nothing to print is refused');
select pg_temp.logout();
select is(pg_temp.stage(pg_temp.o('failed')), 'failed', 'and the order is left as it was');
select results_eq($$ select stage from pg_temp.jobs(pg_temp.o('failed')) $$, $$ values ('printed'), ('failed') $$, 'its jobs too');

-- 5. An unsure order can be printed again from a sheet.
insert into o values ('unsure', pg_temp.queued(3));
select pg_temp.print_all('unsure');
select pg_temp.login('a2');
select public.reprint_order(pg_temp.o('unsure'), 2);
select pg_temp.logout();
select results_eq($$ select stage, sheets from pg_temp.jobs(pg_temp.o('unsure')) $$, $$ values ('queued', '{2,3}'::int[]) $$, 'an unsure order reprints from a sheet');

-- What is refused.
insert into o values ('waiting', pg_temp.queued(2));
select pg_temp.login('a2');
select throws_ok($$ select public.reprint_order(pg_temp.o('waiting'), 1) $$, '23514', null, 'an order still waiting to print is not reprinted');
select throws_ok($$ select public.reprint_order(pg_temp.o('four'), 0) $$, '22023', null, 'sheet 0 does not exist');
select throws_ok($$ select public.reprint_order(pg_temp.o('four'), 5) $$, '22023', null, 'nor does a sheet after the last');
select pg_temp.login('b1');
select throws_ok($$ select public.reprint_order(pg_temp.o('four'), 1) $$, 'P0002', null, 'another shop cannot reprint this shop''s order');
select pg_temp.login('a3');
select throws_ok($$ select public.reprint_order(pg_temp.o('four'), 1) $$, 'P0002', null, 'a PC cannot choose to reprint');
select pg_temp.login('anon');
select throws_ok($$ select public.reprint_order(pg_temp.o('four'), 1) $$, '42501', null, 'customers cannot reprint');
select pg_temp.logout();
select is(pg_temp.stage(pg_temp.o('four')), 'printed', 'none of that changed the order');

select * from finish();
rollback;
