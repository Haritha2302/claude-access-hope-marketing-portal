-- Daily Meta sync at 06:00 IST (00:30 UTC).
-- Before running: enable the pg_cron and pg_net extensions (Database → Extensions),
-- and replace the two placeholders below.
--   <PROJECT_REF>  = the id in your Supabase URL (https://<PROJECT_REF>.supabase.co)
--   <CRON_SECRET>  = the same value you set as the CRON_SECRET function secret

select vault.create_secret('<CRON_SECRET>', 'meta_sync_cron_secret');

select cron.schedule(
  'meta-sync-daily',
  '30 0 * * *',
  $$
  select net.http_post(
    url := 'https://<PROJECT_REF>.supabase.co/functions/v1/meta-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'meta_sync_cron_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);

-- To check it ran:   select * from cron.job_run_details order by start_time desc limit 5;
-- To stop it:        select cron.unschedule('meta-sync-daily');
