import { test } from "node:test";
import { createHash, createHmac } from "node:crypto";
import assert from "node:assert/strict";
import { readAdminConfig, signAdminToken, ADMIN_TOKEN_TTL_MS } from "../_shared/admin-auth.ts";
import { handler, makeContext } from "../_shared/outreach/handler.ts";
import { postgrest } from "../_shared/outreach/store.ts";
import { adminAction, initialState } from "../_shared/outreach/admin.ts";
import { optOutLink, renderMessage } from "../_shared/outreach/message.ts";

const clock = Date.parse("2026-06-01T13:00:00Z");
const env = {
  ADMIN_USERNAME: "admin",
  ADMIN_PASSWORD: "test",
  ADMIN_SESSION_SECRET: "k".repeat(32),
  OUTREACH_WORKER_TOKEN: "w".repeat(32),
  OUTREACH_RUNNER_TOKEN: "r".repeat(32),
  OUTREACH_UNSUBSCRIBE_SECRET: "z".repeat(32),
  SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
  APP_BASE_URL: "https://app.example.org",
  ALLOWED_ORIGINS: "https://app.example.org",
  OUTREACH_SENDER_NAME: "SOR",
  OUTREACH_MAILBOX: "info@example.org",
  OUTREACH_POSTAL_ADDRESS: "Example Street",
};
function setup(overrides = {}) {
  let revision = 0,
    now = clock;
  const config = { ...env, ...overrides };
  const deps = {
    env: (k) => config[k] || "",
    now: () => new Date(now),
    fetch: async () => {
      throw new Error("Unexpected network");
    },
  };
  const calls = [];
  const state = initialState();
  const store = {
    read: async () => structuredClone(state),
    tx: async (fn) => {
      const copy = structuredClone(state);
      const result = fn(copy);
      Object.assign(state, copy);
      return result;
    },
    inventory: async () => 0,
  };
  const ctx = makeContext(deps, store);
  // Fake RPC, also exercise serialization and the handler's real authentication boundary.
  const rpc = async (name, p) => {
    calls.push(name);
    if (name === "read")
      return p.p_known === revision
        ? null
        : {
            revision,
            config: structuredClone(state),
            records: { contacts: structuredClone(state.contacts) },
          };
    if (name === "commit") {
      assert.equal(p.p_revision, revision);
      revision++;
      Object.assign(state, structuredClone(p.p_config));
      for (const { collection, key, data } of p.p_changes)
        state[collection][key] = structuredClone(data);
      return true;
    }
    if (name === "verify_pulse")
      return p.p_family === "delivery" && p.p_stamp === clock / 1000 && p.p_mac === "a".repeat(64);
    if (name === "claim") return "job";
    if (name === "finish") return true;
    throw Error("Unexpected RPC");
  };
  const handle = handler({ ...deps, rpc });
  const send = (body, headers = {}) =>
    handle(
      new Request("https://example.org/outreach", {
        method: "POST",
        body: JSON.stringify(body),
        headers,
      })
    );
  return {
    state,
    ctx,
    calls,
    send,
    advance: (n) => (now += n),
    run: (body) => adminAction(ctx, body),
  };
}

test("outreach RPCs select public even on projects that default to dashboard", async () => {
  const config = { ...env, SUPABASE_SERVICE_ROLE_KEY: "test-only" };
  const rpc = postgrest(
    (key) => config[key],
    async (url, options) => {
      assert.equal(url, env.SUPABASE_URL + "/rest/v1/rpc/outreach_read");
      const headers = new Headers(options.headers);
      assert.equal(headers.get("content-profile"), "public");
      assert.equal(headers.get("accept-profile"), "public");
      return Response.json({ revision: 0 });
    }
  );
  assert.deepEqual(await rpc("read", { p_known: -1 }), { revision: 0 });
});

