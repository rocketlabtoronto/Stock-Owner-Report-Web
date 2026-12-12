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
    order: "fy_end_date.asc,id.desc",
  });
  expect(unit).toBe("USD");
  expect(points.map((p) => p.exact)).toEqual(["0", undefined, "-9200000000000001.50", "1.25"]);
  expect(points[1].value).toBeNull();
});
