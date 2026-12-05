-- Fix: expected report count. Slots are counted in the half-open interval
-- [t0, t1), so a full UTC day expects 288 reports, not 289.

-- Per-source error statistics, completeness and ingestion latency.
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
          and o.location_source <> 'reference'
    ),
    span as (
        -- Expected reports: 5-minute slots in [t0, t1), from the later of
        -- window start / first report to the earlier of window end / now
        -- (now + 1 ms so a report made exactly now counts).
        select location_source,
               greatest(p_from, min(observed_at))            as t0,
               least(p_to, now() + interval '1 millisecond') as t1
        from obs
        group by location_source
    )
    select o.location_source,
           count(*)::integer,
           ceil(extract(epoch from s.t1 - s.t0) / public.fn_setting_num('expected_interval_s'))::integer,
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
