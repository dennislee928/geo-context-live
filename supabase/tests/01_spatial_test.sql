-- Spatial correctness: distances, SRIDs, ST_DWithin boundaries, ingestion,
-- geofence events, uncertainty classification and public generalisation.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(33);

-- Geodesic distance: 1 degree of longitude on the equator is a * pi / 180 on WGS 84.
select ok(
    abs(ST_Distance('SRID=4326;POINT(0 0)'::geography, 'SRID=4326;POINT(1 0)'::geography) - 111319.4908) < 1,
    'ST_Distance on geography matches the WGS 84 equatorial arc within 1 m'
);

select is(fn_utm_srid('SRID=4326;POINT(121.5645 25.0340)'), 32651, 'Taipei is in UTM zone 51N');
select is(fn_utm_srid('SRID=4326;POINT(-4.2518 55.8642)'), 32630, 'Glasgow is in UTM zone 30N');
select is(fn_utm_srid('SRID=4326;POINT(151.2093 -33.8688)'), 32756, 'Sydney is in UTM zone 56S');

-- ST_DWithin boundary around a point projected exactly 5 km away.
select ok(
    ST_DWithin('SRID=4326;POINT(121.5645 25.0340)'::geography,
               ST_Project('SRID=4326;POINT(121.5645 25.0340)'::geography, 5000, radians(45)), 5000.5),
    'a point 5000 m away is within 5000.5 m'
);
select ok(
    not ST_DWithin('SRID=4326;POINT(121.5645 25.0340)'::geography,
                   ST_Project('SRID=4326;POINT(121.5645 25.0340)'::geography, 5000, radians(45)), 4999.5),
    'a point 5000 m away is not within 4999.5 m'
);

-- Fixture: device, reference, geofences.
insert into devices (id, name, alias, public_key)
values ('11111111-1111-4111-8111-111111111111', 'test', 'pi-test', decode(repeat('ab', 32), 'hex'));
insert into reference_locations (device_id, label, location, consent_note)
values ('11111111-1111-4111-8111-111111111111', 'ref', 'SRID=4326;POINT(121.5645 25.0340)', 'test');
insert into geofences (device_id, name, center, radius_m)
select '11111111-1111-4111-8111-111111111111', r::text, 'SRID=4326;POINT(121.5645 25.0340)', r
from unnest(array[2000, 5000, 10000]) r;

select ok(
    abs(ST_Area((select area from geofences where device_id = '11111111-1111-4111-8111-111111111111' and radius_m = 5000))
        - pi() * 5000 ^ 2) / (pi() * 5000 ^ 2) < 0.001,
    'geofence area matches pi r^2 within 0.1%'
);

create temp table pts as
select ST_Y(ST_Project('SRID=4326;POINT(121.5645 25.0340)'::geography, d, radians(300))::geometry) as lat,
       ST_X(ST_Project('SRID=4326;POINT(121.5645 25.0340)'::geography, d, radians(300))::geometry) as lon,
       d
from unnest(array[3200, 12000]) d;

select is(
    fn_ingest_batch('11111111-1111-4111-8111-111111111111', jsonb_build_array(
        jsonb_build_object('observed_at', '2026-01-01T00:00:00Z', 'lat', (select lat from pts where d = 3200), 'lon', (select lon from pts where d = 3200),
                           'source', 'ip:maxmind-geolite2', 'accuracy_radius_m', 5000),
        jsonb_build_object('observed_at', '2026-01-01T00:05:00Z', 'lat', (select lat from pts where d = 12000), 'lon', (select lon from pts where d = 12000),
                           'source', 'ip:maxmind-geolite2', 'accuracy_radius_m', 5000),
        jsonb_build_object('observed_at', '2026-01-01T00:10:00Z', 'lat', (select lat from pts where d = 3200), 'lon', (select lon from pts where d = 3200),
                           'source', 'ip:maxmind-geolite2', 'accuracy_radius_m', 5000)
    )) ->> 'inserted',
    '3',
    'a batch of three observations is inserted'
);

select is(
    (select count(*)::integer from spatial_events where device_id = '11111111-1111-4111-8111-111111111111' and event_type = 'geofence_exit'),
    2, 'moving from 3.2 km to 12 km exits the 5 km and 10 km geofences'
);
select is(
    (select count(*)::integer from spatial_events where device_id = '11111111-1111-4111-8111-111111111111' and event_type = 'geofence_enter'),
    2, 'moving back re-enters both'
);

