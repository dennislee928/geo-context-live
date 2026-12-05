-- Edge Functions reach the database through the Data API as service_role,
-- which otherwise inherits the authenticator's 8 s statement timeout. The
-- spatial index benchmark and a large purge need longer; 120 s stays under
-- the Edge Function wall-clock limit (150 s on the Free plan).
alter role service_role set statement_timeout = '120s';
notify pgrst, 'reload config';

-- Recompute geofence/anomaly events for one device over a time range, e.g.
-- after a geofence radius changes. Limited to 31 days per call.
create function public.fn_reevaluate_events(p_device_alias text, p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
    dev_id   uuid;
    deleted  integer;
    created  integer;
begin
    if p_to <= p_from or p_to - p_from > interval '31 days' then
        raise exception 'range must be positive and at most 31 days' using errcode = '22023';
    end if;

    select id into dev_id from public.devices where alias = p_device_alias;
    if dev_id is null then
        raise exception 'unknown device' using errcode = 'P0002';
    end if;

    delete from public.spatial_events
    where device_id = dev_id and occurred_at >= p_from and occurred_at < p_to;
    get diagnostics deleted = row_count;

    select coalesce(sum(public.fn_evaluate_geofence(id)), 0) into created
    from (select id from public.location_observations
          where device_id = dev_id and observed_at >= p_from and observed_at < p_to
          order by observed_at, id) o;

    return jsonb_build_object('events_deleted', deleted, 'events_created', created);
end;
$$;

revoke execute on function public.fn_reevaluate_events(text, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.fn_reevaluate_events(text, timestamptz, timestamptz) to service_role;