test("Vault signatures and runner fingerprints work without raw server credentials", async () => {
  const { send, calls } = setup({
    OUTREACH_WORKER_VAULT: "true",
    OUTREACH_WORKER_TOKEN: "",
    OUTREACH_RUNNER_TOKEN: "",
    OUTREACH_RUNNER_TOKEN_SHA256: createHash("sha256")
      .update(env.OUTREACH_RUNNER_TOKEN)
      .digest("hex"),
    OUTREACH_LOCAL_ENABLED: "true",
    OUTREACH_RESEARCH_ENABLED: "true",
  });
  const header = { "x-outreach-worker": "v1." + clock / 1000 + "." + "a".repeat(64) };
  const tick = { action: "tick", family: "delivery" };
  assert.equal((await send({ ...tick, family: "research" }, header)).status, 401);
  assert.deepEqual(calls, ["verify_pulse"]);
  assert.equal((await send(tick, header)).status, 200);
  const claim = { action: "claim" };
  assert.equal((await send(claim, { "x-outreach-runner": "x".repeat(64) })).status, 401);
  const runner = { "x-outreach-runner": env.OUTREACH_RUNNER_TOKEN };
  assert.equal((await send(claim, runner)).status, 200);
  assert.equal((await send(tick, runner)).status, 401);
});

test("dry run distinguishes missing service credentials, spending limits and local research", async () => {
  const { run, state } = setup({
    OUTREACH_PAID_ENABLED: "true",
    OUTREACH_LOCAL_ENABLED: "true",
    OUTREACH_RESEARCH_ENABLED: "true",
  });
  state.research.runner = { lastSeen: new Date(clock).toISOString(), status: "Online" };
  const page = await run({ action: "dashboard" });
  assert.equal(page.health.hubspot, "Missing OUTREACH_HUBSPOT_TOKEN");
  assert.equal(page.health.outlook, "Sending off · info@example.org");
  assert.equal(page.health.ai, "Missing OUTREACH_OPENAI_KEY");
  assert.equal(page.runner.status, "Online");
  assert.equal(page.live, false);
  const ready = setup({
    OUTREACH_PAID_ENABLED: "true",
    OUTREACH_OPENAI_KEY: "test-key-only",
    OUTREACH_OPENAI_INPUT_PER_M: "1",
    OUTREACH_OPENAI_OUTPUT_PER_M: "2",
    OUTREACH_OPENAI_MODEL: "test-model",
    OUTREACH_OPENAI_PRICED_MODEL: "test-model",
    OUTREACH_HUBSPOT_TOKEN: "test-crm-only",
  });
  const configured = await ready.run({ action: "dashboard" });
  assert.match(configured.health.ai, /budget/i);
  assert.equal(configured.health.hubspot, "Sync required");
  assert.equal(configured.live, false);
  assert.ok(!JSON.stringify(configured).includes("test-crm-only"));
  assert.ok(!JSON.stringify(configured).includes("test-key-only"));
});

test("admin, worker and research credentials are isolated, including token expiry", async () => {
  const { send, calls, advance, ctx } = setup();
  const admin = { "x-admin-token": (await signAdminToken(readAdminConfig(ctx.env), clock)).token };
  const stamp = clock / 1000;
  const mac = createHmac("sha256", env.OUTREACH_WORKER_TOKEN)
    .update("outreach:v1:tick:delivery:" + stamp)
    .digest("hex");
  const worker = { "x-outreach-worker": "v1." + stamp + "." + mac };
  const runner = { "x-outreach-runner": env.OUTREACH_RUNNER_TOKEN };
  for (const h of [{}, runner, worker, { ...admin, ...runner }, { "x-admin-token": "invalid" }])
    assert.equal((await send({ action: "dashboard" }, h)).status, 401);
  assert.equal((await send({ action: "tick", family: "delivery" }, runner)).status, 401);
  assert.equal((await send({ action: "report" }, worker)).status, 401);
  assert.equal(
    (await send({ action: "dashboard" }, { ...admin, origin: "https://elsewhere.test" })).status,
    403
  );
  assert.equal(calls.length, 0);
  const page = await (await send({ action: "dashboard" }, admin)).json();
  assert.equal(page.paused, true);
  assert.equal(page.budget.daily, 0);
  assert.equal(page.live, false);
  assert.equal(page.paid, false);
  assert.equal(page.mail, undefined);
  assert.equal(page.research, undefined);
  assert.equal((await send({ action: "pause", paused: false }, admin)).status, 200);
  const tick = { action: "tick", family: "delivery" };
  assert.equal((await send(tick, { "x-outreach-worker": env.OUTREACH_WORKER_TOKEN })).status, 401);
  assert.equal((await send({ ...tick, family: "research" }, worker)).status, 401);
  assert.equal((await send(tick, worker)).status, 200);
  advance(56000);
  assert.equal((await send(tick, worker)).status, 401);
  assert.equal((await send({ action: "claim" }, runner)).status, 400);
  advance(ADMIN_TOKEN_TTL_MS);
  assert.equal(
    (await send({ action: "settings", fallback: "there" }, admin)).status,
    401
  );
});

