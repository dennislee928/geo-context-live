-- Capacity-driven retention for the Supabase Free plan (500 MB database).
--
-- Telemetry is kept indefinitely until effective usage reaches the high-water
-- mark (80% of the budget). The oldest observations, with their events and
-- device status, are then deleted in batches until usage is estimated to be
-- back at the low-water mark (70%). Days are rolled up into daily_rollups
-- before any of their rows are deleted, so long-term statistics survive.
--
-- Effective usage = pg_database_size - reusable space (see
-- fn_storage_estimate). Deleted rows become reusable space, so a run never
-- deletes the same headroom twice. Without pgstattuple, a hysteresis rule
-- applies: no new purge until the database has grown 5% past the size it had
-- at the last purge.

create function public.fn_enforce_storage_budget(p_trigger text default 'cron')
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
    est          record;
    last         public.storage_maintenance_log;
    budget       double precision := public.fn_setting_num('storage_budget_bytes');
    high_water   bigint;
    low_water    bigint;
    effective    bigint;
    to_free      double precision;
    freed        double precision := 0;
    per_row      double precision;
    batch_size   constant integer := 5000;
    ids          bigint[];
    cutoff       timestamptz;
    d            date;
    k            integer;
    n_obs        integer := 0;
    n_events     integer := 0;
    n_status     integer := 0;
    n_days       integer := 0;
    n_nonces     integer := 0;
    oldest       timestamptz;
    result       jsonb;
begin
    delete from public.device_nonces where received_at < now() - interval '10 minutes';
    get diagnostics n_nonces = row_count;

    select * into est from public.fn_storage_estimate();
    high_water := (budget * public.fn_setting_num('storage_high_water'))::bigint;
    low_water  := (budget * public.fn_setting_num('storage_low_water'))::bigint;
    effective  := est.db_size_bytes - est.reusable_bytes;

    if est.method = 'hysteresis' then
        select * into last
        from public.storage_maintenance_log
        where coalesce((rows_deleted ->> 'location_observations')::integer, 0) > 0
        order by run_at desc
        limit 1;
        if last.id is not null and est.db_size_bytes < last.db_size_bytes * 1.05 then
            return jsonb_build_object('action', 'none', 'reason', 'hysteresis', 'method', est.method,
                                      'db_size_bytes', est.db_size_bytes, 'last_purge_db_size_bytes', last.db_size_bytes);
        end if;
    end if;

    if effective < high_water then
        return jsonb_build_object('action', 'none', 'reason', 'below high water', 'method', est.method,
                                  'effective_used_bytes', effective, 'high_water_bytes', high_water);
    end if;

    to_free := effective - low_water;

    -- Average footprint of one observation including indexes and its share
    -- of events and device status.
    per_row := (pg_total_relation_size('public.location_observations')
              + pg_total_relation_size('public.spatial_events')
              + pg_total_relation_size('public.device_status'))::double precision
             / greatest((select count(*) from public.location_observations), 1);

    while freed < to_free loop
        select array_agg(id), max(observed_at)
          into ids, cutoff
        from (select id, observed_at
              from public.location_observations
              order by observed_at, id
              limit batch_size) v;

        exit when ids is null;

        -- Roll up every day this batch touches before deleting from it.
        for d in
            select distinct (observed_at at time zone 'UTC')::date
            from public.location_observations
            where id = any (ids)
        loop
            n_days := n_days + (public.fn_rollup_day(d) > 0)::integer;
        end loop;

        delete from public.spatial_events where observation_id = any (ids) or (observation_id is null and occurred_at <= cutoff);
        get diagnostics k = row_count;
        n_events := n_events + k;

        delete from public.location_observations where id = any (ids);
        get diagnostics k = row_count;
        n_obs := n_obs + k;

        delete from public.device_status where observed_at <= cutoff;
        get diagnostics k = row_count;
        n_status := n_status + k;

        freed := freed + array_length(ids, 1) * per_row;
    end loop;

    select min(observed_at) into oldest from public.location_observations;

    insert into public.storage_maintenance_log (
        trigger, method, db_size_bytes, reusable_bytes, effective_used_bytes,
        high_water_bytes, low_water_bytes, rows_deleted, days_rolled_up, oldest_remaining, note
    ) values (
        p_trigger, est.method, est.db_size_bytes, est.reusable_bytes, effective,
        high_water, low_water,
        jsonb_build_object('location_observations', n_obs, 'spatial_events', n_events,
                           'device_status', n_status, 'device_nonces', n_nonces),
        n_days, oldest,
        format('estimated %s bytes freed of %s needed', round(freed), round(to_free))
    );

    result := jsonb_build_object(
        'action', 'purged', 'method', est.method,
        'effective_used_bytes', effective, 'high_water_bytes', high_water, 'low_water_bytes', low_water,
        'estimated_freed_bytes', round(freed),
        'rows_deleted', jsonb_build_object('location_observations', n_obs, 'spatial_events', n_events,
                                           'device_status', n_status, 'device_nonces', n_nonces),
        'days_rolled_up', n_days,
        'oldest_remaining', oldest
    );
    return result;
end;
$$;
