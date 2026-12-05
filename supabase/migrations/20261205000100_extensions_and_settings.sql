-- Extensions and tunable settings.
-- PostGIS lives in the `extensions` schema (Supabase convention); every spatial
-- call in later migrations is schema-qualified as extensions.ST_*.

create extension if not exists postgis with schema extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists pgstattuple with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

-- Key/value settings so thresholds can change without a migration.
create table public.app_settings (
    key         text primary key,
    value       jsonb not null,
    description text not null
);

insert into public.app_settings (key, value, description) values
    ('storage_budget_bytes',         '524288000', 'Database size budget: Supabase Free plan limit (500 MB).'),
    ('storage_high_water',           '0.80',      'Fraction of the budget at which the oldest telemetry starts being deleted.'),
    ('storage_low_water',            '0.70',      'Fraction of the budget the purge brings effective usage down to.'),
    ('public_grid_deg',              '0.01',      'Grid size (degrees) used to generalise public locations (about 1.1 km of latitude).'),
    ('public_distance_resolution_m', '100',       'Rounding applied to distances shown publicly.'),
    ('expected_interval_s',          '300',       'Expected reporting interval per location source (5 minutes).'),
    ('implausible_speed_kmh',        '900',       'Implied speed between consecutive estimates above which an implausible_jump event is recorded.'),
    ('source_disagreement_m',        '25000',     'Distance between simultaneous estimates from two sources above which a source_disagreement event is recorded.'),
    ('eval_radii_m',                 '[2000, 5000, 10000]',          'Geofence radii used by the classification experiment and the public radius selector.'),
    ('eval_offsets_m',               '[0, 3000, 7000, 15000, 30000]', 'Distances from the reference location of the evaluation geofence centres (4 bearings each, except 0). Must differ from every radius so the reference never sits on a boundary.');

create function public.fn_setting(p_key text)
returns jsonb
language sql
stable
set search_path = ''
as $$
    select value from public.app_settings where key = p_key
$$;

create function public.fn_setting_num(p_key text)
returns double precision
language sql
stable
set search_path = ''
as $$
    select (value #>> '{}')::double precision from public.app_settings where key = p_key
$$;
