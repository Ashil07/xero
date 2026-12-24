begin;
\ir fixtures/shops.psql
select no_plan();

-- The shop's PC reports what Windows has. Uses PC A (login a3) from the fixture.
create function pg_temp.p(n text, colour boolean default false, double_sided boolean default false,
  problem text default null, test_only boolean default false) returns jsonb language sql as $$
  select jsonb_build_object('name', n, 'colour', colour, 'double_sided', double_sided, 'problem', problem, 'test_only', test_only)
$$;
create function pg_temp.row_of(n text) returns public.printers language sql as $$
  select * from public.printers where windows_name = n and device_id = 'ad000000-0000-0000-0000-000000000000'
$$;

select pg_temp.login('a3');
select is(public.report_printers(jsonb_build_array(
  pg_temp.p('BW A', double_sided => true),
  pg_temp.p('HP Colour', colour => true, double_sided => true),
  pg_temp.p('Microsoft Print to PDF', problem => 'not_paper'),
  pg_temp.p('Test Shop Printer', colour => true, test_only => true)
)), 4, 'a PC reports its printers');
select pg_temp.logout();

select is((pg_temp.row_of('HP Colour')).enabled, false, 'a new printer starts switched off');
select is((pg_temp.row_of('HP Colour')).can_colour, false, 'a new printer is not used for colour until the shopkeeper says so');
select is((pg_temp.row_of('HP Colour')).windows_colour, true, 'what Windows says it can do is saved');
select is((pg_temp.row_of('HP Colour')).windows_double_sided, true, 'both sides is saved too');
select is((pg_temp.row_of('Microsoft Print to PDF')).problem, 'not_paper', 'why a printer cannot be used is saved');
select is((pg_temp.row_of('Test Shop Printer')).test_only, true, 'a test printer is marked as test only');
select is((pg_temp.row_of('BW A')).enabled, true, 'a printer the shopkeeper already switched on stays on');
select is((pg_temp.row_of('BW A')).can_colour, false, 'reporting never changes what the shopkeeper chose');
select isnt((pg_temp.row_of('BW A')).checked_at, null, 'the time of the report is saved');

-- Next report: Colour A is gone from Windows, and BW A has run out of paper.
select pg_temp.login('a3');
select is(public.report_printers(jsonb_build_array(
  pg_temp.p('BW A', double_sided => true, problem => 'no_paper'),
  pg_temp.p('HP Colour', colour => true, double_sided => true),
  pg_temp.p('Microsoft Print to PDF', problem => 'not_paper'),
  pg_temp.p('Test Shop Printer', colour => true, test_only => true)
)), 4, 'a PC reports again');
select pg_temp.logout();
select is((pg_temp.row_of('Colour A')).problem, 'missing', 'a printer no longer in Windows is marked missing, not deleted');
select is((pg_temp.row_of('BW A')).problem, 'no_paper', 'a passing problem is saved');
select is((pg_temp.row_of('BW A')).enabled, true, 'a passing problem does not switch the printer off');
select is((select count(*)::int from public.printers where device_id = 'ad000000-0000-0000-0000-000000000000'), 5, 'reporting twice adds no copies');

-- A printer that turns out never to print is switched off.
select pg_temp.login('a3');
select public.report_printers(jsonb_build_array(
  pg_temp.p('BW A', problem => 'no_a4'),
  pg_temp.p('HP Colour', colour => true, double_sided => true),
  pg_temp.p('Microsoft Print to PDF', problem => 'not_paper'),
  pg_temp.p('Test Shop Printer', colour => true, test_only => true)
));
select pg_temp.logout();
select is((pg_temp.row_of('BW A')).enabled, false, 'a printer with no A4 is switched off');

-- Shopkeepers.
select pg_temp.login('a1');
select throws_ok($$ update public.printers set enabled = true where windows_name = 'Microsoft Print to PDF' $$, '23514', null,
  'nobody can switch on a printer that saves a file instead of printing');
update public.printers set enabled = true, can_colour = true, can_double_sided = true where windows_name = 'HP Colour';
select throws_ok($$ update public.printers set windows_colour = true $$, '42501', null, 'a shopkeeper cannot change what Windows reported');
select throws_ok($$ update public.printers set test_only = false $$, '42501', null, 'a shopkeeper cannot hide that a printer is test only');
select throws_ok($$ select public.report_printers('[]') $$, 'P0002', null, 'a shopkeeper cannot report printers');
select pg_temp.logout();
select is((pg_temp.row_of('HP Colour')).enabled, true, 'the owner can switch on a new printer');

-- What a PC cannot do.
select pg_temp.login('a3');
update public.printers set enabled = true, can_colour = true where windows_name = 'Test Shop Printer';
select throws_ok($$ select public.report_printers('{"name": "x"}') $$, '22023', null, 'the list must be a list');
select throws_ok($$ select public.report_printers(jsonb_build_array(jsonb_build_object('name', 'x'))) $$, '22023', null, 'every field must be given');
select throws_ok($$ select public.report_printers(jsonb_build_array(pg_temp.p(''))) $$, '22023', null, 'a printer needs a name');
select throws_ok($$ select public.report_printers(jsonb_build_array(pg_temp.p('A'), pg_temp.p('A'))) $$, '22023', null, 'a printer cannot be listed twice');
select throws_ok($$ select public.report_printers(jsonb_build_array(pg_temp.p('A', problem => 'on_fire'))) $$, '23514', null, 'only known problems are accepted');
select throws_ok($$ select public.report_printers((select jsonb_agg(pg_temp.p('P' || n)) from generate_series(1, 51) n)) $$, '22023', null,
  'at most 50 printers');
select pg_temp.logout();
select is((pg_temp.row_of('Test Shop Printer')).enabled, false, 'a PC cannot choose what a printer is used for');
select is((select count(*)::int from public.printers where shop_id = 'b0000000-0000-0000-0000-000000000000'), 1, 'shop B''s printers are untouched');

-- A removed PC.
update public.devices set revoked_at = now() where name = 'PC A';
select pg_temp.login('a3');
select throws_ok($$ select public.report_printers('[]') $$, 'P0002', null, 'a removed PC cannot report printers');
select pg_temp.logout();

-- Nobody signed in.
select pg_temp.login('anon');
select throws_ok($$ select public.report_printers('[]') $$, '42501', null, 'customers cannot report printers');
select pg_temp.logout();

select * from finish();
rollback;
