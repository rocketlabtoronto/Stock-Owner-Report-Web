-- The ingestion worker saves the last verified load alongside each company's data.
-- These columns inherit the existing private sync table's access restrictions.
alter table dashboard.simfin_company_sync
  add column if not exists load_hash text,
  add column if not exists content_hash text,
  add column if not exists statement_ids bigint[],
  add column if not exists metric_count integer;
