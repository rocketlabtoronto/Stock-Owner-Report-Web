-- Verify the scheduled request in place. Vault never returns the worker key to the caller.
begin;
create or replace function public.outreach_verify_pulse(p_family text, p_stamp bigint, p_mac text)
returns boolean
language plpgsql stable security invoker set search_path = ''
as $$
declare
  expected bytea;
begin
  if p_family is null or p_family not in ('delivery','crm','research')
      or p_stamp is null or extract(epoch from statement_timestamp()) - p_stamp not between -5 and 55
      or p_mac is null or length(p_mac) <> 64 or p_mac !~ '^[0-9a-f]+$'
  then return false; end if;

  select extensions.hmac('outreach:v1:tick:' || p_family || ':' || p_stamp::text,
                         decrypted_secret, 'sha256')
    into expected from vault.decrypted_secrets
    where name='outreach_worker_token' and length(decrypted_secret)>=32;
  return expected is not null and
    extensions.digest(expected,'sha256')=extensions.digest(decode(p_mac,'hex'),'sha256');
end;
$$;
revoke execute on function public.outreach_verify_pulse(text,bigint,text) from public,anon,authenticated;
grant execute on function public.outreach_verify_pulse(text,bigint,text) to service_role;
commit;
