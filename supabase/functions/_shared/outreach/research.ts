import { ACTIVE, GROUPS, type Context, type Group, InputError, type State } from "./types.ts";
import { importContact } from "./hubspot.ts";
import {
  active,
  config,
  dailyWindowEnd,
  dailyWindowOpen,
  inventoryTarget,
  maxRuns,
  nextRun,
  number,
  preset,
} from "./research-clock.ts";
import { budgetView, budgets, reserve, settle } from "./research-budget.ts";
import {
  aiUnavailable,
  draftPrompt,
  estimate,
  hosted,
  ProviderError,
  searchPrompt,
  type Usage,
  validateCandidate,
  validateDraft,
  zero,
} from "./research-provider.ts";

import type { Data } from "./types.ts";
type Active = (typeof ACTIVE)[number];
type Lease = {
  id: string;
  group: Active;
  claimedAt?: number;
  expires: number;
  limit: number;
  reservation: { day: string; amount: Usage };
};
const minute = 60_000;
const enabled = (ctx: Context) => ctx.env("OUTREACH_RESEARCH_ENABLED") === "true";
const localEnabled = (ctx: Context) => ctx.env("OUTREACH_LOCAL_ENABLED") === "true";
const lastRunner = (s: State, now: Date) =>
  now.getTime() - Date.parse(s.research.runner.lastSeen) < 3 * minute
    ? s.research.runner.status
    : "Offline";

export function researchDefaults() {
  return {
    agents: Object.fromEntries(ACTIVE.map((g) => [g, preset(g)])),
    research: {
      groups: Object.fromEntries(ACTIVE.map((g) => [g, {}])),
      usage: {},
      runner: { status: "Offline", lastSeen: null },
      history: [],
    },
    budget: { daily: 0, monthly: 0, searches: 0, tokens: 0, candidates: 0, minutes: 0 },
    candidates: {},
  };
}

function stats(run: Data, end: number) {
  return {
    lastRun: new Date(run.started).toISOString(),
    elapsed: Math.max(0, Math.floor((end - run.started) / 1000)),
    results: run.results,
    duplicates: run.duplicates,
    spent: run.usage.usd,
  };
}
export function researchView(ctx: Context, s: State) {
  const now = ctx.now();
  const agents = Object.fromEntries(
    ACTIVE.map((group) => {
      const a = s.agents[group],
        state = s.research.groups[group];
      const {
        lastRun = null,
        next = null,
        elapsed = 0,
        reason = "",
        results = 0,
        duplicates = 0,
        spent = 0,
        inventory = null,
        run,
        manual,
      } = state;
      const running = !!(run || manual || state.waitingAt);
      return [
        group,
        {
          ...a,
          lastRun,
          nextRun: state.following ?? next,
          elapsed: state.waitingAt ? 0 : elapsed,
          reason: !enabled(ctx) ? "Research disabled on server" : reason,
          results,
          duplicates,
          spent,
          inventory,
          running,
          targetCount: inventoryTarget(group, a, s.schedules[group]),
          maxRuns: maxRuns(a),
          ...(run ? stats(run, now.getTime()) : {}),
        },
      ];
    })
  );
  const candidates = Object.values(s.candidates)
    .map((c) => ({
      ...c,
      status: c.status === "importing" && c.until <= now.getTime() ? "failed" : c.status,
    }))
    .sort((a, b) => String(b.checkedAt).localeCompare(a.checkedAt));
  return {
    agents,
    candidates,
    runner: {
      lastSeen: s.research.runner.lastSeen,
      status: localEnabled(ctx) ? lastRunner(s, now) : "Disabled on server",
    },
    ...budgetView(ctx, s),
  };
}

function clearWaiting(state: Data) {
  if (state.waitingAt) {
    state.next = state.following;
    delete state.following;
    delete state.waitingAt;
  }
}

function finish(s: State, group: Active, now: Date, reason: string) {
  const state = s.research.groups[group];
  clearWaiting(state);
  const run = state.run;
  if (run) {
    // Work in flight may still incur provider charges, but no further candidates
    // can be accepted after a run closes.
    if (run.lease) settle(s, run.lease.reservation, { candidates: 0 }, run);
    const summary = stats(run, now.getTime());
    Object.assign(state, summary);
    s.research.history.unshift({ group, ...summary, reason });
    s.research.history.length = Math.min(100, s.research.history.length);
    if (!run.manual && s.agents[group].frequency === "continuous") {
      state.empty = run.usage.searches && !run.results ? Math.min((state.empty || 0) + 1, 5) : 0;
      state.next = nextRun(
        s.agents[group],
        new Date(now.getTime() + (2 ** state.empty - 1) * 15 * minute)
      );
    }
  }
  Object.assign(state, { manual: false, run: null, reason });
}

