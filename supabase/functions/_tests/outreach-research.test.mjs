import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { runOnce } from "../../../scripts/outreach-local.mjs";
import { initialState } from "../_shared/outreach/admin.ts";
import {
  estimate,
  validateCandidate,
  validateDraft,
} from "../_shared/outreach/research-provider.ts";
import {
  config,
  nextRun,
  maxRuns,
  active,
  dailyWindowEnd,
} from "../_shared/outreach/research-clock.ts";
import {
  researchAction,
  researchTick,
  researchView,
  localAction,
} from "../_shared/outreach/research.ts";

const sample = {
  firstName: "Jane",
  lastName: "Doe",
  title: "Program chair",
  company: "Example Club",
  email: "jane@club.example",
  fit: "Program for investors",
  source: "https://club.example/program",
  evidence: "Program chair Jane Doe, jane@club.example",
};
const settings = {
  OUTREACH_RESEARCH_ENABLED: "true",
  OUTREACH_LOCAL_ENABLED: "true",
  OUTREACH_OPENAI_KEY: "test",
  OUTREACH_OPENAI_MODEL: "test-model",
  OUTREACH_OPENAI_PRICED_MODEL: "test-model",
  OUTREACH_OPENAI_INPUT_PER_M: "1",
  OUTREACH_OPENAI_OUTPUT_PER_M: "2",
  OUTREACH_OPENAI_SEARCH_USD: "0.01",
  OUTREACH_HUBSPOT_TOKEN: "test",
  OUTREACH_HUBSPOT_PORTAL_ID: "222",
};
const budget = {
  daily: 2,
  monthly: 5,
  candidates: 50,
  minutes: 60,
  searches: 15,
  tokens: 1_000_000,
};
function response(candidates = [sample]) {
  return Response.json({
    status: "completed",
    usage: { input_tokens: 1000, output_tokens: 500 },
    output: [
      { type: "web_search_call", action: { sources: [{ url: sample.source }] } },
      { type: "message", content: [{ type: "output_text", text: JSON.stringify({ candidates }) }] },
    ],
  });
}
function fixture() {
  const now = new Date("2026-12-14T14:00:00.000Z");
  let state = initialState();
  state.paused = false;
  state.mail.propertiesCheckedAt = now.getTime();
  state.budget = { ...budget };
  for (const a of Object.values(state.agents)) a.maxUsd = 1;
  const env = { ...settings };
  const calls = [];
  const ctx = {
    env: (k) => env[k] || "",
    now: () => new Date(now),
    paid: true,
    writes: false,
    live: false,
    fetch: async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      return response();
    },
    store: {
      read: async () => structuredClone(state),
      inventory: async () => 0,
      tx: async (fn) => {
        const next = structuredClone(state);
        const value = fn(next);
        state = next;
        return value;
      },
    },
  };
  return {
    ctx,
    env,
    calls,
    read: () => state,
    view: () => researchView(ctx, state),
    advance: (minutes) => now.setMinutes(now.getMinutes() + minutes),
    start: (group = "talks") => researchAction(ctx, { action: "agent", command: "run", group }),
    save: (overrides, group = "talks") =>
      researchAction(ctx, {
        action: "agent",
        command: "save",
        group,
        agent: { ...state.agents[group], ...overrides },
      }),
    tick: (group = "talks") => researchTick(ctx, group),
    runner: (body = { action: "claim" }) => localAction(ctx, body),
    approve: (id) => researchAction(ctx, { action: "review", command: "approve", id }),
  };
}

