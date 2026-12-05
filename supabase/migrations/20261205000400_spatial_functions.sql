-- Spatial functions: ingestion, geofence evaluation, uncertainty analysis and
-- the generalised public projections.

-- Reference location valid for a device at a point in time.
create function public.fn_reference_at(p_device_id uuid, p_at timestamptz)
returns extensions.geography
language sql
stable
set search_path = ''
as $$
    select r.location
    from public.reference_locations r
    where r.device_id = p_device_id
      and p_at >= r.valid_from
      and p_at < r.valid_to
    order by r.valid_from desc
    limit 1
$$;

-- UTM zone SRID (WGS 84 / UTM, EPSG:326xx north, 327xx south) for a point.
-- Used to measure areas in metres with ST_Transform.
create function public.fn_utm_srid(p_point extensions.geography)
returns integer
language sql
immutable
set search_path = ''
as $$
    select case when extensions.ST_Y(p_point::extensions.geometry) >= 0 then 32600 else 32700 end
         + least(60, floor((extensions.ST_X(p_point::extensions.geometry) + 180) / 6)::integer + 1)
$$;

-- Geofence and anomaly evaluation for one new observation.
-- Returns the number of spatial events recorded.
create function public.fn_evaluate_geofence(p_observation_id bigint)
returns integer
language plpgsql
set search_path = ''
as $$
declare
    o       public.location_observations;
    prev    public.location_observations;
    other   public.location_observations;
    g       public.geofences;
    n       integer := 0;
    inside_now  boolean;
    inside_prev boolean;
    dist_m      double precision;
    interval_s  double precision;
    speed_kmh   double precision;
begin
    select * into o from public.location_observations where id = p_observation_id;
    if not found or o.location_source = 'reference' then
        return 0;
    end if;

    -- Previous estimate from the same source.
    select * into prev
    from public.location_observations p
    where p.device_id = o.device_id
      and p.location_source = o.location_source
      and p.observed_at < o.observed_at
    order by p.observed_at desc
    limit 1;

    if prev.id is not null then
        -- Geofence transitions (ST_DWithin on geography: metres, spheroid).
        for g in select * from public.geofences where device_id = o.device_id and is_active loop
            inside_now  := extensions.ST_DWithin(o.location, g.center, g.radius_m);
            inside_prev := extensions.ST_DWithin(prev.location, g.center, g.radius_m);
            if inside_now <> inside_prev then
                insert into public.spatial_events (device_id, observation_id, geofence_id, event_type, details, occurred_at)
                values (
                    o.device_id, o.id, g.id,
                    case when inside_now then 'geofence_enter' else 'geofence_exit' end,
                    jsonb_build_object(
                        'source', o.location_source,
                        'radius_m', g.radius_m,
                        'distance_m', round(extensions.ST_Distance(o.location, g.center)::numeric, 1)
                    ),
                    o.observed_at
                );
                n := n + 1;
            end if;
        end loop;

        -- Implausible jump: implied speed between consecutive estimates.
        dist_m := extensions.ST_Distance(prev.location, o.location);
        interval_s := extract(epoch from o.observed_at - prev.observed_at);
        if interval_s > 0 then
            speed_kmh := dist_m / interval_s * 3.6;
            if speed_kmh > public.fn_setting_num('implausible_speed_kmh') then
                insert into public.spatial_events (device_id, observation_id, event_type, details, occurred_at)
                values (
                    o.device_id, o.id, 'implausible_jump',
                    jsonb_build_object(
                        'source', o.location_source,
                        'distance_m', round(dist_m::numeric, 1),
                        'interval_s', interval_s,
                        'speed_kmh', round(speed_kmh::numeric, 1)
                    ),
                    o.observed_at
                );
                n := n + 1;
            end if;
        end if;
    end if;

    -- Source disagreement: closest earlier-inserted estimate from another
    -- source within +-150 s (recorded once per pair, by the later row).
    select * into other
    from public.location_observations x
    where x.device_id = o.device_id
      and x.location_source not in (o.location_source, 'reference')
      and x.observed_at between o.observed_at - interval '150 seconds' and o.observed_at + interval '150 seconds'
      and x.id < o.id
    order by abs(extract(epoch from x.observed_at - o.observed_at))
    limit 1;

    if other.id is not null then
        dist_m := extensions.ST_Distance(o.location, other.location);
        if dist_m > public.fn_setting_num('source_disagreement_m') then
            insert into public.spatial_events (device_id, observation_id, event_type, details, occurred_at)
            values (
                o.device_id, o.id, 'source_disagreement',
                jsonb_build_object(
                    'sources', jsonb_build_array(other.location_source, o.location_source),
                    'distance_m', round(dist_m::numeric, 1)
                ),
                o.observed_at
            );
            n := n + 1;
        end if;
    end if;

    return n;
end;
$$;

-- Ingest a batch (1..50) of observations for an authenticated device.
-- Idempotent: rows already stored (same device, time, source) are skipped.
-- Items: {observed_at, lat, lon, source, accuracy_radius_m?, meta?}
create function public.fn_ingest_batch(p_device_id uuid, p_items jsonb, p_status jsonb default null)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
    dev        public.devices;
    item       jsonb;
    v_id       bigint;
    v_lat      double precision;
    v_lon      double precision;
    inserted   integer := 0;
    duplicates integer := 0;
    events     integer := 0;
    ids        bigint[] := '{}';