function warning(known: Data[], prospect: ReturnType<typeof validateCandidate>) {
  const key = (c: Data) =>
    [c.firstName, c.lastName, c.company]
      .join(" ")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, "");
  const identity = key(prospect);
  if (known.some((c) => key(c) === identity))
    return "Possible name and organization match. Check HubSpot before approving.";
  const domain = prospect.email.split("@")[1];
  const host = new URL(prospect.source).hostname;
  return host !== domain && !host.endsWith("." + domain)
    ? "Different source and email domains. Check the publication before approving."
    : "";
}

function accept(s: State, lease: Lease, records: Data[], now: Date, citations?: Set<string>) {
  const run = s.research.groups[lease.group].run;
  let added = 0;
  for (const item of records.slice(0, lease.limit)) {
    let prospect;
    try {
      prospect = validateCandidate(item, citations);
    } catch {
      continue;
    }
    const known = [...Object.values(s.contacts), ...Object.values(s.candidates)];
    if (known.some((c) => c.email?.trim().toLowerCase() === prospect.email)) {
      run.duplicates++;
      continue;
    }
    const id = lease.id + "-" + added;
    s.candidates[id] = {
      ...prospect,
      id,
      group: lease.group,
      checkedAt: now.toISOString(),
      status: "pending",
      warning: warning(known, prospect),
      verification: "unverified",
    };
    added++;
  }
  run.results += added;
  return added;
}

async function review(ctx: Context, body: Data) {
  const now = ctx.now();
  const record = await ctx.store.tx((s) => {
    const c = s.candidates[body.id];
    if (
      !Object.hasOwn(s.candidates, body.id) ||
      !c ||
      !["pending", "failed", "importing"].includes(c.status) ||
      (c.status === "importing" && c.until > now.getTime())
    )
      throw new InputError("This review is closed or already importing.");
    if (body.command === "reject") {
      c.status = "rejected";
      return;
    }
    if (body.command === "edit") {
      const edited = validateCandidate(body.candidate);
      if (
        Object.values(s.candidates).some(
          (other) => other.id !== c.id && other.email === edited.email
        ) ||
        Object.values(s.contacts).some(
          (contact) => contact.email?.trim().toLowerCase() === edited.email
        )
      )
        throw new InputError("That email is already present. Check the contact before continuing.");
      const known = [
        ...Object.values(s.contacts),
        ...Object.values(s.candidates).filter((other) => other.id !== c.id),
      ];
      Object.assign(c, edited, { status: "pending", warning: warning(known, edited) });
      return;
    }
    if (body.command !== "approve" || s.paused || !ctx.writes)
      throw new InputError("Approval requires CRM writes enabled and Pause all released.");
    validateCandidate(c);
    Object.assign(c, { status: "importing", until: now.getTime() + 2 * minute });
    return structuredClone(c);
  });
  if (!record) return {};
  let contactId;
  try {
    contactId = await importContact(ctx, record);
  } catch (error) {
    const cause =
      error instanceof InputError
        ? error
        : new InputError(
            "HubSpot import incomplete. Sync and verify the contact, then retry approval."
          );
    await ctx.store.tx((s) => {
      const c = s.candidates[record.id];
      if (c.until === record.until) Object.assign(c, { status: "failed", warning: cause.message });
    });
    throw cause;
  }
  await ctx.store.tx((s) => {
    const c = s.candidates[record.id];
    if (c.until === record.until)
      Object.assign(c, { status: "approved", contactId, approvedAt: ctx.now().toISOString() });
  });
  return { contactId };
}

function safeError(e: unknown) {
  return e instanceof InputError
    ? e
    : new InputError("AI request interrupted. Budget reservation retained.");
}

