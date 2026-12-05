-- Tables for long-term statistics, storage maintenance and experiments.

-- One row per day x device x source. Written before raw rows are purged so
-- long-term statistics survive the capacity-driven retention. Never purged.
create table public.daily_rollups (
    day                   date not null,
    device_id             uuid not null references public.devices (id) on delete cascade,
    location_source       text not null,
    n                     integer not null,
    expected_n            integer not null,
    n_with_reference      integer not null,
    err_mean_m            double precision,
    err_median_m          double precision,
    err_p95_m             double precision,
    err_std_m             double precision,
    err_min_m             double precision,
    err_max_m             double precision,
    accuracy_coverage     double precision,  -- share of estimates whose error <= reported accuracy radius
    geofence_confusion    jsonb not null default '{}'::jsonb,
    ingest_latency_p50_s  double precision,
    ingest_latency_p95_s  double precision,
    is_synthetic          boolean not null,
    computed_at           timestamptz not null default now(),
    primary key (day, device_id, location_source)
);

-- One row per storage-budget run that deleted something (plus manual runs).
create table public.storage_maintenance_log (
    id                    bigint generated always as identity primary key,
    run_at                timestamptz not null default now(),
    trigger               text not null check (trigger in ('cron', 'manual', 'test')),
    method                text not null check (method in ('pgstattuple_approx', 'hysteresis')),
    db_size_bytes         bigint not null,
    reusable_bytes        bigint not null,
    effective_used_bytes  bigint not null,
    high_water_bytes      bigint not null,
    low_water_bytes       bigint not null,
    rows_deleted          jsonb not null default '{}'::jsonb,
    days_rolled_up        integer not null default 0,
    oldest_remaining      timestamptz,
    note                  text
);

-- Results of experiments such as the GiST vs sequential-scan benchmark.
create table public.experiment_results (
    id            bigint generated always as identity primary key,
    experiment    text not null,
    params        jsonb not null,
    metrics       jsonb not null,
    plan_json     jsonb,
    is_synthetic  boolean not null,
    run_at        timestamptz not null default now()
);
create index experiment_results_idx on public.experiment_results (experiment, run_at desc);

-- Scratch table for the spatial index benchmark. UNLOGGED (no WAL) and
-- truncated after every run so it never uses the storage budget.
create unlogged table public.bench_points (
    id        bigint generated always as identity primary key,
    location  extensions.geography(point, 4326) not null
);
create index bench_points_gix on public.bench_points using gist (location);
