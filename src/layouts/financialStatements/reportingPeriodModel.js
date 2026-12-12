// The reporting period shown above a report comes from the fiscal dates behind its figures
// (row.__periods, set by createFinancialRow). Companies end their fiscal years on different
// dates, and a line a company stopped reporting keeps an older date, so a report can span
// several dates. Every date here is a calendar date, so it is read and written in UTC.
const longDate = new Intl.DateTimeFormat("en-US", {
  month: "long",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

// "2025-12-31" or a timestamp starting with it -> "2025-12-31"; anything else is not a date.
export function toReportingDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? "").trim());
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const real =
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return real ? match[0] : null;
}

export function formatReportingDate(isoDate) {
  const [year, month, day] = isoDate.split("-").map(Number);
  return longDate.format(Date.UTC(year, month - 1, day));
}

// Newest date first: [{ date, companies: [{ name, lines }] }]. `lines` names the figures from
// that date only when the company's other figures come from a different date; otherwise null.
export function groupReportingDates(rows = []) {
  const groups = new Map();
  for (const row of rows) {
    const linesByDate = new Map();
    for (const [line, value] of Object.entries(row?.__periods || {})) {
      const date = toReportingDate(value);
      if (!date) continue;
      if (!linesByDate.has(date)) linesByDate.set(date, []);
      linesByDate.get(date).push(line);
    }
    for (const [date, lines] of linesByDate) {
      if (!groups.has(date)) groups.set(date, new Map());
      const company = { name: String(row.Company || ""), lines: linesByDate.size > 1 ? lines : null };
      // A company held twice in one account is listed once per date.
      groups.get(date).set(`${company.name}\u0000${company.lines?.join("\u0000") ?? ""}`, company);
    }
  }
  return [...groups]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, companies]) => ({ date, companies: [...companies.values()] }));
}

// The statement's dateline. A balance sheet is a position "as of" a date; an income statement
// covers the fiscal year ended on one. When the companies' dates differ the line gives the range.
export function describeReportingPeriod(groups, periodType) {
  if (!groups?.length) return null;
  const instant = periodType === "instant";
  if (groups.length === 1) {
    return { lead: instant ? "As of" : "For the year ended", dates: [groups[0].date] };
  }
  return {
    lead: instant ? "As of fiscal year-ends between" : "For fiscal years ended between",
    dates: [groups[groups.length - 1].date, groups[0].date],
  };
}