async function draft(ctx: Context, body: Data) {
  const group: Group = body.group;
  if (!GROUPS.includes(group)) throw new InputError("Choose an outreach group.");
  const stage = number(body.stage, 3, 1);
  const { subject = "", body: text = "", instructions = "" } = body;
  if (
    typeof subject !== "string" ||
    subject.length > 200 ||
    typeof text !== "string" ||
    text.length > 4000 ||
    typeof instructions !== "string" ||
    instructions.length > 1000
  )
    throw new InputError("Use a shorter draft or instructions.");
  const original = { subject, body: text };
  const unavailable = aiUnavailable(ctx, false);
  if (unavailable) throw new InputError(unavailable);
  const { prompt, reservation } = await ctx.store.tx((s) => {
    if (s.paused) throw new InputError("Outreach is paused.");
    const earlier = s.templates[group]
      .slice(0, stage - 1)
      .flatMap((t) => t.published ?? t.draft ?? []);
    const prompt = draftPrompt(
      group,
      stage,
      earlier,
      original,
      instructions,
      body.improve === true
    );
    const reservation = reserve(s, ctx.now(), estimate(ctx, prompt, false));
    return { prompt, reservation };
  });
  try {
    const response = await hosted(ctx, prompt, false, 30000);
    if (response.usage) await ctx.store.tx((s) => settle(s, reservation, response.usage!));
    if (!response.result) throw new InputError("No complete suggestion. Please edit manually.");
    return validateDraft(response.result, original);
  } catch (e) {
    if (e instanceof ProviderError)
      await ctx.store.tx((s) => {
        if (e.blocked) s.research.blocked = e.message;
        if (e.retryAt) s.research.retryAt = e.retryAt;
      });
    throw safeError(e);
  }
}

export async function researchAction(ctx: Context, body: Data) {
  if (body.action === "draft") return draft(ctx, body);
  if (body.action === "review") return review(ctx, body);
  return await ctx.store.tx((s) => {
    if (body.action === "budget" && body.budget) {
      s.budget = budgets(body.budget);
      s.research.blocked = "";
      return {};
    }
    const group: Active = body.group;
    if (body.action !== "agent" || !ACTIVE.includes(group))
      throw new InputError("Choose an active agent.");
    const state = s.research.groups[group];
    const now = ctx.now();
    if (body.command === "save" && body.agent) {
      const a = config(body.agent);
      if (a.enabled && a.frequency === "continuous" && !a.target && !s.schedules[group].limit)
        throw new InputError("Set an explicit inventory target with zero introductions.");
      if (state.run || state.manual || state.waitingAt)
        finish(s, group, now, "Stopped by settings change");
      s.agents[group] = a;
      state.next = nextRun(a, now);
      delete state.completedAt;
      state.reason = a.enabled ? "Scheduled" : "Off";
    } else if (body.command === "run") {
      if (!enabled(ctx) || s.paused)
        throw new InputError("Enable research on the server and release Pause all.");
      if (!state.run && !state.manual && !state.waitingAt)
        Object.assign(state, { manual: true, reason: "Queued for next tick" });
    } else if (body.command === "stop") {
      finish(s, group, now, "Stopped by administrator");
      state.next = nextRun(s.agents[group], now);
    } else throw new InputError("Unknown agent command.");
    return {};
  });
}

function due(s: State, g: Active, now: Date) {
  const state = s.research.groups[g];
  return (
    state.run ||
    state.manual ||
    state.waitingAt ||
    (s.agents[g].enabled && Date.parse(state.next) <= now.getTime())
  );
}

function enough(s: State, g: Active, count: number, manual: boolean, time: number) {
  const a = s.agents[g];
  if (a.frequency !== "continuous") return Infinity;
  const target = inventoryTarget(g, a, s.schedules[g]);
  if (!target) return manual ? Infinity : 0;
  const waiting = Object.values(s.candidates).filter(
    (c) => c.group === g && (c.status === "pending" || (c.status === "importing" && c.until > time))
  ).length;
  return target - count - waiting;
}

