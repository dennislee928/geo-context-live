-- Scheduled maintenance, run inside the database by pg_cron (no Edge
-- Function invocations used).

select cron.schedule('geocontext-storage-budget', '7 * * * *',
                     $$select public.fn_enforce_storage_budget('cron')$$);

select cron.schedule('geocontext-purge-nonces', '*/10 * * * *',
                     $$delete from public.device_nonces where received_at < now() - interval '10 minutes'$$);

select cron.schedule('geocontext-daily-rollup', '15 0 * * *',
                     $$select public.fn_rollup_day(((now() at time zone 'UTC')::date - 1))$$);
