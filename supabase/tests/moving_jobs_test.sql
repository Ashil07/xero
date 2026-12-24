begin;
\ir fixtures/shops.psql
select no_plan();

-- Jobs that were never sent to a printer may move to another suitable printer, and never print twice.
-- Shop A has PC A (online) with "BW A" and "Colour A". Here it also gets PC A2 with "Old BW".
insert into public.devices (id, shop_id, name, last_seen_at) values
  ('ae000000-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000000', 'PC A2', null);
insert into public.printers (id, shop_id, device_id, windows_name, can_bw, can_colour, can_double_sided) values
  ('a9000000-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000000', 'ae000000-0000-0000-0000-000000000000', 'Old BW', true, false, true);

create function pg_temp.queued(colour int[] default '{}') returns uuid language plpgsql as $$
declare
  new_id uuid := pg_temp.new_order('cash', 1, colour);
begin
  perform private.move_order(new_id, 'awaiting_approval', 'system', null, null);
  perform private.move_order(new_id, 'queued', 'member', null, null);
  return new_id;
end $$;
-- Puts an order's job on a printer, as if that printer had been chosen when it was queued.
create function pg_temp.on_printer(o uuid, printer text) returns uuid language sql as $$
  update public.print_jobs set printer_id = (select id from public.printers where windows_name = printer) where order_id = o returning id
$$;
create function pg_temp.job_of(o uuid) returns public.print_jobs language sql as $$ select * from public.print_jobs where order_id = o $$;
create function pg_temp.printer_of(o uuid) returns text language sql as $$
  select p.windows_name from public.print_jobs j join public.printers p on p.id = j.printer_id where j.order_id = o
$$;
create temp table o (name text primary key, id uuid);
grant select on o to authenticated;
create function pg_temp.o(n text) returns uuid language sql as $$ select id from o where name = n $$;
-- Shortcuts for PC A's two printers.
create function pg_temp.start(printer text) returns uuid language sql as $$
  select id from public.start_print_job((select id from public.printers where windows_name = printer))
$$;

-- 1. The job's printer is on a PC that has been silent: another printer takes it.
insert into o values ('stuck', pg_temp.queued());
select pg_temp.on_printer(pg_temp.o('stuck'), 'Old BW');
select pg_temp.login('a3');
select results_eq($$ select order_id from public.next_print_jobs((select id from public.printers where windows_name = 'BW A')) $$,
  $$ select pg_temp.o('stuck') $$, 'the PC is told it may take a job stuck on an offline PC''s printer');
select is(public.pc_may_download((pg_temp.job_of(pg_temp.o('stuck'))).id), true, 'so it may download that job''s file');
select is(pg_temp.start('BW A'), (pg_temp.job_of(pg_temp.o('stuck'))).id, 'an online printer takes a job stuck on an offline PC''s printer');
select is(pg_temp.start('Colour A'), null, 'a second printer cannot take the same job');
select pg_temp.logout();
select is(pg_temp.printer_of(pg_temp.o('stuck')), 'BW A', 'the job now belongs to the printer that took it');
select is((pg_temp.job_of(pg_temp.o('stuck'))).attempts, 1, 'it is sent to a printer once');
select pg_temp.login('a3');
select public.finish_print_job((pg_temp.job_of(pg_temp.o('stuck'))).id, 'printed');
select pg_temp.logout();

-- 2. The job's printer is on a PC that is online: it stays there.
update public.devices set last_seen_at = now() where name = 'PC A2';
insert into o values ('waits', pg_temp.queued());
select pg_temp.on_printer(pg_temp.o('waits'), 'Old BW');
select pg_temp.login('a3');
select is_empty($$ select * from public.next_print_jobs((select id from public.printers where windows_name = 'BW A')) $$,
  'a job for an online printer is not offered to another one');
select is(public.pc_may_download((pg_temp.job_of(pg_temp.o('waits'))).id), false, 'and its file is not given to another PC');
select is(pg_temp.start('BW A'), null, 'a job for an online printer stays with it');
select pg_temp.logout();

-- 3. The owner switches its printer off: the job may move.
update public.printers set enabled = false where windows_name = 'Old BW';
select pg_temp.login('a3');
select is(pg_temp.start('BW A'), (pg_temp.job_of(pg_temp.o('waits'))).id, 'a job for a switched-off printer moves');
select public.finish_print_job((pg_temp.job_of(pg_temp.o('waits'))).id, 'printed');
select pg_temp.logout();
update public.printers set enabled = true where windows_name = 'Old BW';

-- 4. The PC was removed: the job may move.
update public.devices set revoked_at = now() where name = 'PC A2';
insert into o values ('removed', pg_temp.queued());
select pg_temp.on_printer(pg_temp.o('removed'), 'Old BW');
select pg_temp.login('a3');
select is(pg_temp.start('BW A'), (pg_temp.job_of(pg_temp.o('removed'))).id, 'a job for a removed PC''s printer moves');
select public.finish_print_job((pg_temp.job_of(pg_temp.o('removed'))).id, 'printed');
select pg_temp.logout();
update public.devices set revoked_at = null, last_seen_at = null where name = 'PC A2';

