-- Statistics: geolocation error, geofence classification, completeness,
-- ingestion latency, source comparison, storage status and the combined
-- public metrics document.
--
-- Geolocation error of an estimate p_hat_t is e_t = d_geo(p_hat_t, p_ref): the
-- geodesic distance (ST_Distance on geography, metres) to the reference
-- location valid at the time of the observation.

-- Evaluation geofence centres around a reference point: the point itself and
-- 4 bearings (0, 90, 180, 270 degrees) at each configured offset (ST_Project).
create function public.fn_eval_centers(p_ref extensions.geography)
returns table (center extensions.geography, offset_m double precision, bearing_deg double precision)
language sql
stable
set search_path = ''
as $$
    select case when off.m = 0 then p_ref else extensions.ST_Project(p_ref, off.m, radians(b.deg)) end,
           off.m,
           case when off.m = 0 then null else b.deg end
    from (select value::double precision as m from jsonb_array_elements_text(public.fn_setting('eval_offsets_m'))) off
    cross join (values (0.0), (90.0), (180.0), (270.0)) b(deg)
    where off.m > 0 or b.deg = 0
$$;

-- Geofence classification experiment. For every evaluation geofence
-- (centre x radius) the true answer is "is the reference inside?" and the
-- prediction is "is the estimate inside?" (both ST_DWithin). Distinct
-- (estimate, reference) pairs are evaluated once and weighted by their count,
-- since IP geolocation repeats the same few points.
-- Returns {"<radius>": {tp, fp, tn, fn, accuracy, precision, recall}}.
create function public.fn_geofence_confusion(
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
          and o.location_source <> 'reference'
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

-- Per-source error statistics, completeness and ingestion latency.
create function public.fn_error_stats(p_device_id uuid, p_from timestamptz, p_to timestamptz)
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
          and o.location_source <> 'reference'
    ),
    span as (
        -- Expected reports: from the later of window start / first report,
        -- to the earlier of window end / now.
        select location_source,
               greatest(p_from, min(observed_at)) as t0,
               least(p_to, now())                 as t1
        from obs
        group by location_source
    )
    select o.location_source,
           count(*)::integer,
           (floor(extract(epoch from s.t1 - s.t0) / public.fn_setting_num('expected_interval_s')) + 1)::integer,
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
    join span s using (location_source)
    group by o.location_source, s.t0, s.t1
$$;

-- Distance between near-simultaneous (+-150 s) estimates of the two IP sources.
create function public.fn_source_comparison(p_device_id uuid, p_from timestamptz, p_to timestamptz)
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
              and x.location_source = 'ip:ipapi'
              and x.observed_at between a.observed_at - interval '150 seconds' and a.observed_at + interval '150 seconds'
            order by abs(extract(epoch from x.observed_at - a.observed_at))
            limit 1
        ) b
        where a.device_id = p_device_id
          and a.location_source = 'ip:maxmind-geolite2'
          and a.observed_at >= p_from and a.observed_at < p_to
    )
    select jsonb_build_object(
        'sources', jsonb_build_array('ip:maxmind-geolite2', 'ip:ipapi'),
        'pairs', count(*),
        'distance_median_m', round((percentile_cont(0.5) within group (order by d_m))::numeric, 1),
        'distance_p95_m',    round((percentile_cont(0.95) within group (order by d_m))::numeric, 1),
        'distance_max_m',    round(max(d_m)::numeric, 1)
    )
    from pairs
$$;

-- Reusable space inside the telemetry tables (deleted rows awaiting reuse).
-- DELETE does not shrink pg_database_size, so the storage budget is judged on
-- effective usage = database size - reusable space. Heap space comes from
-- pgstattuple_approx; index space is estimated in the same proportion. If
-- pgstattuple is unavailable the caller falls back to hysteresis.
create function public.fn_storage_estimate()
returns table (method text, db_size_bytes bigint, reusable_bytes bigint)
language plpgsql
security definer
set search_path = ''
as $$
begin
    db_size_bytes := pg_database_size(current_database());
    begin
        select coalesce(sum(
                   (s.approx_free_space + s.dead_tuple_len)
                   * (1 + pg_indexes_size(t.rel)::double precision / nullif(s.table_len, 0))
               ), 0)::bigint
          into reusable_bytes
        from unnest(array[
                 'public.location_observations',
                 'public.spatial_events',
                 'public.device_status',
                 'public.device_nonces'
             ]::regclass[]) as t(rel)
        cross join lateral extensions.pgstattuple_approx(t.rel) s;
        method := 'pgstattuple_approx';
    exception when others then
        reusable_bytes := 0;
        method := 'hysteresis';
    end;
    return next;
end;
$$;

-- Storage budget status for the dashboard.
create function public.fn_storage_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    est     record;
    budget  double precision := public.fn_setting_num('storage_budget_bytes');
    last    public.storage_maintenance_log;
