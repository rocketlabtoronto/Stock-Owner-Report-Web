-- Optional operator step after the pilot. Never run this as a schema migration.
-- Requires pg_cron, pg_net, pgcrypto in extensions, and Vault. Run as a trusted operator.
-- Store the Supabase project URL (no trailing slash) and the separate worker token
-- as outreach_project_url and outreach_worker_token in Vault, outside this script.
begin;
do $$
begin
  if not exists (select 1 from vault.decrypted_secrets
                 where name='outreach_project_url' and decrypted_secret ~ '^https://[a-z0-9]{20}[.]supabase[.]co$')
    or not exists (select 1 from vault.decrypted_secrets
                   where name='outreach_worker_token' and length(decrypted_secret)>=32)
  then raise exception 'Configure the outreach URL and worker token in Vault first'; end if;
end $$;

-- One invocation per family avoids tying mailbox freshness to a web search.
select cron.schedule('sor-outreach-'||family, '* * * * *',
  format($job$
    -- Queue only a time-limited signature. The worker secret stays in Vault.
    with pulse as (
      select floor(extract(epoch from statement_timestamp()))::bigint::text as stamp
    )
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name='outreach_project_url') || '/functions/v1/outreach',
      headers := jsonb_build_object('Content-Type','application/json','x-outreach-worker',
        'v1.' || stamp || '.' || encode(extensions.hmac('outreach:v1:tick:' || %1$L || ':' || stamp,
          (select decrypted_secret from vault.decrypted_secrets where name='outreach_worker_token'),
          'sha256'), 'hex')),
      body := jsonb_build_object('action','tick','family',%1$L),
      timeout_milliseconds := 125000
    ) from pulse;
  $job$,family))
from unnest(array['delivery','crm','research']) as families(family);
commit;
