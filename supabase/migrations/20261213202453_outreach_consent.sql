-- Consent evidence is entered separately by a trusted operator. Never backfill from CRM flags.
begin;
create table public.c (
  email text not null check (email = lower(btrim(email)) and email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
  outreach_group text not null check (outreach_group in ('talks', 'ria', 'investors')),
  granted_at timestamptz not null check (isfinite(granted_at)),
  proof_reference text not null check (length(btrim(proof_reference)) between 1 and 3000),
  withdrawn_at timestamptz check (isfinite(withdrawn_at) and withdrawn_at >= granted_at),
  recorded_at timestamptz not null default now(),
  primary key (email, outreach_group, granted_at)
);
comment on table public.c is 'SOR outreach: recorded express consent by recipient and scope';
alter table public.c enable row level security;
revoke all on public.c from public, anon, authenticated, service_role;
grant select on public.c to service_role;

-- A consent change invalidates cached reads and serializes with reservations.
create function public.outreach_consent_changed() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  update public.outreach_control set revision=revision+1;
  return null;
end;
$$;
revoke all on function public.outreach_consent_changed() from public, anon, authenticated;
create trigger outreach_consent_changed after insert or update or delete or truncate
on public.c for each statement execute function public.outreach_consent_changed();

-- Take the most recent grant for each address/group, including revoked grants.
-- Evidence references never leave the table via this snapshot.
create or replace function public.outreach_read(p_known bigint) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('revision',revision,'config',config,
    'records', (select jsonb_object_agg(collection,items) from (
      select collection, jsonb_object_agg(key,case when collection='ledger' then data-'template' else data end) items
      from public.outreach_records group by collection
    ) collections),
    'consents', (select jsonb_agg(jsonb_build_object('email',email,'group',outreach_group,
        'grantedAt',granted_at,'withdrawnAt',withdrawn_at)) from (
      select distinct on (email,outreach_group) email,outreach_group,granted_at,withdrawn_at
      from public.c order by email,outreach_group,granted_at desc
    ) latest))
  from public.outreach_control where revision <> p_known;
$$;
create or replace function public.outreach_inventory(p_group text) returns bigint
language sql stable security invoker set search_path = '' as $$
  select count(*) from public.outreach_records c cross join public.outreach_control s
  where c.collection='contacts' and c.data->>'group'=p_group and p_group in ('talks','ria','investors')
    and coalesce(c.data->>'verification','')<>'bounced' and c.data->'sendcount'='0'::jsonb
    and coalesce(c.data->>'status','')='' and coalesce(c.data->>'hold','')=''
    and not (c.data @> '{"paused":true}' or c.data @> '{"suppressed":true}' or c.data @> '{"optOut":true}'
       or c.data @> '{"archived":true}' or c.data @> '{"bounced":true}'
       or c.data @> '{"replied":true}' or c.data @> '{"sequenceEnded":true}')
    and coalesce(c.data->>'dispatchHold','')='' and coalesce(c.data->>'mailboxHold','')=''
    and coalesce(c.data->>'mirrorHold','')=''
    and coalesce(jsonb_array_length(c.data->'history'),0)=0
    and coalesce((
      select g.withdrawn_at is null and g.granted_at <= now()
      from public.c as g
      where g.email=lower(trim(c.data->>'email')) and g.outreach_group=p_group
      order by g.granted_at desc limit 1
    ),false)
    and lower(trim(c.data->>'email')) ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    and not coalesce((s.config->'mail'->'suppressions') ? lower(trim(c.data->>'email')),false)
    and not exists (select 1 from public.outreach_records d where d.collection='contacts' and d.key<>c.key
       and not d.data @> '{"archived":true}'
       and lower(trim(d.data->>'email'))=lower(trim(c.data->>'email')))
    and not exists (select 1 from public.outreach_records d where d.collection='ledger' and d.data->>'state' is distinct from 'retry'
       and (d.key=c.key||':1' or lower(d.data->>'email')=lower(trim(c.data->>'email'))));
$$;
commit;