test("unsubscribe is opaque, idempotent, token-bound and suppresses duplicate records while paused", async () => {
  const { send, state, ctx, run } = setup();
  for (const id of ["1", "2"])
    state.contacts[id] = {
      id,
      email: id === "1" ? "A@example.org" : "a@example.org",
      group: id === "1" ? "talks" : "ria",
    };
  const link = await optOutLink(ctx.env, "A@example.org");
  assert.ok(!link.includes("example.org#") && !link.includes("@"));
  const token = link.split("#")[1].split(".")[1];
  assert.equal((await send({ action: "unsubscribe", token: "bad" + token })).status, 400);
  assert.equal(state.contacts[1].suppressed, undefined);
  for (let i = 0; i < 2; i++)
    assert.equal((await send({ action: "unsubscribe", token })).status, 200);
  assert.ok(state.contacts[1].suppressed && state.contacts[2].suppressed);
  assert.ok(state.mail.suppressions["a@example.org"]);
  await assert.rejects(
    run({ action: "updateContact", id: "2", operation: "resume" }),
    /Suppression/
  );
});

test("template validation, draft isolation, version checks, deletion and stage gaps", async () => {
  const { run, state, ctx } = setup();
  const msg = {
    action: "template",
    group: "talks",
    stage: 1,
    operation: "publish",
    version: 0,
    subject: "Hi {name}",
    body: "For {name}",
  };
  await assert.rejects(run({ ...msg, stage: 2 }), /earlier/);
  for (const subject of ["Hi {company}", "Hi {{name}}", "Hello\r\nBcc: injected@example.org"])
    await assert.rejects(run({ ...msg, subject }));
  await run(msg);
  await run({ ...msg, operation: "draft", version: 1, body: "Later" });
  await assert.rejects(run({ ...msg, version: 1 }), /changed/);
  const slot = state.templates.talks[0];
  assert.equal(slot.published.version, 1);
  assert.equal(slot.published.body, msg.body);
  const preview = await run({ ...msg, action: "preview", name: "$&" });
  assert.equal(preview.subject, "Hi $&");
  assert.match(preview.body, /Example Street.*\nUnsubscribe/);
  assert.throws(() => renderMessage(ctx.env, msg, "Bad\r\nInjected", "url"));
  assert.equal((await run({ ...msg, action: "preview" })).subject, "Hi there");
  await run({
    action: "schedule",
    group: "talks",
    schedule: { ...state.schedules.talks, enabled: true, stages: 1 },
  });
  await run({ ...msg, version: 2, operation: "delete" });
  assert.equal(state.schedules.talks.enabled, false);
  assert.deepEqual(state.templates.talks[0], { version: 3 });
});

test("preview changes no state, invalid schedules are rejected, shortening never restarts", async () => {
  const { state, run } = setup();
  const schedule = { ...state.schedules.talks, limit: 0 };
  const before = structuredClone(state);
  const preview = await run({ action: "previewRun", schedule, group: "talks" });
  assert.equal(preview.runs.length, 3);
  assert.deepEqual(state, before);
  for (const patch of [
    { hours: 0 },
    { hours: -1 },
    { time: "26:00" },
    { enabled: true },
    { timezone: "Fake/Timezone" },
    { wait1: 0 },
  ]) {
    await assert.rejects(
      run({ action: "schedule", group: "talks", schedule: { ...schedule, ...patch } })
    );
  }
  await assert.rejects(
    run({ action: "schedule", group: "out_of_scope", schedule: { ...schedule, enabled: true } })
  );
  state.contacts[1] = { id: "1", group: "talks", history: [{ stage: 1 }] };
  for (const stages of [1, 3])
    await run({ action: "schedule", group: "talks", schedule: { ...schedule, stages } });
  assert.equal(state.contacts[1].sequenceEnded, true);
});

