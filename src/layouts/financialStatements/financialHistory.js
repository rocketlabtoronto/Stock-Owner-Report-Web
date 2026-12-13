import atlantisService from "services/atlantisService";
import supabaseService from "services/supabaseService";

const TITLES = {
  Assets: "Total Assets",
  Liabilities: "Total Liabilities",
  Equity: "Shareholders' Equity",
  Revenue: "Total Revenue",
  SharesOutstanding: "Total Shares Outstanding",
};

export const historyTitle = (tag, column) => TITLES[tag] || column;

export const isBalanceSheetTag = (tag) =>
  ["Assets", "Liabilities", "Equity", "CashAndEquivalents"].includes(tag);

export async function loadFinancialHistory({ ticker, exchange, tag, periodType }, signal) {
  const provider = exchange === "TSX" ? atlantisService : supabaseService;
  const rows = await provider.getFinancialHistory({ ticker, exchange, tag, ...(periodType ? { periodType } : {}) }, signal);
  const units = new Map();
  const dates = new Set();
  for (const { fy_end_date: date, value, unit, period_type, value_check, included_in_bulk_download } of rows) {
    const period = periodType || (isBalanceSheetTag(tag) ? "all" : "annual");
    if (period !== "all" && period_type && period_type !== period) continue;
    if (period === "all" && isBalanceSheetTag(tag) && period_type === "ttm") continue;
    const time = Date.parse(date);
    if (!Number.isFinite(time)) continue;
    dates.add(time);
    // Shares are a count, even when the provider labels every statement line as USD.
    const label = tag === "SharesOutstanding" ? "shares" : unit;
    if (!label || value == null || value === "" || !Number.isFinite(Number(value))) continue;
    if (label === "shares" && Number(value) <= 0) continue;
    if (!units.has(label)) units.set(label, new Map());
    const points = units.get(label);
    // Supabase orders revisions newest first within each period. Keep the first usable one.
    if (!points.has(time)) points.set(time, {
      time, exact: value, value: Number(value),
      ...(value_check === false || included_in_bulk_download === false ? { sourceWarning: true } : {}),
    });
  }
  const timeline = [...dates].sort((a, b) => a - b);
  // Never connect a missing observation or combine figures in different reporting currencies.
  return [...units].map(([unit, points]) => ({
    unit,
    points: timeline.map((time) => points.get(time) || { time, value: null }),
  }));
}