begin
    select * into dev from public.devices where id = p_device_id and is_active;
    if not found then
        raise exception 'unknown or inactive device' using errcode = '28000';
    end if;

    if jsonb_typeof(p_items) is distinct from 'array'
       or jsonb_array_length(p_items) not between 1 and 50 then
        raise exception 'items must be an array of 1 to 50 observations' using errcode = '22023';
    end if;

    -- Oldest first, so each row is evaluated against the one before it.
    for item in
        select value from jsonb_array_elements(p_items) order by (value ->> 'observed_at')::timestamptz
    loop
        v_lat := (item ->> 'lat')::double precision;
        v_lon := (item ->> 'lon')::double precision;
        if v_lat is null or v_lon is null or v_lat not between -90 and 90 or v_lon not between -180 and 180 then
            raise exception 'coordinates out of range' using errcode = '22023';
        end if;

        insert into public.location_observations
            (device_id, observed_at, location, location_source, accuracy_radius_m, provider_meta, is_synthetic)
        values (
            p_device_id,
            (item ->> 'observed_at')::timestamptz,
            extensions.ST_SetSRID(extensions.ST_MakePoint(v_lon, v_lat), 4326)::extensions.geography,
            item ->> 'source',
            (item ->> 'accuracy_radius_m')::double precision,
            coalesce(item -> 'meta', '{}'::jsonb),
            dev.is_synthetic
        )
        on conflict (device_id, observed_at, location_source) do nothing
        returning id into v_id;

        if v_id is null then
            duplicates := duplicates + 1;
        else
            inserted := inserted + 1;
            ids := ids || v_id;
            events := events + public.fn_evaluate_geofence(v_id);
        end if;
    end loop;

    if p_status is not null then
        insert into public.device_status (device_id, observed_at, uptime_s, cpu_temp_c, load1, queue_depth, agent_version)
        values (
            p_device_id,
            (p_status ->> 'observed_at')::timestamptz,
            (p_status ->> 'uptime_s')::bigint,
            (p_status ->> 'cpu_temp_c')::real,
            (p_status ->> 'load1')::real,
            (p_status ->> 'queue_depth')::integer,
            p_status ->> 'agent_version'
        )
        on conflict (device_id, observed_at) do nothing;
    end if;

    update public.devices set last_seen_at = now() where id = p_device_id;

    return jsonb_build_object('inserted', inserted, 'duplicates', duplicates, 'events', events, 'ids', to_jsonb(ids));
end;
$$;

-- How the uncertainty of one estimate relates to one geofence.
--   certainly_inside / certainly_outside: the whole uncertainty disc is on one side
--   ambiguous: the disc crosses the boundary; overlap_ratio says how much is inside
--   unknown: the provider reported no accuracy radius
-- Areas are measured in metres after ST_Transform to the local UTM zone.
create function public.fn_uncertainty_overlap(p_observation_id bigint, p_geofence_id bigint)
returns table (
    classification     text,
    distance_m         double precision,
    accuracy_radius_m  double precision,
    intersects         boolean,
    overlap_ratio      double precision,
    utm_srid           integer
)
language plpgsql
stable
set search_path = ''
as $$
declare
    o     public.location_observations;
    g     public.geofences;
    d     double precision;
    r     double precision;
    srid  integer;
    disc  extensions.geography;
    a     extensions.geometry;
    b     extensions.geometry;
begin
    select * into o from public.location_observations where id = p_observation_id;
    select * into g from public.geofences where id = p_geofence_id;
    if o.id is null or g.id is null then
        return;
    end if;

    d := extensions.ST_Distance(o.location, g.center);
    r := o.accuracy_radius_m;

    if r is null then
        return query select 'unknown'::text, d, null::double precision, null::boolean, null::double precision, null::integer;
        return;
    end if;

    srid := public.fn_utm_srid(g.center);
    disc := extensions.ST_Buffer(o.location, r, 'quad_segs=32');
    a := extensions.ST_Transform(disc::extensions.geometry, srid);
    b := extensions.ST_Transform(g.area::extensions.geometry, srid);

    return query select
        case
            when d + r <= g.radius_m then 'certainly_inside'
            when d - r >= g.radius_m then 'certainly_outside'
            else 'ambiguous'
        end,
        d,
        r,
        extensions.ST_Intersects(disc, g.area),
        extensions.ST_Area(extensions.ST_Intersection(a, b)) / nullif(extensions.ST_Area(a), 0),
        srid;
end;
$$;

-- Generalised view of observations: the only shape in which locations leave
-- the database. Time is binned to 5 minutes, positions snapped to a grid, and
-- distances to the (private) reference rounded. The reference itself and raw
-- coordinates are never exposed. security_invoker: RLS of the base tables applies.
create view public.public_observations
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
where o.location_source <> 'reference';

-- Latest generalised observations as a GeoJSON FeatureCollection.
create function public.fn_public_telemetry(p_device_alias text, p_limit integer default 288)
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
        where o.location_source <> 'reference'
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

-- Latest estimate per source, evaluated against a geofence of the given radius
-- around the reference location (ST_DWithin). Only rounded distances and the
-- classification are returned; never the reference coordinates.
create function public.fn_public_geofence_status(p_device_alias text, p_radius_m integer)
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
            from unnest(array['ip:maxmind-geolite2', 'ip:ipapi', 'gnss']) as src(name)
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