test("contacts due through a Toronto date include its evening after UTC midnight", async () => {
  const { state, run } = setup();
  state.paused = false;
  Object.assign(state.schedules.talks, { enabled: true, time: "22:30" });
  state.templates.talks[0].published = { version: 1, body: "Message", subject: "Hello" };
  state.contacts[1] = {
    id: "1",
    group: "talks",
    email: "chair@example.org",
    sendcount: 0,
    verification: "verified",
    basis: "express",
    evidence: "Workshop request",
  };
  state.consents.push({ email: "chair@example.org", group: "talks", grantedAt: "2026-05-15T12:00:00Z", withdrawnAt: null });
  const result = await run({ action: "contacts", due: "2026-06-01" });
  assert.equal(result.rows[0].nextAt, "2026-06-02T02:30:00.000Z");
  assert.equal((await run({ action: "contacts", due: "2026-05-31" })).total, 0);
  await assert.rejects(run({ action: "contacts", due: "invalid" }), /valid due date/);
});

test("consent cannot be set through contact edits, pagination and previews consume no quota", async () => {
  const { state, run } = setup();
  state.contacts[1] = {
    id: "1",
    group: "talks",
    email: "a@example.org",
    firstName: "Alex",
    lastName: "Doe",
    sendcount: 0,
    status: "",
    verification: "verified",
  };
  const basis = {
    action: "updateContact",
    id: "1",
    operation: "basis",
    basis: "implied",
    evidence: "Event sign-up",
  };
  await assert.rejects(run(basis), /Unknown contact operation/);
  assert.equal((await run({ action: "contact", id: "1" })).consentOnFile, false);
  assert.equal(
    (
      await run({
        action: "contacts",
        q: "alex",
        stage: 1,
        verification: "verified",
        page: 1,
        pageSize: 1,
      })
    ).rows.length,
    0
  );
  assert.equal((await run({ action: "contacts", group: "talks", q: "Alex Doe" })).total, 1);
  assert.equal(
    (await run({ action: "preview", contactId: "1", body: "Message", subject: "{name}" })).subject,
    "Alex"
  );
  assert.equal(state.contacts[1].sendcount, 0);
});

test("nine distinct starter drafts render safely and never repopulate a deleted stage", async () => {
  const { state, run } = setup();
  const subjects = new Set();
  for (const group of ["talks", "ria", "investors"]) {
    assert.equal(state.schedules[group].enabled, false);
    for (const { draft, published } of state.templates[group]) {
      assert.equal(published, undefined);
      subjects.add(draft.subject);
      const preview = await run({ action: "preview", ...draft, name: "" });
      assert.match(preview.body, /^Hi there,/);
      assert.match(preview.body, /Unsubscribe from all SOR outreach/);
      assert.doesNotMatch(preview.body, /[{}]/);
    }
  }
  assert.equal(subjects.size, 9);
  assert.ok(state.templates.out_of_scope.every((t) => !t.draft && !t.published));
  await run({ action: "template", group: "ria", stage: 2, operation: "delete", version: 0 });
  const dashboard = await run({ action: "dashboard" });
  assert.deepEqual(dashboard.templates.ria[1], { version: 1 });
  assert.ok(initialState().templates.ria[1].draft);
  assert.equal(dashboard.launch.out_of_scope, undefined);
});

function readyGroup(overrides = {}) {
  const f = setup({
    OUTREACH_LIVE: "true",
    OUTREACH_CRM_WRITES: "true",
    OUTREACH_HUBSPOT_TOKEN: "mock",
    OUTREACH_HUBSPOT_PORTAL_ID: "123",
    OUTREACH_GRAPH_CLIENT_SECRET: "mock",
    OUTREACH_GRAPH_TENANT_ID: "mock",
    OUTREACH_GRAPH_CLIENT_ID: "mock",
    ...overrides,
  });
  f.state.paused = false;
  Object.assign(f.state.mail, {
    propertiesCheckedAt: clock,
    health: { syncedAt: clock },
    inboxSynced: clock,
    sentitemsSynced: clock,
  });
  f.state.contacts["5"] = {
    id: "5",
    group: "talks",
    email: "person@example.org",
    firstName: "Morgan",
    lastName: "Example",
    verification: "verified",
    sendcount: 0,
    basis: "express",
    evidence: "Test fixture",
    status: "",
  };
  f.state.consents.push({ email: "person@example.org", group: "talks", grantedAt: "2026-05-15T12:00:00Z", withdrawnAt: null });
  return f;
}
const approval = { action: "launch", group: "talks", approve: true };

