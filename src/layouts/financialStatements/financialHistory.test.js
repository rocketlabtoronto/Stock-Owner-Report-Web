import { loadFinancialHistory } from "./financialHistory";

const originalFetch = global.fetch;
afterEach(() => {
  global.fetch = originalFetch;
});

test("requests only the selected company's metric, keeps exact values, gaps and distinct fiscal ends", async () => {
  const rows = [
    ["2025-01-31", "-9200000000000001.50"],
    ["2025-01-31", "99"],
    ["2021-12-31", "0"],
    ["2022-12-31", null],
    ["2025-12-31", "1.25"],
  ].map(([fy_end_date, value]) => ({ fy_end_date, value, unit: "USD" }));
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => rows });
  const [{ unit, points }] = await loadFinancialHistory({
    ticker: "NVDA",
    exchange: "US",
    tag: "NetIncome",
  });
  const url = new URL(global.fetch.mock.calls[0][0]);
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    ticker: "eq.NVDA",
    exchange: "eq.US",
    tag: "eq.NetIncome",
    period_type: "eq.annual",
    order: "fy_end_date.asc,published_at.desc.nullslast,id.desc",
  });
  expect(unit).toBe("USD");
  expect(points.map((p) => p.exact)).toEqual(["0", undefined, "-9200000000000001.50", "1.25"]);
  expect(points[1].value).toBeNull();
});

test("quarterly and cumulative flows are selected explicitly while balance sheet history includes snapshots", async () => {
  const annual = { fy_end_date: "2025-12-31", value: "100", unit: "USD", period_type: "annual" };
  const quarter = { fy_end_date: "2026-09-30", value: "30", unit: "USD", period_type: "quarterly", value_check: false };
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => [annual, quarter] });
  const selection = { ticker: "PG", exchange: "US", tag: "Revenue" };
  expect((await loadFinancialHistory(selection))[0].points.map(({ value }) => value)).toEqual([100]);
  const quarterly = await loadFinancialHistory({ ...selection, periodType: "quarterly" });
  expect(quarterly[0].points.map(({ value, sourceWarning }) => [value, sourceWarning])).toEqual([[30, true]]);
  expect(new URL(global.fetch.mock.calls[1][0]).searchParams.get("period_type")).toBe("eq.quarterly");
  expect((await loadFinancialHistory({ ...selection, tag: "Assets" }))[0].points).toHaveLength(2);
  expect(new URL(global.fetch.mock.calls[2][0]).searchParams.get("period_type")).toBe("neq.ttm");
});

test("TTM flows are accessible explicitly and snapshot history excludes synthetic TTM balances", async () => {
  const rows = [
    { fy_end_date: "2026-06-30", value: "87032000000", unit: "USD", period_type: "annual" },
    { fy_end_date: "2026-09-30", value: "22000000000", unit: "USD", period_type: "quarterly" },
    { fy_end_date: "2026-09-30", value: "88000000000.123456789", unit: "USD", period_type: "ttm", included_in_bulk_download: false },
  ];
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => rows });
  const [{ unit, points }] = await loadFinancialHistory({ ticker: "PG", exchange: "US", tag: "Revenue", periodType: "ttm" });
  expect(unit).toBe("USD");
  expect(points).toHaveLength(1);
  expect(points[0]).toMatchObject({ exact: "88000000000.123456789", sourceWarning: true });
  expect(new URL(global.fetch.mock.calls[0][0]).searchParams.get("period_type")).toBe("eq.ttm");
  const snapshots = await loadFinancialHistory({ ticker: "PG", exchange: "US", tag: "Assets" });
  expect(snapshots[0].points.map(({ exact }) => exact)).toEqual(["87032000000", "22000000000"]);
});