test("local schedule slots cross Toronto DST and respect overnight windows", () => {
  const a = config({ ...initialState().agents.talks, enabled: true });
  assert.equal(nextRun(a, new Date("2026-03-07T14:00Z")), "2026-03-08T13:00:00.000Z");
  assert.equal(nextRun(a, new Date("2026-10-31T13:00Z")), "2026-11-01T14:00:00.000Z");
  const overnight = config({ ...a, start: "22:00", end: "02:00", frequency: "hourly" });
  assert.equal(maxRuns(overnight), 4);
  assert.equal(active(overnight, new Date("2026-12-14T06:00Z")), true);
  assert.equal(active(overnight, new Date("2026-12-14T07:00Z")), false);
  const gap = config({ ...a, start: "01:00", end: "02:30" });
  assert.equal(dailyWindowEnd(gap, new Date("2026-03-08T06:00Z")), "2026-03-08T07:00:00.000Z");
  assert.equal(dailyWindowEnd(gap, new Date("2026-11-01T05:00Z")), "2026-11-01T07:30:00.000Z");
  assert.equal(maxRuns(config({ ...a, frequency: "times", times: "09:00,14:00" })), 2);
  assert.equal(maxRuns(config({ ...a, frequency: "custom", intervalMinutes: 120 })), 4);
  assert.throws(() => config({ ...a, frequency: "times", times: "02:00" }));
});

test("disabled flags, paused outreach, missing pricing and zero budget make no provider calls", async () => {
  for (const variant of ["paid", "paused", "credits", "price", "search", "switch"]) {
    const f = fixture();
    await f.start();
    if (variant === "paid") f.ctx.paid = false;
    if (variant === "paused") f.read().paused = true;
    if (variant === "credits") f.read().budget = initialState().budget;
    if (variant === "price") f.env.OUTREACH_OPENAI_MODEL = "unknown";
    if (variant === "search") f.env.OUTREACH_OPENAI_SEARCH_USD = "";
    if (variant === "switch") f.env.OUTREACH_RESEARCH_ENABLED = "false";
    await f.tick();
    assert.equal(f.calls.length, 0);
    assert.equal(f.view().budget.today, 0);
  }
});

test("inventory and pending reviews fill a three-day target and zero needs an override", async () => {
  const f = fixture();
  let checks = 0;
  f.ctx.store.inventory = async () => {
    checks++;
    return 35;
  };
  f.read().candidates.one = { group: "talks", status: "pending" };
  await f.save({ enabled: true, frequency: "continuous" });
  await f.tick();
  assert.equal(checks, 0);
  f.advance(15);
  await f.tick();
  assert.equal(f.view().agents.talks.targetCount, 36);
  assert.equal(checks, 1);
  assert.equal(f.calls.length, 0);
  f.read().schedules.talks.limit = 0;
  await assert.rejects(f.save({ enabled: true, frequency: "continuous" }), /inventory target/);
});

test("one lease per operation, one shared daily and monthly budget, no extra retries", async () => {
  for (const cap of ["daily", "monthly"]) {
    const f = fixture();
    f.read().budget[cap] = estimate(f.ctx, "x", true).usd;
    await Promise.all([f.start(), f.start("ria"), f.start("investors")]);
    const release = Promise.withResolvers();
    const entered = Promise.withResolvers();
    let calls = 0;
    f.ctx.fetch = async () => {
      calls++;
      entered.resolve();
      await release.promise;
      return response();
    };
    const inFlight = f.tick();
    await entered.promise;
    await f.tick();
    await f.tick("ria");
    await f.tick("investors");
    assert.equal(calls, 1);
    assert.match(f.view().agents.ria.reason, /daily or monthly/);
    await assert.rejects(
      researchAction(f.ctx, { action: "draft", group: "talks", stage: 1 }),
      /budget/
    );
    release.resolve();
    await inFlight;
    assert.equal(f.view().budget.today, 0.012);
    assert.equal(f.view().budget.tokensUsed, 1500);
    assert.equal(f.view().budget.candidatesUsed, 1);
    assert.equal(f.view().budget.searchesUsed, 1);
  }
});

