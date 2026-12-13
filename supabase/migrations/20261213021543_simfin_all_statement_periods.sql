-- Additive SimFin company-API storage. Safe to reapply; legacy annual rows stay intact.
begin;

create table if not exists public.ingest_logs (
  id bigserial primary key, script text not null, status text not null,
  message text, details jsonb, started_at timestamptz default now(),
  ended_at timestamptz, duration_ms integer
);
alter table public.ingest_logs enable row level security;

create schema if not exists dashboard;
create table if not exists dashboard.financials (
  id serial primary key,
  ticker text, exchange text, fy_end_date date, stmt_type text, tag text,
  value numeric, unit text, source text, inserted_at timestamp default now()
);

-- A statement revision is immutable: the provider's full response is archived even when
-- it fails value checks, has no normalized metric, or uses an unfamiliar period label.
create table if not exists dashboard.simfin_statements (
  id bigserial primary key,
  statement_key text not null,
  content_hash text not null,
  simfin_id bigint,
  ticker text not null,
  exchange text not null default 'US',
  stmt_type text not null,
  period_type text not null,
  fiscal_year integer,
  fiscal_period text,
  report_date date,
  period_start_date date,
  published_at date,
  restated_at date,
  currency text,
  value_check boolean,
  included_in_bulk_download boolean,
  payload jsonb not null,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (statement_key, content_hash)
);
create index if not exists idx_simfin_statements_company_period
  on dashboard.simfin_statements (ticker, exchange, stmt_type, report_date desc);

create table if not exists dashboard.simfin_company_sync (
  simfin_id bigint primary key,
  ticker text,
  last_full_at timestamptz,
  last_refresh_at timestamptz,
  latest_report_date date,
  status text,
  message text
);

alter table dashboard.financials
  add column if not exists period_type text not null default 'annual',
  add column if not exists fiscal_year integer,
  add column if not exists fiscal_period text,
  add column if not exists period_start_date date,
  add column if not exists published_at date,
  add column if not exists restated_at date,
  add column if not exists value_check boolean,
  add column if not exists included_in_bulk_download boolean,
  add column if not exists source_record_key text,
  add column if not exists source_statement_id bigint references dashboard.simfin_statements(id);

-- New API records use a stable provider/statement/period identity. The partial index
-- deliberately leaves historical bulk duplicates untouched rather than deleting them.
create unique index if not exists idx_financials_source_record_tag
  on dashboard.financials (source, source_record_key, tag)
  where source_record_key is not null;
create index if not exists idx_financials_period_history
  on dashboard.financials (ticker, exchange, tag, period_type, fy_end_date desc);

-- Preserve the first five columns for existing REST clients. A balance sheet is a
-- snapshot; income, cash flows, and the ownership share denominator stay annual.
create or replace view dashboard.latest_financials with (security_invoker = true) as
select distinct on (ticker, exchange, tag)
  ticker, exchange, tag, fy_end_date, value,
  unit, stmt_type, period_type, fiscal_year, fiscal_period, period_start_date,
  published_at, restated_at, value_check, included_in_bulk_download
from dashboard.financials
where value is not null and fy_end_date is not null
  and ((stmt_type = 'BS' and period_type <> 'ttm' and tag <> 'SharesOutstanding') or period_type = 'annual')
order by ticker, exchange, tag, fy_end_date desc,
  (source_record_key is not null) desc,
  coalesce(restated_at, published_at) desc nulls last, id desc;

alter table dashboard.financials enable row level security;
drop policy if exists financials_read_public on dashboard.financials;
create policy financials_read_public on dashboard.financials
  for select to anon, authenticated using (true);
grant usage on schema dashboard to anon, authenticated;
grant select on dashboard.financials, dashboard.latest_financials to anon, authenticated;
revoke insert, update, delete, truncate on dashboard.financials from anon, authenticated;

-- Raw licensed source responses are for the pipeline only, not the public Data API.
alter table dashboard.simfin_statements enable row level security;
revoke all on dashboard.simfin_statements from public, anon, authenticated, service_role;
revoke all on sequence dashboard.simfin_statements_id_seq from public, anon, authenticated, service_role;
alter table dashboard.simfin_company_sync enable row level security;
revoke all on dashboard.simfin_company_sync from public, anon, authenticated, service_role;

-- Price ingestion also uses idempotent upserts when the orchestrator stops clearing tables.
create table if not exists dashboard.stock_prices (
  id serial primary key,
  symbol text not null,
  exchange text not null default 'US',
  open numeric, high numeric, low numeric, price numeric, volume bigint,
  latest_day date, previous_close numeric, change numeric, change_percent text,
  inserted_at timestamp default now()
);
alter table dashboard.stock_prices add column if not exists source_fetched_at timestamptz;
do $$
begin
  if to_regclass('dashboard.stock_prices') is not null
    and to_regclass('dashboard.idx_stock_prices_unique') is null
    and not exists (
      select 1 from pg_constraint
      where conrelid = to_regclass('dashboard.stock_prices') and conname = 'stock_prices_unique'
    ) then
    create unique index idx_stock_prices_unique
      on dashboard.stock_prices (symbol, latest_day, exchange);
  end if;
end $$;

alter table dashboard.stock_prices enable row level security;
drop policy if exists stock_prices_read_public on dashboard.stock_prices;
create policy stock_prices_read_public on dashboard.stock_prices
  for select to anon, authenticated using (true);
grant select on dashboard.stock_prices to anon, authenticated;
revoke insert, update, delete, truncate on dashboard.stock_prices from anon, authenticated;

notify pgrst, 'reload schema';
commit;