async function issue(ctx: Context, group: Active, runner: boolean) {
  const before = await ctx.store.read();
  if (!due(before, group, ctx.now())) return;
  const pending = before.research.groups[group];
  const agent = before.agents[group];
  if (runner && (agent.method !== "local" || (!pending.run && !pending.waitingAt))) return;
  // No inventory query or write on idle ticks while the owner computer sleeps.
  if (
    !runner &&
    pending.waitingAt &&
    !before.paused &&
    enabled(ctx) &&
    localEnabled(ctx) &&
    agent.enabled &&
    dailyWindowOpen(agent, pending.waitingAt, ctx.now())
  )
    return;
  const count = await ctx.store.inventory(group);
  const id = crypto.randomUUID();
  return await ctx.store.tx((s) => {
    const now = ctx.now(),
      time = now.getTime();
    if (!due(s, group, now)) return;
    const state = s.research.groups[group],
      a = s.agents[group];
    const local = a.method === "local";
    if (runner && (!local || (!state.run && !state.waitingAt))) return;
    state.inventory = count;
    const scheduled = state.following ?? state.next;
    const slot = !runner && a.enabled && Date.parse(scheduled) <= time ? scheduled : null;
    if (slot) {
      clearWaiting(state);
      state.next = nextRun(a, now);
    }
    if (!enabled(ctx) || s.paused) return finish(s, group, now, "Paused");
    let deadline = time + a.maxMinutes * minute;
    // Cron arms a single slot. A real claim, rather than a possibly stale
    // heartbeat, starts the timer and reserves usage in this same transaction.
    if (local && a.frequency === "daily" && !state.manual && !state.run) {
      if (!localEnabled(ctx) || !a.enabled) return finish(s, group, now, "Local research disabled");
      const scheduledFor = slot || state.waitingAt;
      if (!dailyWindowOpen(a, scheduledFor, now))
        return finish(s, group, now, "Skipped window. No local runner claimed the daily task.");
      if (!runner) {
        // outreach_claim examines next for idle agents. Reuse that field for
        // window cleanup and retain tomorrow's actual schedule separately.
        state.following = state.next;
        state.next = dailyWindowEnd(a, now);
        state.waitingAt = scheduledFor;
        state.reason = "Waiting for local runner";
        return;
      }
      deadline = Math.min(deadline, Date.parse(state.next));
      clearWaiting(state);
    }
    if (!state.run) {
      state.run = {
        manual: !!state.manual,
        started: time,
        deadline,
        results: 0,
        duplicates: 0,
        empty: 0,
        usage: zero(),
      };
      state.manual = false;
    }
    const run = state.run;
    if (time + 5000 >= run.deadline)
      return finish(
        s,
        group,
        now,
        local && !run.usage.searches
          ? "Local runner did not claim work before the deadline"
          : "Duration limit reached"
      );
    if (!run.manual && (!a.enabled || !active(a, now)))
      return finish(s, group, now, "Outside active hours");
    if (run.manual && !run.usage.searches && state.completedAt > time - 5 * minute)
      return finish(
        s,
        group,
        now,
        "Recent results cached. Check the review queue or retry in five minutes."
      );
    if (run.lease) {
      if (run.lease.expires > time) return;
      // A missing result may have been billed. Release only unused candidate slots.
      settle(s, run.lease.reservation, { candidates: 0 }, run);
      delete run.lease;
      if (++run.empty >= 2) return finish(s, group, now, "Repeated interruptions");
    }
    if (run.notBefore > time) return;
    const shortage = enough(s, group, count, run.manual, time);
    if (shortage <= 0) return finish(s, group, now, "Inventory target reached or pending review");
    if (run.usage.searches >= a.maxSearches) return finish(s, group, now, "Search limit reached");
    if (local) {
      if (!localEnabled(ctx)) return finish(s, group, now, "Local runner disabled");
      if (!runner) {
        state.reason = "Waiting for local runner";
        return;
      }
    } else {
      const reason = aiUnavailable(ctx, true);
      if (reason) return finish(s, group, now, reason);
    }
    const used = s.research.usage[now.toISOString().slice(0, 10)] ?? zero();
    const limit = Math.min(
      shortage,
      a.maxCandidates - run.usage.candidates,
      s.budget.candidates - used.candidates,
      5
    );
    if (limit <= 0) return finish(s, group, now, "Candidate limit reached");
    const skip = Object.values(s.candidates)
      .filter((c) => c.group === group && Date.parse(c.checkedAt) > time - 30 * 86400000)
      .sort((a, b) => b.checkedAt.localeCompare(a.checkedAt))
      .slice(0, 20)
      .map((c) => c.company);
    const prompt = searchPrompt(group, a, limit, run.usage.searches + 1, skip);
    const minutes = local
      ? Math.min(
          3,
          s.budget.minutes - used.minutes,
          a.maxMinutes - run.usage.minutes,
          Math.ceil((run.deadline - time) / minute)
        )
      : 1;
    if (minutes <= 0) return finish(s, group, now, "Research minute limit reached");
    const amount = local
      ? { ...zero(), minutes, candidates: limit, searches: 1 }
      : estimate(ctx, prompt, true, limit);
    let reservation;
    try {
      reservation = reserve(s, now, amount, run, a);
    } catch (e) {
      return finish(s, group, now, safeError(e).message);
    }
    const expires = Math.min(run.deadline, time + minutes * minute);
    const timeoutMs = local
      ? Math.min(140000, Math.max(1000, expires - time - 10000))
      : Math.min(35000, expires - time - 3000);
    const lease: Lease = {
      id,
      group,
      claimedAt: time,
      expires,
      limit,
      reservation,
    };
    run.lease = lease;
    state.reason = "Researching";
    return { lease, prompt, timeoutMs };
  });
}