select is(
    fn_ingest_batch('11111111-1111-4111-8111-111111111111', jsonb_build_array(
        jsonb_build_object('observed_at', '2026-01-01T00:00:00Z', 'lat', 25, 'lon', 121.5, 'source', 'ip:maxmind-geolite2')
    )) ->> 'duplicates',
    '1',
    'a retried observation is ignored as a duplicate'
);

-- A 500 km jump in 5 minutes is implausible.
select fn_ingest_batch('11111111-1111-4111-8111-111111111111', jsonb_build_array(
    jsonb_build_object('observed_at', '2026-01-01T00:15:00Z', 'lat', 21.0, 'lon', 116.0, 'source', 'ip:maxmind-geolite2')));
select is(
    (select count(*)::integer from spatial_events where device_id = '11111111-1111-4111-8111-111111111111' and event_type = 'implausible_jump'),
    1, 'an implied speed above 900 km/h records an implausible_jump'
);

-- Two sources 40 km apart at the same time disagree.
select fn_ingest_batch('11111111-1111-4111-8111-111111111111', jsonb_build_array(
    jsonb_build_object('observed_at', '2026-01-01T00:10:20Z', 'lat', 25.4, 'lon', 121.6, 'source', 'ip:ipapi')));
select is(
    (select count(*)::integer from spatial_events where device_id = '11111111-1111-4111-8111-111111111111' and event_type = 'source_disagreement'),
    1, 'simultaneous estimates more than 25 km apart record a source_disagreement'
);

-- Validation.
select throws_ok(
    $$select fn_ingest_batch('11111111-1111-4111-8111-111111111111', '[{"observed_at":"2026-01-01T01:00:00Z","lat":91,"lon":0,"source":"ip:ipapi"}]')$$,
    '22023', null, 'latitude above 90 is rejected'
);
select throws_ok(
    $$select fn_ingest_batch('11111111-1111-4111-8111-111111111111', (select jsonb_agg(jsonb_build_object('observed_at', '2026-01-01T02:00:00Z', 'lat', 0, 'lon', 0, 'source', 'ip:ipapi')) from generate_series(1, 51)))$$,
    '22023', null, 'more than 50 items are rejected'
);
select throws_ok(
    $$select fn_ingest_batch('11111111-1111-4111-8111-111111111111', '[{"observed_at":"2026-01-01T03:00:00Z","lat":25,"lon":121,"source":"ip:ipapi","meta":{"ip":"203.0.113.9"}}]')$$,
    '23514', null, 'provider metadata containing an IP address is rejected'
);
select throws_ok(
    $$select fn_ingest_batch('11111111-1111-4111-8111-111111111111', '[{"observed_at":"2026-01-01T03:00:00Z","lat":25,"lon":121,"source":"wifi"}]')$$,
    '23514', null, 'an unknown location source is rejected'
);
update devices set is_active = false where id = '11111111-1111-4111-8111-111111111111';
select throws_ok(
    $$select fn_ingest_batch('11111111-1111-4111-8111-111111111111', '[{"observed_at":"2026-01-01T03:00:00Z","lat":25,"lon":121,"source":"ip:ipapi"}]')$$,
    '28000', null, 'an inactive device cannot ingest'
);
update devices set is_active = true where id = '11111111-1111-4111-8111-111111111111';

-- Uncertainty classification against the geofences.
create temp table first_obs as
select id from location_observations
where device_id = '11111111-1111-4111-8111-111111111111' and observed_at = '2026-01-01T00:00:00Z';

select is(
    (select classification from fn_uncertainty_overlap((select id from first_obs),
        (select id from geofences where device_id = '11111111-1111-4111-8111-111111111111' and radius_m = 10000))),
    'certainly_inside', '3.2 km +- 5 km is certainly inside 10 km'
);
select is(
    (select classification from fn_uncertainty_overlap((select id from first_obs),
        (select id from geofences where device_id = '11111111-1111-4111-8111-111111111111' and radius_m = 2000))),
    'ambiguous', '3.2 km +- 5 km straddles 2 km'
);
select ok(
    (select overlap_ratio between 0.15 and 0.16 from fn_uncertainty_overlap((select id from first_obs),
        (select id from geofences where device_id = '11111111-1111-4111-8111-111111111111' and radius_m = 2000))),
    'the 2 km geofence covers about 15.6% of the 5 km uncertainty disc (UTM area ratio)'
);
select is(
    (select classification from fn_uncertainty_overlap(
        (select id from location_observations where device_id = '11111111-1111-4111-8111-111111111111' and location_source = 'ip:ipapi'),
        (select id from geofences where device_id = '11111111-1111-4111-8111-111111111111' and radius_m = 2000))),
    'unknown', 'an estimate without accuracy radius has unknown uncertainty'
);