test("discovery checks citations, deduplicates and imports unverified exactly once after approval", async () => {
  const f = fixture();
  const duplicate = { ...sample, email: "JANE@club.example" };
  const known = { ...sample, email: "known@club.example", evidence: "Known at known@club.example" };
  const unknown = {
    ...sample,
    source: "https://other.example/program",
    email: "other@club.example",
    evidence: "Ask other@club.example",
  };
  f.read().contacts["4"] = { ...known, id: "4" };
  f.ctx.fetch = async (url, init) => {
    assert.equal(url, "https://api.openai.com/v1/responses");
    const request = JSON.parse(init.body);
    assert.equal(request.max_tool_calls, 1);
    assert.equal(request.tools[0].type, "web_search");
    assert.equal(request.store, false);
    return response([sample, duplicate, known, unknown]);
  };
  await f.start();
  await f.tick();
  const [prospect] = f.view().candidates;
  assert.equal(f.view().candidates.length, 1);
  assert.match(prospect.warning, /Possible/);
  assert.equal(f.view().agents.talks.duplicates, 2);
  await assert.rejects(f.approve(prospect.id), /CRM writes/);
  f.ctx.writes = true;
  let posts = 0;
  let created;
  f.ctx.fetch = async (url, init) => {
    assert.match(url, /^https:\/\/api\.hubapi\.com/);
    if (init.method === "POST") {
      posts++;
      created = JSON.parse(init.body);
      return Response.json({ id: "5" });
    }
    if (!created) return Response.json({}, { status: 404 });
    return Response.json({ id: "5", ...created });
  };
  const two = await Promise.allSettled([f.approve(prospect.id), f.approve(prospect.id)]);
  assert.deepEqual(
    two.map((a) => a.status),
    ["fulfilled", "rejected"]
  );
  assert.equal(posts, 1);
  assert.equal(created.properties.sendcount, "0");
  assert.equal(created.properties.sor_contact_verification, "unverified");
  assert.equal(f.read().contacts["5"].basis, undefined);
  assert.equal(f.view().candidates[0].status, "approved");
  assert.equal(f.view().budget.costPerApproval, 0.012);
  await assert.rejects(f.approve(prospect.id));
});

test("ambiguous provider failure keeps reservation and never logs provider content", async () => {
  const f = fixture();
  f.ctx.fetch = async () => {
    throw new Error("secret");
  };
  await f.start();
  await f.tick();
  assert.equal(f.view().budget.today, estimate(f.ctx, "x", true).usd);
  assert.doesNotMatch(JSON.stringify(f.view()), /secret/);
  assert.equal(f.view().agents.talks.running, false);
});

test("unavailable credits pause shared metered operations before trying another agent", async () => {
  const f = fixture();
  let calls = 0;
  f.ctx.fetch = async () => {
    calls++;
    return Response.json({ error: { code: "insufficient_quota" } }, { status: 429 });
  };
  await f.start();
  await f.tick();
  await f.start("ria");
  await f.tick("ria");
  assert.match(f.view().aiReason, /credits/);
  assert.equal(calls, 1);
});

test("drafting uses earlier messages and shares budget without publishing", async () => {
  const f = fixture();
  f.read().templates.talks[0] = {
    published: { subject: "Welcome", body: "Earlier message" },
    version: 1,
  };
  const copy = { subject: "New", body: "Hello {name}" };
  f.ctx.fetch = async (_url, init) => {
    const request = JSON.parse(init.body);
    assert.match(request.input, /Earlier message/);
    assert.match(request.input, /Be direct/);
    assert.equal(request.tools, undefined);
    return Response.json({
      status: "completed",
      usage: { input_tokens: 1000, output_tokens: 500 },
      output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(copy) }] }],
    });
  };
  assert.deepEqual(
    await researchAction(f.ctx, {
      action: "draft",
      group: "talks",
      stage: 2,
      instructions: "Be direct",
      improve: true,
      ...copy,
    }),
    copy
  );
  assert.equal(f.view().budget.today, 0.002);
  assert.equal(f.read().templates.talks[1].published, undefined);
  assert.throws(() => validateDraft({ ...copy, body: "No token" }, copy));
  assert.throws(() => validateDraft({ ...copy, subject: "{fake}" }, copy));
  assert.throws(() => validateCandidate({ ...sample, email: "guessed@club.example" }));
  assert.throws(() => validateCandidate({ ...sample, source: "https://127.0.0.1" }));
});

