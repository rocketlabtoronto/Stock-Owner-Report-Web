-- The statement grid needs one non-null value per tag, not every year of history.
create or replace view dashboard.latest_financials with (security_invoker = true) as
select distinct on (ticker, exchange, tag)
  ticker, exchange, tag, fy_end_date, value
from dashboard.financials
where value is not null and fy_end_date is not null
order by ticker, exchange, tag, fy_end_date desc, id desc;

grant select on dashboard.latest_financials to anon, authenticated;