-- 5. A reprint (sent to a printer before) never moves, even if its printer's PC is offline.
insert into o values ('reprint', pg_temp.queued());
select pg_temp.on_printer(pg_temp.o('reprint'), 'Old BW');
update public.print_jobs set attempts = 1 where order_id = pg_temp.o('reprint');
select pg_temp.login('a3');
select is(pg_temp.start('BW A'), null, 'a job that was sent to a printer before never moves');
select pg_temp.logout();
update public.print_jobs set stage = 'cancelled' where order_id = pg_temp.o('reprint');

-- 6. Printing and unsure jobs never move.
insert into o values ('printing', pg_temp.queued()), ('unsure', pg_temp.queued());
select pg_temp.on_printer(pg_temp.o('printing'), 'Old BW');
select pg_temp.on_printer(pg_temp.o('unsure'), 'Old BW');
update public.print_jobs set stage = 'printing', attempts = 0 where order_id = pg_temp.o('printing');
update public.print_jobs set stage = 'unsure', attempts = 0 where order_id = pg_temp.o('unsure');
select pg_temp.login('a3');
select is(pg_temp.start('BW A'), null, 'a printing or unsure job never moves to another printer');
select pg_temp.logout();
select is(pg_temp.printer_of(pg_temp.o('printing')), 'Old BW', 'the printing job stays where it is');
select is(pg_temp.printer_of(pg_temp.o('unsure')), 'Old BW', 'the unsure job stays where it is');
update public.print_jobs set stage = 'cancelled' where order_id in (pg_temp.o('printing'), pg_temp.o('unsure'));

-- 7. A job moves only to a printer that suits it.
insert into o values ('colour', pg_temp.queued('{1}'));
select pg_temp.on_printer(pg_temp.o('colour'), 'Old BW');
select pg_temp.login('a3');
select is(pg_temp.start('BW A'), null, 'a colour job does not move to a black and white printer');
select is(pg_temp.start('Colour A'), (pg_temp.job_of(pg_temp.o('colour'))).id, 'it moves to a colour printer');
select public.finish_print_job((pg_temp.job_of(pg_temp.o('colour'))).id, 'printed');
select pg_temp.logout();
update public.printers set can_double_sided = false where windows_name = 'BW A';
insert into o values ('double', pg_temp.queued());
select pg_temp.on_printer(pg_temp.o('double'), 'Old BW');
update public.print_jobs set needs_double_sided = true where order_id = pg_temp.o('double');
select pg_temp.login('a3');
select is(pg_temp.start('BW A'), null, 'a both-sides job does not move to a one-side printer');
select pg_temp.logout();
update public.printers set can_double_sided = true where windows_name = 'BW A';
update public.print_jobs set stage = 'cancelled' where order_id = pg_temp.o('double');

-- 8. Oldest first: a stuck older job prints before a newer one already on this printer.
insert into o values ('older', pg_temp.queued());
select pg_temp.on_printer(pg_temp.o('older'), 'Old BW');
insert into o values ('newer', pg_temp.queued());
select pg_temp.on_printer(pg_temp.o('newer'), 'BW A');
select pg_temp.login('a3');
select is(pg_temp.start('BW A'), (pg_temp.job_of(pg_temp.o('older'))).id, 'the older stuck job prints first');
select is(public.pc_may_download((pg_temp.job_of(pg_temp.o('older'))).id), true, 'the PC may download the job it is printing');
select pg_temp.logout();

-- Who can ask.
select pg_temp.login('b3');
select throws_ok($$ select * from public.next_print_jobs('a1000000-0000-0000-0000-000000000000') $$, 'P0002', null,
  'another shop''s PC cannot list this shop''s jobs');
select is(public.pc_may_download((pg_temp.job_of(pg_temp.o('newer'))).id), false, 'another shop''s PC may not download this shop''s files');
select pg_temp.login('a1');
select throws_ok($$ select * from public.next_print_jobs('a1000000-0000-0000-0000-000000000000') $$, 'P0002', null, 'a shop member is not a PC');
select is(public.pc_may_download((pg_temp.job_of(pg_temp.o('newer'))).id), false, 'a shop member may not download as a PC');
select throws_ok($$ select * from private.jobs_for_printer((select p from public.printers p limit 1), 10) $$, '42501', null,
  'nobody can call the unchecked job list directly');
select throws_ok($$ select private.printer_unusable('a1000000-0000-0000-0000-000000000000') $$, '42501', null,
  'nobody can call the printer check directly');
select pg_temp.logout();

select * from finish();
rollback;
