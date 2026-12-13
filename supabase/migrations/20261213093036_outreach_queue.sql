-- Inert until a separate operator installs the cron invocation. No extension or shared schema changes.
begin;
create table if not exists public.outreach_control (
  singleton boolean primary key default true check (singleton),
  revision bigint not null default 0,
  config jsonb not null default '{}'
);
insert into public.outreach_control default values on conflict (singleton) do nothing;

-- Large collections live in individual rows so a reservation does not rewrite the entire CRM.
create table if not exists public.outreach_records (
  collection text not null check (collection in ('contacts','candidates','ledger')),
  key text not null,
  data jsonb not null,
  primary key (collection,key)
);
create index if not exists outreach_email on public.outreach_records (lower(trim(data->>'email'))) where collection='contacts';
create index if not exists outreach_contact_group on public.outreach_records ((data->>'group')) where collection='contacts';
create index if not exists outreach_ledger_email on public.outreach_records (lower(data->>'email')) where collection='ledger';

create table if not exists public.outreach_jobs (
  task text not null check (task in ('mail','sync','outbox','inbox','talks','ria','investors')),
  slot timestamptz not null,
  state text not null check (state in ('running','retry','completed','failed')),
  attempts int not null default 1,
  lease uuid unique,
  available_at timestamptz not null,
  finished_at timestamptz,
  primary key (task,slot)
);
create unique index if not exists outreach_one_worker on public.outreach_jobs (task) where state in ('running','retry');
create index if not exists outreach_jobs_age on public.outreach_jobs (finished_at);
alter table public.outreach_control enable row level security;
alter table public.outreach_records enable row level security;
alter table public.outreach_jobs enable row level security;
revoke all on public.outreach_control, public.outreach_records, public.outreach_jobs from public, anon, authenticated;
grant select, update on public.outreach_control to service_role;
grant select, insert, update, delete on public.outreach_records, public.outreach_jobs to service_role;

-- Return a consistent snapshot. Within a request a matching revision avoids transferring it again.
create or replace function public.outreach_read(p_known bigint) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('revision',revision,'config',config,
    'records', (select jsonb_object_agg(collection,items) from (
      -- Keep the exact historical template in Postgres, out of routine worker payloads.
      select collection, jsonb_object_agg(key,case when collection='ledger' then data-'template' else data end) items
      from public.outreach_records group by collection
    ) collections))
  from public.outreach_control where revision <> p_known;
$$;

-- The revision serializes admin changes, spend reservations and all changes to a delivery
-- (ledger, count, outbox and quota). A stale caller must re-evaluate its predicates.
create or replace function public.outreach_commit(p_revision bigint, p_config jsonb, p_changes jsonb, p_lease uuid)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  if p_lease is not null then
    perform 1 from public.outreach_jobs where lease=p_lease and state='running' and available_at>clock_timestamp() for update;
    if not found then raise exception 'Outreach lease lost'; end if;
  end if;
  update public.outreach_control set revision=revision+1, config=p_config where revision=p_revision;
  if not found then return false; end if;
  delete from public.outreach_records r using jsonb_to_recordset(p_changes) x(collection text,key text,data jsonb)
    where x.data is null and x.collection=r.collection and x.key=r.key and r.collection<>'ledger';
  insert into public.outreach_records(collection,key,data)
    select * from jsonb_to_recordset(p_changes) x(collection text,key text,data jsonb) where x.data is not null
    on conflict (collection,key) do update set data=case
      when excluded.collection='ledger' and not excluded.data ? 'template' and outreach_records.data ? 'template'
        then excluded.data || jsonb_build_object('template',outreach_records.data->'template')
      else excluded.data end;
  return true;
end;
$$;

