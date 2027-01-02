-- New location source: IP2Location LITE DB11 (ip:ip2location-lite) replaces
-- ipapi.co (ip:ipapi).
--
-- Stored ip:ipapi rows are kept, and ingestion still accepts them (a queue
-- written by the old agent must not be rejected), but no public view, metric,
-- rollup or export includes them from now on. So ipapi.co also stops counting
-- as missing. The new source is expected every `expected_interval_s` (5
-- minutes), counted from its first report.
--
-- Undo: supabase/undo/20270103000000_ip2location_source.sql

alter table public.location_observations
    drop constraint location_observations_location_source_check,
    add constraint location_observations_location_source_check
        check (location_source in ('ip:maxmind-geolite2', 'ip:ip2location-lite', 'ip:ipapi', 'reference', 'gnss'));

create or replace view public.public_observations
with (security_invoker = true)
as
select
    o.id                                                                       as observation_id,
    d.alias                                                                    as device_alias,
    date_bin('5 minutes', o.observed_at, timestamptz '2000-01-01 00:00:00+00') as observed_at,
    extensions.ST_SnapToGrid(o.location::extensions.geometry, s.grid_deg)::extensions.geography as cell,
    s.grid_deg                                                                 as grid_resolution_deg,
    o.location_source,
    o.accuracy_radius_m,
    round(extensions.ST_Distance(o.location, public.fn_reference_at(o.device_id, o.observed_at)) / s.res_m) * s.res_m / 1000.0
                                                                               as distance_km,
    o.is_synthetic
from public.location_observations o
join public.devices d on d.id = o.device_id
cross join (
    select public.fn_setting_num('public_grid_deg')              as grid_deg,
           public.fn_setting_num('public_distance_resolution_m') as res_m
) s
where o.location_source not in ('reference', 'ip:ipapi');

create or replace function public.fn_public_telemetry(p_device_alias text, p_limit integer default 288)
returns jsonb
language sql
stable
set search_path = ''
as $$
    with dev as (
        select id, alias, is_synthetic, last_seen_at from public.devices where alias = p_device_alias
    ),
    latest as (
        select o.id
        from public.location_observations o
        join dev on o.device_id = dev.id
        where o.location_source not in ('reference', 'ip:ipapi')
        order by o.observed_at desc
        limit least(greatest(coalesce(p_limit, 288), 1), 2016)
    )
    select jsonb_build_object(
        'type', 'FeatureCollection',
        'device', (select jsonb_build_object('alias', alias, 'is_synthetic', is_synthetic, 'last_seen_at', last_seen_at) from dev),
        'crs', 'EPSG:4326',
        'grid_resolution_deg', public.fn_setting_num('public_grid_deg'),
        'features', coalesce(
            (select jsonb_agg(jsonb_build_object(
                        'type', 'Feature',
                        'geometry', extensions.ST_AsGeoJSON(p.cell, 5)::jsonb,
                        'properties', jsonb_build_object(
                            'observed_at', p.observed_at,
                            'source', p.location_source,
                            'accuracy_radius_m', p.accuracy_radius_m,
                            'distance_km', p.distance_km,
                            'is_synthetic', p.is_synthetic
                        )
                    ) order by p.observed_at, p.location_source)
             from public.public_observations p
             where p.observation_id in (select id from latest)),
            '[]'::jsonb
        )
    )
$$;

create or replace function public.fn_public_geofence_status(p_device_alias text, p_radius_m integer)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
    dev    public.devices;
    res_m  double precision := public.fn_setting_num('public_distance_resolution_m');
begin
    if not (public.fn_setting('eval_radii_m') @> to_jsonb(p_radius_m)) then
        raise exception 'radius not allowed' using errcode = '22023';
    end if;

    select * into dev from public.devices where alias = p_device_alias;
    if not found then
        raise exception 'unknown device' using errcode = 'P0002';
    end if;

    return jsonb_build_object(
        'device_alias', dev.alias,
        'is_synthetic', dev.is_synthetic,
        'last_seen_at', dev.last_seen_at,
        'radius_m', p_radius_m,
        'crs', 'EPSG:4326',
        'sources', coalesce((
            select jsonb_agg(jsonb_build_object(
                       'source', l.location_source,
                       'observed_at', date_bin('5 minutes', l.observed_at, timestamptz '2000-01-01 00:00:00+00'),
                       'distance_km', round(l.dist_m / res_m) * res_m / 1000.0,
                       'inside', l.inside,
                       'accuracy_radius_m', l.accuracy_radius_m,
                       'classification', case
                           when l.accuracy_radius_m is null then 'unknown'
                           when l.dist_m + l.accuracy_radius_m <= p_radius_m then 'certainly_inside'
                           when l.dist_m - l.accuracy_radius_m >= p_radius_m then 'certainly_outside'
                           else 'ambiguous'
                       end
                   ) order by l.location_source)
            from unnest(array['ip:maxmind-geolite2', 'ip:ip2location-lite', 'gnss']) as src(name)
            cross join lateral (
                select o.location_source, o.observed_at, o.accuracy_radius_m,
                       extensions.ST_Distance(o.location, ref.loc)                 as dist_m,
                       extensions.ST_DWithin(o.location, ref.loc, p_radius_m)      as inside
                from public.location_observations o
                cross join lateral (select public.fn_reference_at(o.device_id, o.observed_at) as loc) ref
                where o.device_id = dev.id
                  and o.location_source = src.name
                  and ref.loc is not null
                order by o.observed_at desc
                limit 1
            ) l
        ), '[]'::jsonb)
    );
