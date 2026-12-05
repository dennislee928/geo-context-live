-- Capacity-driven retention.
--
-- Deliberately NOT wrapped in one transaction: rows deleted by a transaction
-- that is still open do not count as reusable space, so checking that a
-- second run does not purge again needs real commits. The test uses its own
-- device with data older than anything else, and removes it at the end.
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(9);

insert into devices (id, name, alias, public_key)
values ('22222222-2222-4222-8222-222222222222', 'storage test', 'storage-test', decode(repeat('cd', 32), 'hex'));
insert into reference_locations (device_id, label, location, consent_note)
values ('22222222-2222-4222-8222-222222222222', 'ref', 'SRID=4326;POINT(121.5645 25.0340)', 'test');

-- 6000 observations, 60 to ~39 days ago: older than the seed data.
insert into location_observations (device_id, observed_at, received_at, location, location_source, accuracy_radius_m)
select '22222222-2222-4222-8222-222222222222',
       date_trunc('day', now()) - interval '60 days' + i * interval '5 minutes',
       date_trunc('day', now()) - interval '60 days' + i * interval '5 minutes' + interval '1 second',
       'SRID=4326;POINT(121.54 25.05)', 'ip:maxmind-geolite2', 5000
from generate_series(0, 5999) i;

create temp table before as
select (select count(*) from devices) as devices,
       (select count(*) from reference_locations) as refs,
       (select count(*) from geofences) as geofences,
       (select count(*) from experiment_results) as experiments,
       (select count(*) from daily_rollups) as rollups,
       (select count(*) from location_observations) as obs,
       (select min(observed_at) from location_observations) as oldest,
       (select value from app_settings where key = 'storage_budget_bytes') as budget,
       (select value from app_settings where key = 'storage_low_water') as low_water;

select is(fn_enforce_storage_budget('test') ->> 'action', 'none', 'nothing is deleted below the high-water mark');

-- Shrink the budget so effective usage sits just above the high-water mark.
update app_settings
set value = to_jsonb(((select db_size_bytes - reusable_bytes from fn_storage_estimate()) / 0.8 * 0.999)::bigint)
where key = 'storage_budget_bytes';
update app_settings set value = '0.7999' where key = 'storage_low_water';

create temp table purge as select fn_enforce_storage_budget('test') as r;

select is((select r ->> 'action' from purge), 'purged', 'exceeding the high-water mark purges');
select ok((select (r -> 'rows_deleted' ->> 'location_observations')::integer > 0 from purge), 'observations were deleted');
select ok(
    (select min(observed_at) from location_observations) > (select oldest from before),
    'the oldest observations were deleted first'
);
select ok(
    exists (select 1 from daily_rollups
            where device_id = '22222222-2222-4222-8222-222222222222'
              and day = ((select oldest from before) at time zone 'UTC')::date
              and n = 288),
    'the oldest day was rolled up from complete data before deletion'
);
select ok(
    (select devices from before) = (select count(*) from devices)
    and (select refs from before) = (select count(*) from reference_locations)
    and (select geofences from before) = (select count(*) from geofences)
    and (select experiments from before) = (select count(*) from experiment_results)
    and (select rollups from before) <= (select count(*) from daily_rollups),
    'devices, references, geofences, experiments and rollups are never purged'
);
select ok(
    exists (select 1 from location_observations o join devices d on d.id = o.device_id where d.alias = 'demo-synthetic'),
    'newer data from other devices is kept'
);
select is(
    (select count(*)::integer from storage_maintenance_log where trigger = 'test'),
    1, 'the purge was logged'
);

-- Deleted rows now count as reusable space: a second run must not purge again.
select is(fn_enforce_storage_budget('test') ->> 'action', 'none', 'a second run does not purge again (no runaway)');

-- Clean up.
update app_settings set value = (select budget from before) where key = 'storage_budget_bytes';
update app_settings set value = (select low_water from before) where key = 'storage_low_water';
delete from storage_maintenance_log where trigger = 'test';
delete from devices where id = '22222222-2222-4222-8222-222222222222';

select * from finish();
