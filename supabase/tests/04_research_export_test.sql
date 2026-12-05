begin;
select plan(7);

select has_function('public', 'fn_research_export', array['text', 'timestamptz', 'timestamptz']);

-- No coordinate, geometry or metadata column can leave through the export.
select is(
    (select count(*)::int from information_schema.parameters
     where specific_schema = 'public' and specific_name like 'fn_research_export%' and parameter_mode = 'OUT'
       and (data_type = 'USER-DEFINED' or parameter_name ~ '^(lat|lon|latitude|longitude|location|geom|geometry|provider_meta|ip|ip_address)$')),
    0, 'export returns no location, metadata or IP columns');

select is(
    (select count(*)::int from public.fn_research_export('demo-synthetic', '-infinity', 'infinity')
     where error_m::numeric % 100 <> 0),
    0, 'errors are rounded to 100 m');

select is(
    (select count(*)::int from public.fn_research_export('demo-synthetic', '-infinity', 'infinity')
     where extract(epoch from observed_bin)::bigint % 300 <> 0),
    0, 'times are binned to 5 minutes');

select ok(
    (select count(*) from public.fn_research_export('demo-synthetic', '-infinity', 'infinity')) > 0,
    'export returns the seeded synthetic observations');

-- PostGIS geodesic distance: Glasgow Central - Edinburgh Waverley ~ 67.9 km.
select ok(
    (select distance_m between 67000 and 69000 from public.fn_research_geodesic_check() where label like 'Glasgow%'),
    'geodesic check pair is in the expected range');

select ok(
    not has_function_privilege('anon', 'public.fn_research_export(text, timestamptz, timestamptz)', 'execute'),
    'anon cannot run the export');

select * from finish();
rollback;
