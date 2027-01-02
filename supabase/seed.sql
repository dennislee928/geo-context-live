-- Local development seed: a SYNTHETIC demo device with 7 days of SYNTHETIC
-- observations. Every row is flagged is_synthetic = true and the device is
-- inactive, so nothing can ingest as it. Applied by `supabase db reset` only;
-- never pushed to the hosted project.
--
-- Model (deterministic, setseed):
--   reference: Taipei 101 (a public landmark)
--   ip:maxmind-geolite2: usually a "city centroid" 3.2 km away (accuracy 5 km);
--       on ISP-reassignment days a point 18 km away (accuracy 20 km)
--   ip:ip2location-lite: usually 6.1 km away (no accuracy); 22 km away on the same days
--   ~2% random gaps, a 3-hour outage on day 4, 0.4-1.9 s ingestion latency

select setseed(0.42);

insert into public.devices (id, name, alias, public_key, is_active, is_synthetic)
values ('00000000-0000-4000-8000-000000000001', 'Synthetic demo device', 'demo-synthetic',
        decode(repeat('00', 31) || '01', 'hex'), false, true);

insert into public.reference_locations (device_id, label, location, consent_note)
values ('00000000-0000-4000-8000-000000000001', 'Taipei 101 (public landmark)',
        'SRID=4326;POINT(121.5645 25.0340)', 'Synthetic reference at a public landmark.');

insert into public.geofences (device_id, name, center, radius_m)
select '00000000-0000-4000-8000-000000000001', (r / 1000) || ' km', 'SRID=4326;POINT(121.5645 25.0340)', r
from unnest(array[2000, 5000, 10000]) as r;

with ref as (
    select 'SRID=4326;POINT(121.5645 25.0340)'::extensions.geography as p
),
days as (
    -- ISP reassignment on ~15% of days
    select d, random() < 0.15 as reassigned
    from generate_series(0, 7) d
),
slots as (
    select date_trunc('hour', now()) - interval '7 days' + (i * interval '5 minutes') as t, i / 288 as d
    from generate_series(0, 7 * 288) i
),
model as (
    select s.t, src.name as source,
           case
               when src.name = 'ip:maxmind-geolite2' and not dy.reassigned then extensions.ST_Project(ref.p, 3200, radians(300))
               when src.name = 'ip:maxmind-geolite2'                       then extensions.ST_Project(ref.p, 18000, radians(210))
               when not dy.reassigned                                      then extensions.ST_Project(ref.p, 6100, radians(20))
               else                                                             extensions.ST_Project(ref.p, 22000, radians(200))
           end as loc,
           case
               when src.name = 'ip:ip2location-lite' then null
               when dy.reassigned         then 20000
               else                            5000
           end::double precision as acc,
           case
               when src.name = 'ip:ip2location-lite' then '{"city":"Taipei","country":"TW","provider":"synthetic"}'
               else '{"city":"Taipei","country":"TW","asn":"AS0 synthetic","provider":"synthetic"}'
           end::jsonb as meta,
           0.4 + random() * 1.5 as latency_s,
           random() as gap
    from slots s
    join days dy on dy.d = s.d
    cross join (values ('ip:maxmind-geolite2'), ('ip:ip2location-lite')) src(name)
    cross join ref
    where s.t <= now()
)
insert into public.location_observations
    (device_id, observed_at, received_at, location, location_source, accuracy_radius_m, provider_meta, is_synthetic)
select '00000000-0000-4000-8000-000000000001', t, t + latency_s * interval '1 second', loc, source, acc, meta, true
from model
where gap >= 0.02
  and not (t >= date_trunc('hour', now()) - interval '3 days' and t < date_trunc('hour', now()) - interval '3 days' + interval '3 hours');

-- Derive spatial events in time order, as live ingestion would.
select count(public.fn_evaluate_geofence(id))
from (select id from public.location_observations order by observed_at, id) o;

-- Roll up completed days.
select sum(public.fn_rollup_day(d::date))
from generate_series((now() - interval '7 days')::date, (now() - interval '1 day')::date, interval '1 day') d;

insert into public.device_status (device_id, observed_at, uptime_s, cpu_temp_c, load1, queue_depth, agent_version)
values ('00000000-0000-4000-8000-000000000001', date_trunc('minute', now()), 604800, 47.2, 0.12, 0, 'synthetic');

update public.devices set last_seen_at = (select max(received_at) from public.location_observations)
where id = '00000000-0000-4000-8000-000000000001';