test("offline local execution never falls back and expired claims cannot commit", async () => {
  const f = fixture();
  f.ctx.paid = false;
  await f.save({ method: "local" });
  assert.equal((await f.runner()).task, null);
  await f.start();
  await f.tick();
  f.advance(4);
  await f.tick();
  assert.equal(f.view().runner.status, "Offline");
  assert.equal(f.calls.length, 0);
  const { task } = await f.runner();
  assert.equal((await f.runner()).task, null);
  f.advance(2);
  assert.equal((await f.runner()).task, null);
  f.advance(1);
  const next = (await f.runner()).task;
  assert.notEqual(task.id, next.id);
  await assert.rejects(f.runner({ ...task, action: "complete", records: [sample] }));
  await f.runner({ ...next, action: "complete", records: [sample] });
  await assert.rejects(f.runner({ ...next, action: "complete", records: [sample] }));
  assert.equal(f.view().candidates.length, 1);
  assert.equal(f.view().budget.today, 0);
  assert.equal(f.calls.length, 0);
});

async function dailyLocal(overrides = {}) {
  const f = fixture();
  f.ctx.paid = false;
  f.advance(-1); // 08:59 Toronto
  await f.save({ enabled: true, method: "local", maxSearches: 1, ...overrides });
  f.advance(1);
  await f.tick();
  return f;
}

test("daily local work starts at first actual claim after the computer wakes", async () => {
  const f = await dailyLocal();
  const group = () => f.read().research.groups.talks;
  assert.equal(group().waitingAt, "2026-12-14T14:00:00.000Z");
  assert.equal(group().next, "2026-12-14T22:00:00.000Z"); // SQL wakes at closing.
  assert.equal(f.view().agents.talks.nextRun, "2026-12-15T14:00:00.000Z");
  f.advance(10);
  await f.tick();
  f.advance(196); // 12:26 Toronto
  await f.runner({ action: "report", status: "Online" });
  await f.tick();
  await f.start(); // A repeated UI command cannot convert a waiting task into manual work.
  assert.equal(f.view().agents.talks.elapsed, 0);
  assert.equal(f.view().agents.talks.running, true);
  assert.match(f.view().agents.talks.reason, /Waiting for local runner/);
  assert.equal(group().run, undefined);
  assert.deepEqual(f.read().research.usage, {});
  assert.equal(f.read().research.history.length, 0);
  const claims = await Promise.all([f.runner(), f.runner()]);
  const tasks = claims.map((v) => v.task).filter(Boolean);
  assert.equal(tasks.length, 1);
  assert.equal(group().run.manual, false);
  assert.equal(group().run.deadline, f.ctx.now().getTime() + 600000);
  assert.equal(group().next, "2026-12-15T14:00:00.000Z");
  assert.equal(group().run.lease.expires, f.ctx.now().getTime() + 180000);
  assert.equal(tasks[0].timeoutMs, 140000);
  assert.equal(f.view().budget.minutesUsed, 3);
  assert.equal(f.view().budget.searchesUsed, 1);
  await f.runner({ ...tasks[0], action: "complete", records: [sample] });
  await f.tick();
  assert.equal((await f.runner()).task, null);
  assert.equal(f.view().agents.talks.results, 1);
  assert.equal(f.view().budget.minutesUsed, 1);
  assert.equal(f.view().agents.talks.nextRun, "2026-12-15T14:00:00.000Z");
  assert.equal(f.read().research.history.length, 1);
  assert.equal(f.calls.length, 0);
});