async function complete(
  ctx: Context,
  lease: Lease,
  records: Data[],
  usage?: Partial<Usage>,
  citations?: Set<string>,
  failure?: unknown
) {
  const { group } = lease;
  return await ctx.store.tx((s) => {
    const now = ctx.now(),
      state = s.research.groups[group],
      run = state.run;
    if (!run || run.lease?.id !== lease.id || run.lease.expires <= now.getTime()) return false;
    if (!enabled(ctx) || s.paused || (!run.manual && !s.agents[group].enabled)) {
      finish(s, group, now, "Paused");
      return false;
    }
    if (failure) {
      if (failure instanceof ProviderError && failure.blocked) s.research.blocked = failure.message;
      if (failure instanceof ProviderError && failure.retryAt) s.research.retryAt = failure.retryAt;
      finish(s, group, now, safeError(failure).message);
      return false;
    }
    delete run.lease;
    state.completedAt = now.getTime();
    const added = accept(s, lease, records, now, citations);
    const minutes = lease.claimedAt
      ? Math.max(1, Math.ceil((now.getTime() - lease.claimedAt) / minute))
      : lease.reservation.amount.minutes;
    settle(s, lease.reservation, { ...usage, minutes, candidates: added }, run);
    const a = s.agents[group];
    run.empty = added ? 0 : run.empty + 1;
    if (
      run.results >= a.maxCandidates ||
      run.usage.searches >= a.maxSearches ||
      run.empty >= 2 ||
      enough(s, group, state.inventory, run.manual, now.getTime()) <= 0 ||
      now.getTime() + 5000 >= run.deadline
    ) {
      finish(
        s,
        group,
        now,
        run.empty >= 2 ? "No new qualified results" : "Batch limit or target reached"
      );
    } else {
      run.notBefore = now.getTime() + (run.empty ? 2 : 1) * minute;
      state.reason = "Waiting for next batch";
    }
    return true;
  });
}

// One bounded provider request per claim. Subsequent ticks recheck the inventory,
// current settings, stop state, deadline and shared budget before continuing.
export async function researchTick(ctx: Context, group: Group) {
  if (group === "out_of_scope") return;
  const work = await issue(ctx, group, false);
  if (!work) return;
  let response;
  try {
    response = await hosted(ctx, work.prompt, true, work.timeoutMs);
  } catch (e) {
    await complete(ctx, work.lease, [], undefined, undefined, e);
    return;
  }
  const results = response.result?.candidates;
  await complete(
    ctx,
    work.lease,
    Array.isArray(results) ? results : [],
    response.usage ?? undefined,
    response.citations
  );
}

// The route verifies the revocable runner credential first. These operations cannot
// create a run, alter its budget, approve a prospect, access CRM data or send mail.
export async function localAction(ctx: Context, body: Data) {
  if (!enabled(ctx) || !localEnabled(ctx)) throw new InputError("Local research disabled.");
  if (body.action === "report" || body.action === "claim") {
    const status = body.action === "claim" ? "Online" : body.status;
    if (!["Online", "Sign-in required", "Plan limit", "Runner error"].includes(status))
      throw new InputError("Unknown runner state.");
    const blocked = await ctx.store.tx((s) => {
      const now = ctx.now();
      const runner = s.research.runner;
      runner.lastSeen = now.toISOString();
      if (status === "Plan limit") runner.retryAt = now.getTime() + 60 * minute;
      if (runner.retryAt > now.getTime()) {
        runner.status = "Plan limit";
        return true;
      }
      runner.status = status;
      return false;
    });
    if (body.action === "report") return {};
    if (blocked) return { task: null };
    for (const group of ACTIVE) {
      const work = await issue(ctx, group, true);
      if (work) {
        const {
          lease: { id, limit },
          prompt,
          timeoutMs,
        } = work;
        return { task: { id, group, prompt, limit, timeoutMs } };
      }
    }
    return { task: null };
  }
  if (body.action !== "complete" || !ACTIVE.includes(body.group) || !Array.isArray(body.records))
    throw new InputError("Invalid local submission.");
  const s = await ctx.store.read();
  const run = s.research.groups[body.group].run;
  if (
    s.agents[body.group].method !== "local" ||
    !run?.lease ||
    !body.id ||
    run.lease.id !== body.id ||
    body.records.length > run.lease.limit ||
    !(await complete(ctx, run.lease, body.records))
  )
    throw new InputError("Expired or unknown local task.");
  return { accepted: true };
}
