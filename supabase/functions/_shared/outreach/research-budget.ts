import { type Context, type State, InputError } from "./types.ts";
import { aiUnavailable, pricing, type Usage, zero } from "./research-provider.ts";
import { number } from "./research-clock.ts";

import type { Data } from "./types.ts";
export function budgets(b: Data) {
  return {
    daily: number(b.daily, 1000, 0, true),
    monthly: number(b.monthly, 10000, 0, true),
    searches: number(b.searches, 10000),
    tokens: number(b.tokens, 100000000),
    candidates: number(b.candidates, 1000),
    minutes: number(b.minutes, 4320),
  };
}

function plus(u: Usage, v: Usage, sign = 1): Usage {
  return {
    usd: Math.round((u.usd + sign * v.usd) * 1e6) / 1e6,
    tokens: u.tokens + sign * v.tokens,
    searches: u.searches + sign * v.searches,
    candidates: u.candidates + sign * v.candidates,
    minutes: u.minutes + sign * v.minutes,
  };
}
function daily(s: State, day: string): Usage {
  return s.research.usage[day] ?? zero();
}
function monthly(s: State, day: string) {
  const usage: Record<string, Usage> = s.research.usage;
  return (
    Object.keys(usage)
      .filter((date) => date.startsWith(day.slice(0, 7)))
      .reduce((cost, date) => cost + Math.round(usage[date].usd * 1e6), 0) / 1e6
  );
}

export function budgetView(ctx: Context, s: State) {
  const day = ctx.now().toISOString().slice(0, 10);
  const used = daily(s, day);
  const month = monthly(s, day);
  const approvals = Object.values(s.candidates).filter(
    (c) => c.status === "approved" && c.approvedAt?.startsWith(day.slice(0, 7))
  ).length;
  const reason =
    aiUnavailable(ctx, false) ||
    s.research.blocked ||
    (s.research.retryAt > ctx.now().getTime()
      ? "AI provider cooling down. Try again later."
      : "") ||
    (used.usd >= s.budget.daily || month >= s.budget.monthly || used.tokens >= s.budget.tokens
      ? "AI budget exhausted or unset. Check daily and monthly USD and daily tokens."
      : "");
  return {
    budget: {
      ...s.budget,
      today: used.usd,
      month,
      model: pricing(ctx).model,
      costPerApproval: approvals ? month / approvals : 0,
      searchesUsed: used.searches,
      tokensUsed: used.tokens,
      candidatesUsed: used.candidates,
      minutesUsed: used.minutes,
    },
    aiReason: reason,
  };
}

// Call only inside Store.tx. Reservations are charged immediately. Timeout or crash
// without trustworthy provider accounting keeps the full amount against the limits.
export function reserve(s: State, now: Date, amount: Usage, run?: Data, limits?: Data) {
  const day = now.toISOString().slice(0, 10);
  const used = daily(s, day);
  const next = plus(used, amount);
  if (amount.tokens && s.research.blocked) throw new InputError(s.research.blocked);
  if (amount.tokens && s.research.retryAt > now.getTime())
    throw new InputError("AI provider cooling down. Try again later.");
  if (
    amount.usd &&
    (next.usd > s.budget.daily ||
      Math.round((monthly(s, day) + amount.usd) * 1e6) / 1e6 > s.budget.monthly)
  )
    throw new InputError("Next request exceeds the daily or monthly AI budget.");
  for (const key of ["tokens", "searches", "candidates", "minutes"] as const)
    if (amount[key] && next[key] > s.budget[key])
      throw new InputError("Daily " + key + " limit too low for the next request.");
  if (run && limits) {
    const total = plus(run.usage, amount);
    if (amount.usd && total.usd > limits.maxUsd)
      throw new InputError("Agent USD limit too low for the next request.");
    if (
      total.tokens > limits.maxTokens ||
      total.searches > limits.maxSearches ||
      total.candidates > limits.maxCandidates ||
      total.minutes > limits.maxMinutes
    )
      throw new InputError(
        "Agent run limit reached. Check searches, tokens, duration and candidates."
      );
    run.usage = total;
  }
  s.research.usage[day] = next;
  const cutoff = new Date(now.getTime() - 90 * 86400000).toISOString().slice(0, 10);
  for (const date of Object.keys(s.research.usage))
    if (date < cutoff) delete s.research.usage[date];
  return { day, amount };
}

export function settle(
  s: State,
  reservation: { day: string; amount: Usage },
  actual: Partial<Usage>,
  run?: Data
) {
  const { day, amount } = reservation;
  const delta = plus({ ...amount, ...actual }, amount, -1);
  s.research.usage[day] = plus(daily(s, day), delta);
  if (run) run.usage = plus(run.usage, delta);
  if (delta.usd > 0 || delta.tokens > 0 || delta.searches > 0) {
    s.research.blocked =
      "Unexpected provider usage. Review pricing and limits before saving the budget again.";
  }
}