test("daily local work skips expired slots and never carries over a missed day", async () => {
  const f = await dailyLocal();
  f.advance(480); // End at 17:00 is exclusive.
  assert.equal(Date.parse(f.read().research.groups.talks.next), f.ctx.now().getTime());
  await f.tick();
  assert.equal(f.read().research.groups.talks.next, "2026-12-15T14:00:00.000Z");
  assert.equal((await f.runner()).task, null);
  assert.match(f.view().agents.talks.reason, /Skipped window/);
  assert.equal(f.view().agents.talks.running, false);
  f.advance(960); // Next day 09:00. A runner cannot create its own scheduled work.
  assert.equal((await f.runner()).task, null);
  await f.tick();
  f.advance(1440); // No claim again. Only today's scheduled tick can arm a new slot.
  assert.equal((await f.runner()).task, null);
  await f.tick();
  const { task } = await f.runner();
  assert.ok(task);
  await f.runner({ ...task, action: "complete", records: [] });
  assert.equal((await f.runner()).task, null);
  assert.equal(f.view().budget.searchesUsed, 1);
  assert.equal(f.read().research.history.length, 1);
});

test("local lease is bounded by daily minutes, agent minutes and window close", async () => {
  for (const cap of ["daily", "agent", "closing"]) {
    const f = await dailyLocal({ maxMinutes: cap === "agent" ? 1 : 10 });
    if (cap === "daily") f.read().budget.minutes = 1;
    if (cap === "closing") f.advance(479);
    const { task } = await f.runner();
    assert.equal(task.timeoutMs, 50000, cap);
    assert.equal(f.view().budget.minutesUsed, 1);
    assert.equal(f.read().research.groups.talks.run.lease.expires, f.ctx.now().getTime() + 60000);
  }
});

test("daily Local Codex windows use the agent calendar across both UTC and Toronto midnight", async () => {
  const f = await dailyLocal({ start: "22:00", end: "02:00" });
  f.advance(780);
  await f.tick();
  assert.equal(f.read().research.groups.talks.waitingAt, "2026-12-15T03:00:00.000Z");
  f.advance(120); // Still within active hours, but a different local calendar day.
  assert.equal((await f.runner()).task, null);
  assert.equal(f.view().agents.talks.running, false);
  assert.equal(f.view().budget.searchesUsed, 0);
  const g = await dailyLocal({ start: "18:00", end: "23:00" });
  g.advance(540);
  await g.tick();
  g.advance(90); // 19:30 Toronto, same local day after UTC midnight.
  assert.ok((await g.runner()).task);
});

test("daily waiting honors stop, rescheduling, global pause, agent switches and caps", async () => {
  for (const change of ["stop", "reschedule", "pause", "off", "server", "budget"]) {
    const f = await dailyLocal();
    f.advance(31);
    if (change === "stop")
      await researchAction(f.ctx, { action: "agent", group: "talks", command: "stop" });
    if (change === "reschedule") await f.save({ start: "11:00" });
    if (change === "pause") f.read().paused = true;
    if (change === "off") await f.save({ enabled: false });
    if (change === "server") f.env.OUTREACH_LOCAL_ENABLED = "false";
    if (change === "budget") f.read().budget.searches = 0;
    await f.tick();
    f.env.OUTREACH_LOCAL_ENABLED = "true";
    f.read().paused = false;
    assert.equal((await f.runner()).task, null, change);
    assert.equal(f.view().agents.talks.running, false, change);
    assert.equal(f.view().budget.searchesUsed, 0, change);
  }
});

test("manual and hourly local work still expire instead of waiting all day", async () => {
  for (const manual of [true, false]) {
    const f = await dailyLocal(manual ? { enabled: false } : { frequency: "hourly" });
    if (manual) {
      await f.start();
      await f.tick();
    }
    f.advance(11);
    await f.tick();
    assert.equal((await f.runner()).task, null);
    assert.match(f.view().agents.talks.reason, /did not claim/);
    assert.equal(f.view().budget.searchesUsed, 0);
  }
});

