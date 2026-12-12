import {
  describeReportingPeriod,
  formatReportingDate,
  groupReportingDates,
  toReportingDate,
} from "./reportingPeriodModel";

test("reads calendar dates exactly, without a time-zone shift, and rejects anything else", () => {
  expect(toReportingDate("2025-10-31T00:00:00Z")).toBe("2025-10-31");
  expect([toReportingDate("2025-02-30"), toReportingDate(""), toReportingDate(null)]).toEqual([
    null,
    null,
    null,
  ]);
  // new Date("2025-12-31") is midnight UTC, which is still December 30 west of Greenwich.
  expect(formatReportingDate("2025-12-31")).toBe("December 31, 2025");
  expect(formatReportingDate("2026-05-31")).toBe("May 31, 2026");
});

test("groups companies by the dates behind their figures, newest first", () => {
  const groups = groupReportingDates([
    { Company: "ALPHA (A)", __periods: { Assets: "2024-12-31", "Cash & Equivalents": "2023-12-31" } },
    { Company: "BETA (B)", __periods: { Assets: "2026-05-31", Equity: "2026-05-31" } },
    { Company: "BETA (B)", __periods: { Assets: "2026-05-31" } },
    { Company: "FUND (F)" },
    { Company: "BAD (X)", __periods: { Assets: "unknown" } },
  ]);
  expect(groups).toEqual([
    { date: "2026-05-31", companies: [{ name: "BETA (B)", lines: null }] },
    { date: "2024-12-31", companies: [{ name: "ALPHA (A)", lines: ["Assets"] }] },
    { date: "2023-12-31", companies: [{ name: "ALPHA (A)", lines: ["Cash & Equivalents"] }] },
  ]);
});

test.each([
  ["instant", ["2025-12-31"], "As of", ["2025-12-31"]],
  ["duration", ["2026-05-31"], "For the year ended", ["2026-05-31"]],
  ["instant", ["2026-05-31", "2021-12-31"], "As of fiscal year-ends between", ["2021-12-31", "2026-05-31"]],
  ["duration", ["2026-05-31", "2024-12-31", "2021-12-31"], "For fiscal years ended between", ["2021-12-31", "2026-05-31"]],
])("a %s statement dated %j reads \"%s\"", (periodType, dates, lead, shown) => {
  const groups = dates.map((date) => ({ date, companies: [] }));
  expect(describeReportingPeriod(groups, periodType)).toEqual({ lead, dates: shown });
});

test("a report with no dated figures has no reporting period", () => {
  expect(describeReportingPeriod([], "instant")).toBeNull();
});