end;
$$;

create or replace function public.fn_geofence_confusion(
    p_device_id uuid, p_from timestamptz, p_to timestamptz, p_source text default null
)
returns jsonb
language sql
stable
set search_path = ''
as $$
    with pts as (
        select o.location as est, ref.loc as ref, count(*) as n
        from public.location_observations o
        cross join lateral (select public.fn_reference_at(o.device_id, o.observed_at) as loc) ref
        where o.device_id = p_device_id
          and o.observed_at >= p_from and o.observed_at < p_to
          and o.location_source not in ('reference', 'ip:ipapi')
          and (p_source is null or o.location_source = p_source)
          and ref.loc is not null
        group by o.location, ref.loc
    ),
    cells as (
        select r.radius_m,
               extensions.ST_DWithin(p.ref, c.center, r.radius_m) as truth,
               extensions.ST_DWithin(p.est, c.center, r.radius_m) as pred,
               p.n
        from pts p
        cross join lateral public.fn_eval_centers(p.ref) c
        cross join (select value::double precision as radius_m
                    from jsonb_array_elements_text(public.fn_setting('eval_radii_m'))) r
    ),
    agg as (
        select radius_m,
               coalesce(sum(n) filter (where truth and pred), 0)         as tp,
               coalesce(sum(n) filter (where not truth and pred), 0)     as fp,
               coalesce(sum(n) filter (where not truth and not pred), 0) as tn,
               coalesce(sum(n) filter (where truth and not pred), 0)     as fn
        from cells
        group by radius_m
    )
    select coalesce(jsonb_object_agg(
               radius_m::integer::text,
               jsonb_build_object(
                   'tp', tp, 'fp', fp, 'tn', tn, 'fn', fn,
                   'accuracy',  round((tp + tn)::numeric / nullif(tp + fp + tn + fn, 0), 4),
                   'precision', round(tp::numeric / nullif(tp + fp, 0), 4),
                   'recall',    round(tp::numeric / nullif(tp + fn, 0), 4)
               )), '{}'::jsonb)
    from agg
$$;