test("approval atomically publishes the saved stages for one group without dispatch", async () => {
  const { run, state } = readyGroup();
  state.schedules.talks.stages = 2;
  await run({
    action: "template",
    group: "talks",
    stage: 1,
    version: 0,
    operation: "publish",
    subject: "Keep",
    body: "Hello",
  });
  const before = structuredClone(state);
  const { launch, forecasts } = await run({ action: "dashboard" });
  assert.deepEqual(launch.talks.blockers, []);
  assert.equal(launch.talks.expected, 1);
  assert.equal(forecasts.talks.introductions, 1); // Already published introduction.
  assert.deepEqual(before, state);
  const action = { ...approval, review: launch.talks.review };
  await assert.rejects(run({ ...action, approve: false }));
  await assert.rejects(run({ ...action, group: "out_of_scope" }));
  await run(action);
  assert.equal(state.schedules.talks.enabled, true);
  assert.equal(state.schedules.talks.anchor, new Date(clock).toISOString());
  assert.equal(state.schedules.ria.enabled, false);
  assert.equal(state.templates.talks[0].published.subject, "Keep");
  assert.equal(state.templates.talks[1].published.body, before.templates.talks[1].draft.body);
  assert.equal(state.templates.talks[2].published, undefined);
  assert.deepEqual(state.contacts, before.contacts);
  assert.deepEqual(state.mail.ledger, {});
  await assert.rejects(run(action));
  await run({ action: "stopGroup", group: "talks" });
  assert.equal(state.schedules.talks.enabled, false);
  assert.equal(state.paused, false);
});

test("a stale review or failed preflight leaves templates and schedules untouched", async () => {
  for (const change of [
    (s) => (s.paused = true),
    (s) => (s.schedules.talks.limit = 0),
    (s) => (s.contacts[5].sendcount = null),
    (s) => (s.consents = []),
    (s) => (s.contacts[5].suppressed = true),
    (s) => (s.mail.inboxSynced = 0),
    (s) => (s.mail.schemaErrors = ["bad property"]),
    (s) => (s.schedules.talks.time = "12:00"),
    (s) => s.templates.talks[1].version++,
    (s) => (s.templates.talks[2].draft.subject = ""),
    (s) => (s.templates.talks[0].published = { subject: "Older", body: "Older" }),
  ]) {
    const { state, run } = readyGroup();
    const { review } = (await run({ action: "dashboard" })).launch.talks;
    change(state);
    const before = structuredClone(state);
    await assert.rejects(run({ ...approval, review }));
    assert.deepEqual(state, before);
  }
  const f = readyGroup({
    OUTREACH_LIVE: "false",
    OUTREACH_GRAPH_CLIENT_ID: "",
    OUTREACH_POSTAL_ADDRESS: "",
  });
  const plan = (await f.run({ action: "dashboard" })).launch.talks;
  assert.match(plan.blockers.join(" "), /Graph.*POSTAL_ADDRESS.*OUTREACH_LIVE/);
  await assert.rejects(f.run({ ...approval, review: plan.review }));
  assert.equal(f.state.schedules.talks.enabled, false);
});

test("outreach can use an isolated public unsubscribe page only on an allowed origin", async () => {
  const config = {
    APP_BASE_URL: "http://localhost:3000",
    OUTREACH_PUBLIC_ORIGIN: "https://app.example.org/",
  };
  const { ctx } = readyGroup(config);
  assert.equal(ctx.live, true);
  const url = new URL(await optOutLink(ctx.env, "mock@example.org"));
  assert.equal(url.origin, "https://app.example.org");
  assert.equal(url.pathname, "/outreach-unsubscribe.html");
  assert.equal(
    readyGroup({ ...config, ALLOWED_ORIGINS: "https://other.example.org" }).ctx.live,
    false
  );
  assert.equal(
    readyGroup({ ...config, OUTREACH_PUBLIC_ORIGIN: "http://app.example.org" }).ctx.live,
    false
  );
});