test("stop invalidates the local claim immediately", async () => {
  const f = fixture();
  await f.save({ method: "local" });
  await f.start();
  await f.tick();
  const { task } = await f.runner();
  await researchAction(f.ctx, { action: "agent", group: "talks", command: "stop" });
  await assert.rejects(f.runner({ ...task, action: "complete", records: [sample] }));
  assert.equal(f.view().candidates.length, 0);
});

test("owner runner uses a separate child environment and validates JSON before returning it", async () => {
  const token = "sensitive".repeat(8),
    requests = [];
  const env = {
    SUPABASE_URL: "https://demo.supabase.co",
    OUTREACH_RUNNER_TOKEN: token,
    CODEX_HOME: tmpdir(),
    OPENAI_API_KEY: "never",
  };
  const task = { id: "demo", group: "talks", prompt: "Public sources", timeoutMs: 30000, limit: 1 };
  const request = async (_url, init) => {
    assert.equal(init.headers["x-outreach-runner"], token);
    requests.push(JSON.parse(init.body));
    return Response.json({ task });
  };
  await runOnce(env, request, (_bin, args, options) => {
    assert.equal(options.env.OUTREACH_RUNNER_TOKEN, undefined);
    assert.equal(options.env.OPENAI_API_KEY, undefined);
    if (args[0] === "login") return { status: 0, stderr: "Logged in using ChatGPT" };
    assert.ok(args.includes("read-only"));
    assert.ok(args.includes("--output-schema"));
    assert.equal(options.shell, false);
    return {
      status: 0,
      stdout: JSON.stringify({ candidates: [{ ...sample, status: "approved" }] }),
    };
  });
  assert.deepEqual(requests, [
    { action: "claim" },
    { action: "complete", id: "demo", group: "talks", records: [sample] },
  ]);
  await runOnce(env, request, () => ({ status: 1 }));
  assert.equal(requests.at(-1).status, "Sign-in required");
});

test("provider retry guidance covers drafts and all research agents", async () => {
  const f = fixture();
  f.ctx.fetch = async () =>
    Response.json(
      { error: { code: "rate_limit_exceeded" } },
      { status: 429, headers: { "retry-after": "120" } }
    );
  await f.start();
  await f.tick();
  assert.match(f.view().aiReason, /cooling/);
  f.advance(1);
  await assert.rejects(
    researchAction(f.ctx, { action: "draft", group: "talks", stage: 1 }),
    /cooling/
  );
  f.advance(2);
  assert.equal(f.view().aiReason, "");
});

test("repeated Run once reuses cached results, rejections prevent repeat enrollment", async () => {
  const f = fixture();
  await f.save({ maxSearches: 1 });
  await f.start();
  await f.tick();
  const id = f.view().candidates[0].id;
  await researchAction(f.ctx, {
    action: "review",
    command: "edit",
    id,
    candidate: { ...sample, status: "approved", title: "Speaker chair" },
  });
  assert.equal(f.view().candidates[0].status, "pending");
  assert.equal(f.view().candidates[0].title, "Speaker chair");
  await researchAction(f.ctx, { action: "review", command: "reject", id });
  await f.start();
  await f.tick();
  assert.equal(f.calls.length, 1);
  assert.match(f.view().agents.talks.reason, /cached/);
  f.advance(10);
  await f.start();
  await f.tick();
  assert.equal(f.calls.length, 2);
  assert.equal(f.view().candidates.length, 1);
  assert.equal(f.view().candidates[0].status, "rejected");
});

test("local plan exhaustion prevents new tasks and never switches providers", async () => {
  const f = fixture();
  await f.save({ method: "local" });
  await f.start();
  await f.tick();
  await f.runner({ action: "report", status: "Plan limit" });
  assert.equal((await f.runner()).task, null);
  assert.equal(f.view().runner.status, "Plan limit");
  assert.equal(f.calls.length, 0);
});
