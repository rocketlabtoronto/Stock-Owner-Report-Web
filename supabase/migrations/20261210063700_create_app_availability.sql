create table if not exists public.app_availability (
  id boolean primary key default true check (id),
  enter_app_enabled boolean not null default true,
  brokerage_connection_enabled boolean not null default true
);

insert into public.app_availability (id) values (true) on conflict (id) do nothing;

alter table public.app_availability enable row level security;
revoke all on public.app_availability from public, anon, authenticated, service_role;
grant select (enter_app_enabled, brokerage_connection_enabled)
  on public.app_availability to anon, authenticated;
grant select, update on public.app_availability to service_role;

drop policy if exists "Read public availability" on public.app_availability;
create policy "Read public availability" on public.app_availability
  for select to anon, authenticated using (true);