-- Inventory only. Dispatch checks current CRM and mailbox state again.
create or replace function public.outreach_inventory(p_group text) returns bigint
language sql stable security invoker set search_path = '' as $$
  select count(*) from public.outreach_records c cross join public.outreach_control s
  where c.collection='contacts' and c.data->>'group'=p_group and p_group in ('talks','ria','investors')
    and c.data->>'verification'='verified' and c.data->'sendcount'='0'::jsonb
    and coalesce(c.data->>'status','')='' and coalesce(c.data->>'hold','')=''
    and not (c.data @> '{"paused":true}' or c.data @> '{"suppressed":true}' or c.data @> '{"optOut":true}'
       or c.data @> '{"archived":true}' or c.data @> '{"otherSequence":true}' or c.data @> '{"bounced":true}'
       or c.data @> '{"replied":true}' or c.data @> '{"sequenceEnded":true}')
    and coalesce(c.data->>'dispatchHold','')='' and coalesce(c.data->>'mailboxHold','')=''
    and coalesce(c.data->>'mirrorHold','')=''
    and (c.data->>'basis'<>'other' or s.config->'mail'->>'allowOtherBasis'='true')
    and coalesce(jsonb_array_length(c.data->'history'),0)=0
    and c.data->>'basis' in ('express','implied','other') and trim(c.data->>'evidence') <> ''
    and (case when coalesce(c.data->>'expiresAt','')='' then c.data->>'basis'<>'implied'
              else (c.data->>'expiresAt')::timestamptz > now() end)
    and lower(trim(c.data->>'email')) ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    and not coalesce((s.config->'mail'->'suppressions') ? lower(trim(c.data->>'email')),false)
    and not exists (select 1 from public.outreach_records d where d.collection='contacts' and d.key<>c.key
       and not d.data @> '{"archived":true}'
       and lower(trim(d.data->>'email'))=lower(trim(c.data->>'email')))
    and not exists (select 1 from public.outreach_records d where d.collection='ledger' and d.data->>'state' is distinct from 'retry'
       and (d.key=c.key||':1' or lower(d.data->>'email')=lower(trim(c.data->>'email'))));
$$;

-- Cron pulses are coalesced. A retry reclaims one existing task rather than replaying missed ticks.
create or replace function public.outreach_claim(p_task text) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  stamp timestamptz := clock_timestamp();
  token uuid := gen_random_uuid();
  job public.outreach_jobs%rowtype;
  cfg jsonb;
  agent jsonb;
begin
  if not pg_try_advisory_xact_lock(77913,hashtext(p_task)) then return null; end if;
  select * into job from public.outreach_jobs where task=p_task and state in ('running','retry') for update;
  if found then
    if job.available_at > stamp then return null; end if;
    if job.attempts>=3 then
      update public.outreach_jobs set lease=null,state='failed',finished_at=stamp where task=p_task and slot=job.slot;
      return null;
    end if;
    update public.outreach_jobs set lease=token,state='running',attempts=attempts+1,available_at=stamp+interval '130 seconds'
      where task=p_task and slot=job.slot;
  else
    -- Most ticks are idle. Examine only the small control document before loading any contacts.
    select config into cfg from public.outreach_control;
    if p_task in ('talks','ria','investors') then
      agent := cfg->'research'->'groups'->p_task;
      if not coalesce((agent->>'manual')::boolean or (agent->>'run') is not null
          or ((cfg->'agents'->p_task->>'enabled')::boolean and (agent->>'next')::timestamptz<=stamp),false)
      then return null; end if;
    elsif p_task='outbox' and coalesce(cfg->'mail'->'outbox','{}')='{}' then return null;
    elsif p_task='sync' and (cfg->'mail'->>'nextSync')::bigint>extract(epoch from stamp)*1000 then return null;
    elsif p_task='mail' and not exists (
      select from jsonb_each(cfg->'schedules') g where g.value->>'enabled'='true'
    ) then return null;
    end if;
    if p_task in ('sync','outbox','mail') and coalesce((cfg->>'paused')::boolean,true) then return null; end if;
    insert into public.outreach_jobs(task,slot,state,lease,available_at)
      values(p_task,date_trunc('minute',stamp),'running',token,stamp+interval '130 seconds')
      on conflict do nothing;
    if not found then return null; end if;
  end if;
  if p_task='inbox' then
    delete from public.outreach_jobs where finished_at < stamp - interval '14 days';
  end if;
  return token;
end;
$$;

create or replace function public.outreach_finish(p_lease uuid, p_ok boolean) returns boolean
language plpgsql security invoker set search_path = '' as $$
begin
  update public.outreach_jobs set
    state=case when p_ok then 'completed' when attempts>=3 then 'failed' else 'retry' end,
    finished_at=case when p_ok or attempts>=3 then clock_timestamp() end,
    available_at=clock_timestamp()+interval '60 seconds'*attempts,lease=null
  where lease=p_lease and state='running' and available_at>clock_timestamp();
  return found;
end;
$$;

revoke execute on function public.outreach_read(bigint), public.outreach_commit(bigint,jsonb,jsonb,uuid),
  public.outreach_inventory(text), public.outreach_claim(text), public.outreach_finish(uuid,boolean)
  from public,anon,authenticated;
grant execute on function public.outreach_read(bigint), public.outreach_commit(bigint,jsonb,jsonb,uuid),
  public.outreach_inventory(text), public.outreach_claim(text), public.outreach_finish(uuid,boolean)
  to service_role;
commit;
