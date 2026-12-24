begin;
\ir fixtures/shops.psql
select no_plan();

create function pg_temp.queued(sheets int default 1, colour int[] default '{}', mode public.mixed_file_mode default 'colour_printer')
returns uuid language plpgsql as $$
declare
  new_id uuid := pg_temp.new_order('cash', sheets, colour, mode => mode);
begin
  perform private.move_order(new_id, 'awaiting_approval', 'system', null, null);
  perform private.move_order(new_id, 'queued', 'member', null, null);
  return new_id;
end $$;
create temp table o (name text primary key, id uuid, job uuid);
grant select, insert, update on o to authenticated;
insert into o (name, id) values ('first', pg_temp.queued());
insert into o (name, id) values ('second', pg_temp.queued());

select pg_temp.login('a3');
update o set job = (select id from public.start_print_job('a1000000-0000-0000-0000-000000000000')) where name = 'first';
select is((select order_id from public.print_jobs where id = (select job from o where name = 'first')), (select id from o where name = 'first'), 'the oldest job prints first');
select is(pg_temp.stage((select id from o where name = 'first')), 'printing', 'its order is printing');
select is_empty($$ select * from public.start_print_job('a1000000-0000-0000-0000-000000000000') $$, 'a printer gets one job at a time');
select is_empty($$ select * from public.start_print_job('a2000000-0000-0000-0000-000000000000') $$, 'another printer does not take it');
select throws_ok($$ select public.finish_print_job((select job from o where name = 'first'), 'queued') $$, '22023', null, 'a PC cannot put a job back in the queue');
select throws_ok($$ select public.finish_print_job((select job from o where name = 'first'), null) $$, '22023', null, 'a result is required');
select is(public.finish_print_job((select job from o where name = 'first'), 'printed')::text, 'printed', 'a job can finish');
select lives_ok($$ select public.finish_print_job((select job from o where name = 'first'), 'printed') $$, 'the same result can be sent again');
select throws_ok($$ select public.finish_print_job((select job from o where name = 'first'), 'unsure') $$, '23514', null, 'a different result is refused');
select is(pg_temp.stage((select id from o where name = 'first')), 'printed', 'its order is printed');

-- A crash in the middle of a job.
update o set job = (select id from public.start_print_job('a1000000-0000-0000-0000-000000000000')) where name = 'second';
select public.finish_print_job((select job from o where name = 'second'), 'unsure', 'PC restarted');
select is(pg_temp.stage((select id from o where name = 'second')), 'unsure', 'a crash makes the order unsure');
select is_empty($$ select * from public.start_print_job('a1000000-0000-0000-0000-000000000000') $$, 'an unsure job never reprints by itself');
select pg_temp.login('a2');
select public.transition_order((select id from o where name = 'second'), 'queued', 'reprint');
select pg_temp.login('a3');
select is((select attempts from public.start_print_job('a1000000-0000-0000-0000-000000000000')), 2, 'the shopkeeper can choose to reprint');
select throws_ok($$ select public.finish_print_job((select job from o where name = 'second'), 'cancelled') $$, '22023', null, 'a PC cannot cancel a job');
select pg_temp.login('b3');
select throws_ok($$ select public.finish_print_job((select job from o where name = 'second'), 'printed') $$, 'P0002', null, 'another shop''s PC cannot report on it');
select pg_temp.login('a3');
select public.finish_print_job((select job from o where name = 'second'), 'printed');
select pg_temp.login('a2');
select is(public.transition_order((select id from o where name = 'second'), 'collected')::text, 'collected', 'a printed order can be collected');
select pg_temp.logout();

-- Mixed files.
insert into o (name, id) values ('mixed', pg_temp.queued(4, '{2}')), ('split', pg_temp.queued(4, '{2}', 'split')), ('all colour', pg_temp.queued(2, '{1,2}', 'split'));
create temp view jobs as select o.name, p.windows_name, j.sheets, j.stage::text, j.id from public.print_jobs j join o on o.id = j.order_id join public.printers p on p.id = j.printer_id;
select results_eq($$ select windows_name, sheets from jobs where name = 'mixed' $$, $$ values ('Colour A', '{1,2,3,4}'::int[]) $$, 'a mixed file prints in order on the colour printer');
select set_eq($$ select windows_name, sheets from jobs where name = 'split' $$, $$ values ('Colour A', '{2}'::int[]), ('BW A', '{1,3,4}'::int[]) $$, 'split mode shares out whole sheets');
select is((select count(*)::int from jobs where name = 'all colour'), 1, 'split mode does not split an all-colour file');

-- One half fails while the other still waits.
select pg_temp.login('a3');
select public.finish_print_job((select id from public.start_print_job('a1000000-0000-0000-0000-000000000000')), 'failed', 'paper jam');
select is(pg_temp.stage((select id from o where name = 'split')), 'failed', 'one failed job makes the order failed');
select public.finish_print_job((select id from public.start_print_job('a2000000-0000-0000-0000-000000000000')), 'printed');
select public.finish_print_job((select id from public.start_print_job('a2000000-0000-0000-0000-000000000000')), 'printed');
select is(pg_temp.stage((select id from o where name = 'split')), 'failed', 'the other half printing does not hide it');
select pg_temp.login('a2');
select public.transition_order((select id from o where name = 'split'), 'queued');
select pg_temp.logout();
select set_eq($$ select windows_name, stage from jobs where name = 'split' $$, $$ values ('Colour A', 'printed'), ('BW A', 'queued') $$, 'only the failed half is printed again');
select pg_temp.login('a3');
select public.finish_print_job((select id from public.start_print_job('a1000000-0000-0000-0000-000000000000')), 'printed');
select is(pg_temp.stage((select id from o where name = 'split')), 'printed', 'the order is printed when every job is');
select pg_temp.logout();

-- Pausing, and a job no printer could take yet.
insert into o (name, id) values ('paused', pg_temp.queued());
update public.printers set busy_until = now() + interval '10 minutes' where windows_name = 'BW A';
select pg_temp.login('a3');
select is_empty($$ select * from public.start_print_job('a1000000-0000-0000-0000-000000000000') $$, 'a busy printer waits');
select pg_temp.logout();
update public.printers set busy_until = null, can_double_sided = false;
alter table public.orders disable trigger keep_locked_order;
insert into o (name, id) values ('double', pg_temp.new_order('cash'));
update public.orders set double_sided = true, stage = 'awaiting_approval' where id = (select id from o where name = 'double');
select private.move_order((select id from o where name = 'double'), 'queued', 'member', null, null);
select is((select printer_id from public.print_jobs where order_id = (select id from o where name = 'double')), null, 'an order is still queued when no printer suits it');
update public.print_jobs set stage = 'cancelled' where order_id <> (select id from o where name = 'double');
select pg_temp.login('a3');
select is_empty($$ select * from public.start_print_job('a1000000-0000-0000-0000-000000000000') $$, 'an unsuitable printer does not take it');
select pg_temp.logout();
update public.printers set can_double_sided = true where windows_name = 'BW A';
select pg_temp.login('a3');
select is((select order_id from public.start_print_job('a1000000-0000-0000-0000-000000000000')), (select id from o where name = 'double'), 'a suitable printer takes it later');
select pg_temp.logout();

select * from finish();
rollback;
