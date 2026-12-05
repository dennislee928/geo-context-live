-- Storage buckets used by the image endpoints.
--   previews: public; the daily dashboard snapshot (previews/latest.png)
--   embed:    private; the last successfully rendered embed images, served by
--             embed-image when the database is unreachable
-- Guarded so the migration also applies where Storage is not running.
do $$
begin
    if to_regclass('storage.buckets') is null then
        raise notice 'storage.buckets not found; skipping bucket creation';
        return;
    end if;
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('previews', 'previews', true, 2097152, array['image/png']),
           ('embed', 'embed', false, 2097152, array['image/png', 'image/gif'])
    on conflict (id) do nothing;
end
$$;