-- Public generalisation.
select ok(
    (select bool_and(abs(ST_X(cell::geometry) * 100 - round(ST_X(cell::geometry) * 100)) < 1e-6
                 and abs(ST_Y(cell::geometry) * 100 - round(ST_Y(cell::geometry) * 100)) < 1e-6)
     from public_observations where device_alias = 'pi-test'),
    'public cells are snapped to the 0.01 degree grid'
);
select ok(
    (select bool_and(extract(minute from observed_at)::integer % 5 = 0 and extract(second from observed_at) = 0)
     from public_observations where device_alias = 'pi-test'),
    'public times are binned to 5 minutes'
);
select ok(
    position('121.5645' in fn_public_telemetry('pi-test')::text) = 0
    and position('121.5645' in fn_public_geofence_status('pi-test', 5000)::text) = 0
    and position('121.5645' in fn_spatial_metrics('pi-test', 'all', 5000)::text) = 0,
    'public documents never contain the reference coordinates'
);
select throws_ok(
    $$select fn_public_geofence_status('pi-test', 3000)$$,
    '22023', null, 'radii outside the allowed list are rejected'
);
select throws_ok(
    $$select fn_spatial_metrics('pi-test', '1y', 5000)$$,
    '22023', null, 'windows outside the allowed list are rejected'
);

-- Geofence classification on the seeded synthetic data is internally consistent.
select ok(
    (select bool_and((v ->> 'tp')::bigint + (v ->> 'fp')::bigint + (v ->> 'tn')::bigint + (v ->> 'fn')::bigint
                     = 17 * (select count(*) from location_observations o
                             join devices d on d.id = o.device_id
                             where d.alias = 'demo-synthetic' and o.location_source <> 'reference'))
     from jsonb_each(fn_geofence_confusion('00000000-0000-4000-8000-000000000001', '-infinity', 'infinity'))
          as e(radius, v)),
    'each radius evaluates every observation against all 17 evaluation geofences'
);

-- Completeness: a full UTC day has exactly 288 five-minute slots.
select is(
    (select expected_n from fn_error_stats('00000000-0000-4000-8000-000000000001',
                                          (current_date - 2)::timestamp at time zone 'UTC',
                                          (current_date - 1)::timestamp at time zone 'UTC')
     where location_source = 'ip:ipapi'),
    288, 'a full day expects 288 reports per source'
);

-- A source with its own interval, and a gap at the start of a day: pi-gap
-- reports at the end of 1 March, then not before 06:00 on 2 March.
insert into devices (id, name, alias, public_key)
values ('33333333-3333-4333-8333-333333333333', 'gap', 'pi-gap', decode(repeat('ef', 32), 'hex'));
insert into location_observations (device_id, observed_at, received_at, location, location_source)
select '33333333-3333-4333-8333-333333333333', t::timestamptz, t::timestamptz, 'SRID=4326;POINT(0 0)', s
from unnest(array['2026-03-01T23:00:00Z', '2026-03-02T06:00:00Z']) t
cross join unnest(array['ip:maxmind-geolite2', 'ip:ipapi']) s;

update app_settings set value = '"2026-01-01T00:00:00Z"' where key = 'expected_interval_since:ip:ipapi';

create temp view gap_day as
select location_source, expected_n
from fn_error_stats('33333333-3333-4333-8333-333333333333', '2026-03-02T00:00:00Z', '2026-03-03T00:00:00Z');

select is((select expected_n from gap_day where location_source = 'ip:maxmind-geolite2'),
          288, 'a gap at the start of the day is counted at the 5-minute interval');
select is((select expected_n from gap_day where location_source = 'ip:ipapi'),
          72, 'ip:ipapi is expected every 20 minutes');
select is(
    (select expected_n from fn_error_stats('33333333-3333-4333-8333-333333333333',
                                           '2026-03-01T00:00:00Z', '2026-03-02T00:00:00Z')
     where location_source = 'ip:ipapi'),
    3, 'counting starts at the first report of a new source'
);

update app_settings set value = '"2026-03-02T12:00:00Z"' where key = 'expected_interval_since:ip:ipapi';
select is((select expected_n from gap_day where location_source = 'ip:ipapi'),
          180, 'before the change of interval the old one applies: 144 + 36');

select * from finish();
rollback;
