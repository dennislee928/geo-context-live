-- Core telemetry tables.

-- Registered devices. Each one signs its requests with its own Ed25519 key;
-- only the 32-byte public key is stored here.
create table public.devices (
    id            uuid primary key default gen_random_uuid(),
    name          text not null,
    alias         text not null unique check (alias ~ '^[a-z0-9][a-z0-9-]{1,30}$'),
    public_key    bytea not null unique check (octet_length(public_key) = 32),
    is_active     boolean not null default true,
    is_synthetic  boolean not null default false,
    created_at    timestamptz not null default now(),
    last_seen_at  timestamptz
);
comment on column public.devices.alias is 'Public display name; the only device identifier ever returned publicly.';

-- Replay protection: a nonce may be used once per device. Rows older than the
-- signature time window (5 minutes) are useless and purged every 10 minutes.
create table public.device_nonces (
    device_id    uuid not null references public.devices (id) on delete cascade,
    nonce        text not null check (nonce ~ '^[0-9a-f]{32}$'),
    received_at  timestamptz not null default now(),
    primary key (device_id, nonce)
);
create index device_nonces_received_at_idx on public.device_nonces (received_at);

-- Known reference location per device, used as ground truth for error analysis.
-- PRIVATE: never returned by any public endpoint. Must be a consented,
-- non-residential place (see docs/PRIVACY.md).
create table public.reference_locations (
    id            bigint generated always as identity primary key,
    device_id     uuid not null references public.devices (id) on delete cascade,
    label         text not null,
    location      extensions.geography(point, 4326) not null,
    valid_from    timestamptz not null default '-infinity',
    valid_to      timestamptz not null default 'infinity',
    consent_note  text not null check (length(consent_note) > 0),
    check (valid_from < valid_to)
);
create index reference_locations_device_idx on public.reference_locations (device_id, valid_from desc);

-- Location estimates reported by devices (the main time series).
create table public.location_observations (
    id                 bigint generated always as identity primary key,
    device_id          uuid not null references public.devices (id) on delete cascade,
    observed_at        timestamptz not null,
    received_at        timestamptz not null default now(),
    location           extensions.geography(point, 4326) not null,
    location_source    text not null check (location_source in ('ip:maxmind-geolite2', 'ip:ipapi', 'reference', 'gnss')),
    -- NULL when the provider gives no uncertainty: never invent one.
    accuracy_radius_m  double precision check (accuracy_radius_m >= 0),
    -- Provider context (city, country, ASN...). Never an IP address.
    provider_meta      jsonb not null default '{}'::jsonb check (not (provider_meta ? 'ip')),
    is_synthetic       boolean not null default false,
    -- Idempotent retries from the agent's offline queue; also serves
    -- per-device time-ordered scans.
    unique (device_id, observed_at, location_source)
);
create index location_observations_gix on public.location_observations using gist (location);

-- Geofences. In this project they are centred on the device's reference
-- location; `area` is the buffered polygon, kept in sync by a trigger.
create table public.geofences (
    id          bigint generated always as identity primary key,
    device_id   uuid not null references public.devices (id) on delete cascade,
    name        text not null,
    center      extensions.geography(point, 4326) not null,
    radius_m    double precision not null check (radius_m > 0),
    area        extensions.geography(polygon, 4326),
    is_active   boolean not null default true,
    created_at  timestamptz not null default now(),
    unique (device_id, radius_m)
);
create index geofences_area_gix on public.geofences using gist (area);

create function public.tg_geofence_area()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    new.area := extensions.ST_Buffer(new.center, new.radius_m, 'quad_segs=32')::extensions.geography(polygon, 4326);
    return new;
end;
$$;

create trigger geofences_area
before insert or update of center, radius_m on public.geofences
for each row execute function public.tg_geofence_area();

-- Spatial events derived from observations.
create table public.spatial_events (
    id              bigint generated always as identity primary key,
    device_id       uuid not null references public.devices (id) on delete cascade,
    observation_id  bigint references public.location_observations (id) on delete cascade,
    geofence_id     bigint references public.geofences (id) on delete cascade,
    event_type      text not null check (event_type in ('geofence_enter', 'geofence_exit', 'implausible_jump', 'source_disagreement')),
    details         jsonb not null default '{}'::jsonb,
    occurred_at     timestamptz not null
);
create index spatial_events_device_idx on public.spatial_events (device_id, occurred_at desc);
create index spatial_events_observation_idx on public.spatial_events (observation_id);

-- Device health reported alongside each location report.
create table public.device_status (
    device_id      uuid not null references public.devices (id) on delete cascade,
    observed_at    timestamptz not null,
    uptime_s       bigint check (uptime_s >= 0),
    cpu_temp_c     real,
    load1          real check (load1 >= 0),
    queue_depth    integer check (queue_depth >= 0),
    agent_version  text,
    primary key (device_id, observed_at)
);
