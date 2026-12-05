-- Access control: browsers and devices must not reach the database directly.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(12);

select is(
    (select count(*)::integer from pg_tables where schemaname = 'public' and not rowsecurity),
    0, 'every public table has row level security enabled'
);

select is(
    (select count(*)::integer from information_schema.role_table_grants
     where table_schema = 'public' and grantee in ('anon', 'authenticated')),
    0, 'anon and authenticated hold no table or view privileges'
);

select is(
    (select count(*)::integer
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))),
    0, 'anon and authenticated cannot execute any public function'
);

set local role anon;
select throws_ok('select * from public.location_observations', '42501', null, 'anon cannot read observations');
select throws_ok('select * from public.reference_locations', '42501', null, 'anon cannot read reference locations');
select throws_ok('select * from public.devices', '42501', null, 'anon cannot read devices');
select throws_ok('select * from public.public_observations', '42501', null, 'anon cannot read the public view directly');
select throws_ok($$select public.fn_spatial_metrics('demo-synthetic')$$, '42501', null, 'anon cannot call metrics directly');
select throws_ok($$insert into public.location_observations (device_id, observed_at, location, location_source) values ('00000000-0000-4000-8000-000000000001', now(), 'SRID=4326;POINT(0 0)', 'ip:ipapi')$$,
                 '42501', null, 'anon cannot insert observations');
reset role;

set local role authenticated;
select throws_ok('select * from public.location_observations', '42501', null, 'authenticated cannot read observations');
reset role;

set local role service_role;
select lives_ok($$select public.fn_spatial_metrics('demo-synthetic')$$, 'service_role (Edge Functions) can compute metrics');
select lives_ok($$select count(*) from public.public_observations$$, 'service_role can read the generalised view');
reset role;

select * from finish();
rollback;
