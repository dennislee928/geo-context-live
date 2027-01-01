-- Fix: expected report count.
--
-- 1. Each source has its own interval. The agent now asks ipapi.co every 20
--    minutes (its free plan allows 100 lookups a day), MaxMind every 5.
-- 2. A gap at the start of a window counts. The count used to begin at the
--    first report inside the window, hiding e.g. a morning without reports.
--
-- `expected_interval_s:<source>` overrides `expected_interval_s` from
-- `expected_interval_since:<source>` on; before that the default applies, so
-- earlier days are still judged by the rate the agent had then. Stored
-- daily_rollups are not recomputed.

insert into public.app_settings (key, value, description) values
    ('expected_interval_s:ip:ipapi', '1200',
     'Expected reporting interval of ip:ipapi (20 minutes).'),
    ('expected_interval_since:ip:ipapi', to_jsonb(now()),
     'When ip:ipapi changed to its own interval. Set to the time the agent was upgraded.');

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