begin
    select * into est from public.fn_storage_estimate();
    select * into last from public.storage_maintenance_log order by run_at desc limit 1;
    return jsonb_build_object(
        'budget_bytes', budget::bigint,
        'db_size_bytes', est.db_size_bytes,
        'effective_used_bytes', est.db_size_bytes - est.reusable_bytes,
        'used_ratio', round(((est.db_size_bytes - est.reusable_bytes) / budget)::numeric, 4),
        'high_water', public.fn_setting_num('storage_high_water'),
        'low_water', public.fn_setting_num('storage_low_water'),
        'method', est.method,
        'oldest_raw_observation', (select min(observed_at) from public.location_observations),
        'last_purge', case when last.id is null then null else jsonb_build_object(
            'run_at', last.run_at, 'rows_deleted', last.rows_deleted, 'oldest_remaining', last.oldest_remaining) end
    );
end;
$$;

-- The public metrics document for one device.
-- p_window: '24h' | '7d' | '30d' | 'all'; p_radius_m: one of eval_radii_m.
create function public.fn_spatial_metrics(p_device_alias text, p_window text default '7d', p_radius_m integer default 5000)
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
            'ip:ipapi', public.fn_geofence_confusion(dev.id, t_from, t_to, 'ip:ipapi'),
            'design', jsonb_build_object(
                'radii_m', public.fn_setting('eval_radii_m'),
                'center_offsets_m', public.fn_setting('eval_offsets_m'),
                'bearings_deg', jsonb_build_array(0, 90, 180, 270)
            )
        ),
        'source_comparison', public.fn_source_comparison(dev.id, t_from, t_to),
        'events', coalesce((
            select jsonb_object_agg(event_type, n)
            from (select event_type, count(*) as n
                  from public.spatial_events
                  where device_id = dev.id and occurred_at >= t_from and occurred_at < t_to
                  group by event_type) e
        ), '{}'::jsonb),
        'daily', coalesce((
            select jsonb_agg(jsonb_build_object(
                       'day', r.day, 'source', r.location_source, 'n', r.n, 'expected_n', r.expected_n,
                       'median_m', round(r.err_median_m::numeric / res_m) * res_m,
                       'p95_m', round(r.err_p95_m::numeric / res_m) * res_m
                   ) order by r.day, r.location_source)
            from public.daily_rollups r
            where r.device_id = dev.id and r.day >= (now() - interval '365 days')::date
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

-- Write daily rollups for one UTC day. Existing rows are kept unless
-- p_force, so a day that has been partly purged is never recomputed.
create function public.fn_rollup_day(p_day date, p_force boolean default false)
returns integer
language plpgsql
set search_path = ''
as $$
declare
    dev     record;
    s       record;
    t0      timestamptz := p_day::timestamp at time zone 'UTC';
    t1      timestamptz := (p_day + 1)::timestamp at time zone 'UTC';
    written integer := 0;
    rc      integer;
begin
    for dev in
        select distinct d.id, d.is_synthetic
        from public.devices d
        join public.location_observations o on o.device_id = d.id
        where o.observed_at >= t0 and o.observed_at < t1
    loop
        for s in select * from public.fn_error_stats(dev.id, t0, t1) loop
            insert into public.daily_rollups as r (
                day, device_id, location_source, n, expected_n, n_with_reference,
                err_mean_m, err_median_m, err_p95_m, err_std_m, err_min_m, err_max_m,
                accuracy_coverage, geofence_confusion, ingest_latency_p50_s, ingest_latency_p95_s, is_synthetic
            ) values (
                p_day, dev.id, s.location_source, s.n, s.expected_n, s.n_with_reference,
                s.err_mean_m, s.err_median_m, s.err_p95_m, s.err_std_m, s.err_min_m, s.err_max_m,
                s.accuracy_coverage, public.fn_geofence_confusion(dev.id, t0, t1, s.location_source),
                s.ingest_latency_p50_s, s.ingest_latency_p95_s, dev.is_synthetic
            )
            on conflict (day, device_id, location_source) do update set
                n = excluded.n, expected_n = excluded.expected_n, n_with_reference = excluded.n_with_reference,
                err_mean_m = excluded.err_mean_m, err_median_m = excluded.err_median_m, err_p95_m = excluded.err_p95_m,
                err_std_m = excluded.err_std_m, err_min_m = excluded.err_min_m, err_max_m = excluded.err_max_m,
                accuracy_coverage = excluded.accuracy_coverage, geofence_confusion = excluded.geofence_confusion,
                ingest_latency_p50_s = excluded.ingest_latency_p50_s, ingest_latency_p95_s = excluded.ingest_latency_p95_s,
                is_synthetic = excluded.is_synthetic, computed_at = now()
            where p_force;
            get diagnostics rc = row_count;
            written := written + rc;
        end loop;
    end loop;
    return written;
end;
$$;