create or replace function public.fn_error_stats(p_device_id uuid, p_from timestamptz, p_to timestamptz)
returns table (
    location_source       text,
    n                     integer,
    expected_n            integer,
    n_with_reference      integer,
    err_mean_m            double precision,
    err_median_m          double precision,
    err_p95_m             double precision,
    err_std_m             double precision,
    err_min_m             double precision,
    err_max_m             double precision,
    accuracy_coverage     double precision,
    ingest_latency_p50_s  double precision,
    ingest_latency_p95_s  double precision
)
language sql
stable
set search_path = ''
as $$
    with obs as (
        select o.location_source,
               o.observed_at,
               o.accuracy_radius_m,
               extract(epoch from o.received_at - o.observed_at)::double precision as latency_s,
               extensions.ST_Distance(o.location, public.fn_reference_at(o.device_id, o.observed_at)) as err_m
        from public.location_observations o
        where o.device_id = p_device_id
          and o.observed_at >= p_from and o.observed_at < p_to
          and o.location_source not in ('reference', 'ip:ipapi')
    ),
    span as (
        -- The counted time [t0, t1). t0 is the window start if the source had
        -- reported before it (raw rows, or rollups once those are purged),
        -- otherwise its first report. t1 is the window end or now (+ 1 ms so
        -- a report made exactly now counts).
        select s.location_source,
               case when exists (select 1 from public.location_observations e
                                 where e.device_id = p_device_id
                                   and e.location_source = s.location_source
                                   and e.observed_at < p_from)
                      or exists (select 1 from public.daily_rollups r
                                 where r.device_id = p_device_id
                                   and r.location_source = s.location_source
                                   and r.day < (p_from at time zone 'UTC')::date)
                    then p_from
                    else s.first_at
               end                                           as t0,
               least(p_to, now() + interval '1 millisecond') as t1
        from (select location_source, min(observed_at) as first_at from obs group by location_source) s
    ),
    rate as (
        select s.location_source,
               s.t0,
               s.t1,
               public.fn_setting_num('expected_interval_s') as default_s,
               coalesce(public.fn_setting_num('expected_interval_s:' || s.location_source),
                        public.fn_setting_num('expected_interval_s')) as own_s,
               -- When own_s took over, kept inside [t0, t1].
               least(s.t1, greatest(s.t0, coalesce(
                   (public.fn_setting('expected_interval_since:' || s.location_source) #>> '{}')::timestamptz,
                   s.t0))) as since
        from span s
    )
    select o.location_source,
           count(*)::integer,
           ceil(extract(epoch from r.since - r.t0) / r.default_s
                + extract(epoch from r.t1 - r.since) / r.own_s)::integer,
           count(o.err_m)::integer,
           avg(o.err_m),
           percentile_cont(0.5)  within group (order by o.err_m),
           percentile_cont(0.95) within group (order by o.err_m),
           stddev_samp(o.err_m),
           min(o.err_m),
           max(o.err_m),
           avg(case when o.err_m is null or o.accuracy_radius_m is null then null
                    when o.err_m <= o.accuracy_radius_m then 1.0 else 0.0 end),
           percentile_cont(0.5)  within group (order by o.latency_s),
           percentile_cont(0.95) within group (order by o.latency_s)
    from obs o
    join rate r using (location_source)
    group by o.location_source, r.t0, r.t1, r.since, r.default_s, r.own_s
$$;

create or replace function public.fn_source_comparison(p_device_id uuid, p_from timestamptz, p_to timestamptz)
returns jsonb
language sql
stable
set search_path = ''
as $$
    with pairs as (
        select extensions.ST_Distance(a.location, b.location) as d_m
        from public.location_observations a
        cross join lateral (
            select x.location
            from public.location_observations x
            where x.device_id = a.device_id
              and x.location_source = 'ip:ip2location-lite'
              and x.observed_at between a.observed_at - interval '150 seconds' and a.observed_at + interval '150 seconds'
            order by abs(extract(epoch from x.observed_at - a.observed_at))
            limit 1
        ) b
        where a.device_id = p_device_id
          and a.location_source = 'ip:maxmind-geolite2'
          and a.observed_at >= p_from and a.observed_at < p_to
    )
    select jsonb_build_object(
        'sources', jsonb_build_array('ip:maxmind-geolite2', 'ip:ip2location-lite'),
        'pairs', count(*),
        'distance_median_m', round((percentile_cont(0.5) within group (order by d_m))::numeric, 1),
        'distance_p95_m',    round((percentile_cont(0.95) within group (order by d_m))::numeric, 1),
        'distance_max_m',    round(max(d_m)::numeric, 1)
    )
    from pairs
$$;

create or replace function public.fn_spatial_metrics(p_device_alias text, p_window text default '7d', p_radius_m integer default 5000)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
    dev     public.devices;
    t_from  timestamptz;
    t_to    timestamptz := now();
    res_m   double precision := public.fn_setting_num('public_distance_resolution_m');
    grid    double precision := public.fn_setting_num('public_grid_deg');
begin
    t_from := case p_window
        when '24h' then now() - interval '24 hours'
        when '7d'  then now() - interval '7 days'
        when '30d' then now() - interval '30 days'
        when 'all' then '-infinity'::timestamptz
    end;
    if t_from is null then
        raise exception 'window not allowed' using errcode = '22023';
    end if;

    select * into dev from public.devices where alias = p_device_alias;
    if not found then
        raise exception 'unknown device' using errcode = 'P0002';
    end if;

    return jsonb_build_object(
        'generated_at', now(),
        'window', p_window,
        'device', jsonb_build_object('alias', dev.alias, 'is_synthetic', dev.is_synthetic, 'last_seen_at', dev.last_seen_at),
        'geofence_status', public.fn_public_geofence_status(p_device_alias, p_radius_m),
        'error_by_source', coalesce((
            select jsonb_agg(jsonb_build_object(
                       'source', s.location_source,
                       'n', s.n,
                       'expected_n', s.expected_n,
                       'completeness', round(least(s.n::numeric / nullif(s.expected_n, 0), 1), 4),
                       'n_with_reference', s.n_with_reference,
                       'mean_m',   round(s.err_mean_m::numeric / res_m) * res_m,
                       'median_m', round(s.err_median_m::numeric / res_m) * res_m,
                       'p95_m',    round(s.err_p95_m::numeric / res_m) * res_m,
                       'std_m',    round(s.err_std_m::numeric / res_m) * res_m,
                       'accuracy_coverage', round(s.accuracy_coverage::numeric, 4),
                       'ingest_latency_p50_s', round(s.ingest_latency_p50_s::numeric, 2),
                       'ingest_latency_p95_s', round(s.ingest_latency_p95_s::numeric, 2)
                   ) order by s.location_source)
            from public.fn_error_stats(dev.id, t_from, t_to) s
        ), '[]'::jsonb),
        'geofence_classification', jsonb_build_object(
            'all_sources', public.fn_geofence_confusion(dev.id, t_from, t_to),
            'ip:maxmind-geolite2', public.fn_geofence_confusion(dev.id, t_from, t_to, 'ip:maxmind-geolite2'),
            'ip:ip2location-lite', public.fn_geofence_confusion(dev.id, t_from, t_to, 'ip:ip2location-lite'),
            'design', jsonb_build_object(
                'radii_m', public.fn_setting('eval_radii_m'),
                'center_offsets_m', public.fn_setting('eval_offsets_m'),
                'bearings_deg', jsonb_build_array(0, 90, 180, 270)
            )
        ),
        'source_comparison', public.fn_source_comparison(dev.id, t_from, t_to),
        'events', coalesce((
            select jsonb_object_agg(event_type, n)
            from (select s.event_type, count(*) as n
                  from public.spatial_events s
                  left join public.location_observations o on o.id = s.observation_id
                  where s.device_id = dev.id and s.occurred_at >= t_from and s.occurred_at < t_to
                    -- Neither raised by a withdrawn estimate nor compared with one.
                    and o.location_source is distinct from 'ip:ipapi'
                    and not coalesce(s.details -> 'sources' ? 'ip:ipapi', false)
                  group by s.event_type) e
        ), '{}'::jsonb),
        'daily', coalesce((
            select jsonb_agg(jsonb_build_object(
                       'day', r.day, 'source', r.location_source, 'n', r.n, 'expected_n', r.expected_n,
                       'median_m', round(r.err_median_m::numeric / res_m) * res_m,
                       'p95_m', round(r.err_p95_m::numeric / res_m) * res_m
                   ) order by r.day, r.location_source)
            from public.daily_rollups r
            where r.device_id = dev.id and r.day >= (now() - interval '365 days')::date
              and r.location_source <> 'ip:ipapi'
        ), '[]'::jsonb),
        'benchmarks', coalesce((
            select jsonb_agg(jsonb_build_object('params', e.params, 'metrics', e.metrics, 'run_at', e.run_at, 'is_synthetic', e.is_synthetic)
                             order by (e.params ->> 'n_points')::integer, (e.params ->> 'radius_m')::integer)
            from (select distinct on (params ->> 'n_points', params ->> 'radius_m') *
                  from public.experiment_results
                  where experiment = 'spatial_index_benchmark'
                  order by params ->> 'n_points', params ->> 'radius_m', run_at desc) e
        ), '[]'::jsonb),
        'privacy', jsonb_build_object(
            'grid_resolution_deg', grid,
            'grid_resolution_lat_m', round((grid * 111320)::numeric),
            'distance_resolution_m', res_m,
            'time_resolution', '5 minutes'
        ),
        'storage', public.fn_storage_status()
    );
end;
$$;

create or replace function public.fn_research_export(p_device_alias text, p_from timestamptz, p_to timestamptz)
returns table (
    observed_bin       timestamptz,
    location_source    text,
    error_m            double precision,
    accuracy_radius_m  double precision,
    ingest_latency_s   double precision,
    is_synthetic       boolean
)
language sql
stable
security definer
set search_path = ''
as $$
    select to_timestamp(floor(extract(epoch from o.observed_at) / 300) * 300),
           o.location_source,
           round(extensions.ST_Distance(o.location, public.fn_reference_at(o.device_id, o.observed_at)) / 100) * 100,
           o.accuracy_radius_m,
           round(extract(epoch from o.received_at - o.observed_at)::numeric, 0)::double precision,
           o.is_synthetic
    from public.location_observations o
    join public.devices d on d.id = o.device_id
    where d.alias = p_device_alias
      and o.observed_at >= p_from and o.observed_at < p_to
      and o.location_source not in ('reference', 'ip:ipapi')
    order by 1, 2
$$;
