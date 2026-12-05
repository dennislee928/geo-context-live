-- De-identified export for the research notebooks (Phase 5).
--
-- One row per observation, at the same resolution the public API uses:
-- time in 5-minute bins, error rounded to 100 m. No coordinates (neither the
-- estimate nor the reference), no provider metadata (city, ASN), no IP.
-- Readable by service_role and by the optional read-only research_reader role.

create function public.fn_research_export(p_device_alias text, p_from timestamptz, p_to timestamptz)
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
      and o.location_source <> 'reference'
    order by 1, 2
$$;

-- Geodesic distance between two public landmarks, for checking PostGIS
-- against an independent implementation (pyproj / GeographicLib).
create function public.fn_research_geodesic_check()
returns table (label text, lon1 double precision, lat1 double precision, lon2 double precision, lat2 double precision, distance_m double precision)
language sql
immutable
set search_path = ''
as $$
    select v.label, v.lon1, v.lat1, v.lon2, v.lat2,
           extensions.ST_Distance(
               extensions.ST_SetSRID(extensions.ST_MakePoint(v.lon1, v.lat1), 4326)::extensions.geography,
               extensions.ST_SetSRID(extensions.ST_MakePoint(v.lon2, v.lat2), 4326)::extensions.geography)
    from (values
        ('Taipei Main Station - Taipei 101', 121.5170, 25.0478, 121.5645, 25.0340),
        ('Taipei Main Station - Kaohsiung Station', 121.5170, 25.0478, 120.3025, 22.6394),
        ('Glasgow Central - Edinburgh Waverley', -4.2581, 55.8590, -3.1890, 55.9520),
        ('London King''s Cross - Taipei Main Station', -0.1239, 51.5308, 121.5170, 25.0478)
    ) as v(label, lon1, lat1, lon2, lat2)
$$;

revoke execute on function public.fn_research_export(text, timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function public.fn_research_geodesic_check() from public, anon, authenticated;
grant execute on function public.fn_research_export(text, timestamptz, timestamptz) to service_role;
grant execute on function public.fn_research_geodesic_check() to service_role;

-- Optional read-only login for exports: created without LOGIN. To use it,
-- an operator runs `alter role research_reader login password '...'` by hand;
-- the password is never stored in this repository.
do $$
begin
    if not exists (select 1 from pg_roles where rolname = 'research_reader') then
        create role research_reader nologin;
    end if;
end
$$;
grant usage on schema public to research_reader;
grant execute on function public.fn_research_export(text, timestamptz, timestamptz) to research_reader;
grant execute on function public.fn_research_geodesic_check() to research_reader;
grant select on public.daily_rollups, public.experiment_results to research_reader;
