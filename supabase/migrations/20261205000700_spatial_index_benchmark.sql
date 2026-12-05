-- Spatial index benchmark: GiST index vs sequential scan for ST_DWithin
-- radius queries on synthetic points. One (n_points, radius) combination per
-- call, so each call stays short. Points are generated deterministically
-- (setseed) inside a bounding box around Taiwan, timed with
-- EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON), and the scratch table is truncated
-- afterwards. Results are stored in experiment_results with is_synthetic = true.

create function public.fn_run_spatial_benchmark(
    p_n_points integer,
    p_radius_m integer,
    p_repeats integer default 15,
    p_seed double precision default 0.42
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
    centers      extensions.geography[];
    c            extensions.geography;
    mode         text;
    sql          text;
    plan         jsonb;
    plan_gist    jsonb;
    plan_seq     jsonb;
    t_gist       double precision[] := '{}';
    t_seq        double precision[] := '{}';
    matched      double precision;
    table_bytes  bigint;
    index_bytes  bigint;
    metrics      jsonb;
    params       jsonb;
begin
    if p_n_points not between 1000 and 500000 then
        raise exception 'n_points must be between 1000 and 500000' using errcode = '22023';
    end if;
    if p_radius_m not between 100 and 100000 then
        raise exception 'radius_m must be between 100 and 100000' using errcode = '22023';
    end if;
    if p_repeats not between 3 and 50 then
        raise exception 'repeats must be between 3 and 50' using errcode = '22023';
    end if;

    perform setseed(p_seed);

    truncate public.bench_points;
    insert into public.bench_points (location)
    select extensions.ST_SetSRID(extensions.ST_MakePoint(119.3 + random() * 2.9, 21.8 + random() * 3.6), 4326)::extensions.geography
    from generate_series(1, p_n_points);
    analyze public.bench_points;

    table_bytes := pg_relation_size('public.bench_points');
    index_bytes := pg_relation_size('public.bench_points_gix');

    select array_agg(extensions.ST_SetSRID(extensions.ST_MakePoint(120.0 + random() * 1.8, 22.6 + random() * 2.4), 4326)::extensions.geography)
      into centers
    from generate_series(1, p_repeats);

    foreach mode in array array['gist', 'seqscan'] loop
        perform set_config('enable_indexscan',  case when mode = 'gist' then 'on' else 'off' end, true);
        perform set_config('enable_bitmapscan', case when mode = 'gist' then 'on' else 'off' end, true);

        foreach c in array centers loop
            sql := format(
                'explain (analyze, buffers, format json) '
                'select count(*) from public.bench_points where extensions.ST_DWithin(location, %L::extensions.geography, %s)',
                extensions.ST_AsEWKT(c), p_radius_m);
            execute sql into plan;
            if mode = 'gist' then
                t_gist := t_gist || (plan -> 0 ->> 'Execution Time')::double precision;
                plan_gist := coalesce(plan_gist, plan);
            else
                t_seq := t_seq || (plan -> 0 ->> 'Execution Time')::double precision;
                plan_seq := coalesce(plan_seq, plan);
            end if;
        end loop;
    end loop;

    perform set_config('enable_indexscan', 'on', true);
    perform set_config('enable_bitmapscan', 'on', true);

    select avg(n) into matched
    from unnest(centers) as cc(center)
    cross join lateral (
        select count(*) as n from public.bench_points b where extensions.ST_DWithin(b.location, cc.center, p_radius_m)
    ) q;

    params := jsonb_build_object(
        'n_points', p_n_points, 'radius_m', p_radius_m, 'repeats', p_repeats, 'seed', p_seed,
        'bbox', jsonb_build_array(119.3, 21.8, 122.2, 25.4),
        'query', 'select count(*) from bench_points where ST_DWithin(location, :center, :radius_m)'
    );

    metrics := jsonb_build_object(
        'gist', (select jsonb_build_object(
                     'p50_ms', round((percentile_cont(0.5) within group (order by x))::numeric, 3),
                     'p95_ms', round((percentile_cont(0.95) within group (order by x))::numeric, 3),
                     'mean_ms', round(avg(x)::numeric, 3))
                 from unnest(t_gist) x),
        'seqscan', (select jsonb_build_object(
                     'p50_ms', round((percentile_cont(0.5) within group (order by x))::numeric, 3),
                     'p95_ms', round((percentile_cont(0.95) within group (order by x))::numeric, 3),
                     'mean_ms', round(avg(x)::numeric, 3))
                 from unnest(t_seq) x),
        'speedup_p50', round(((select percentile_cont(0.5) within group (order by x) from unnest(t_seq) x)
                            / nullif((select percentile_cont(0.5) within group (order by x) from unnest(t_gist) x), 0))::numeric, 2),
        'rows_matched_mean', round(matched::numeric, 1),
        'gist_plan_used_index', plan_gist::text like '%bench_points_gix%',
        'seqscan_plan_used_seq_scan', plan_seq::text like '%Seq Scan%',
        'table_bytes', table_bytes,
        'index_bytes', index_bytes
    );

    insert into public.experiment_results (experiment, params, metrics, plan_json, is_synthetic)
    values ('spatial_index_benchmark', params, metrics,
            jsonb_build_object('gist', plan_gist, 'seqscan', plan_seq), true);

    truncate public.bench_points;

    return jsonb_build_object('params', params, 'metrics', metrics);
end;
$$;
