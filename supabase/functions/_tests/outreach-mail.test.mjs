import { test } from "node:test";
import assert from "node:assert/strict";
import { initialState, adminAction } from "../_shared/outreach/admin.ts";
import { renderMessage } from "../_shared/outreach/message.ts";
import {
  mailTick,
  contactView,
  nextRuns,
  previewRun,
  checkHubSpot,
  importContact,
} from "../_shared/outreach/mail.ts";
import { propertyErrors } from "../_shared/outreach/hubspot.ts";
import { validateCandidate } from "../_shared/outreach/research-provider.ts";

const monday = "2026-03-02T15:00:00.000Z"; // 10 AM Toronto before DST
const later = "2026-03-09T14:00:00.000Z";
const last = "2026-03-16T14:00:00.000Z";
const address = (n) => "member" + n + "@club.example";
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const defs = [
  ...[
    "firstname",
    "lastname",
    "email",
    "company",
    "jobtitle",
    "hs_email_optout",
    "hs_email_hard_bounce_reason",
    "sor_introduction_source",
    "sor_prospect_research",
    "personalized_sor_pitch",
  ].map((name) => ({ name, type: "string" })),
  { name: "sendcount", type: "number" },
  ...Object.entries({
    sor_outreach_group: ["talks", "ria", "investors", "out_of_scope"],
    sor_outreach_priority: ["high", "medium", "low"],
    sor_contact_verification: ["verified", "unverified", "bounced"],
    sor_outreach_status: ["sent_awaiting_reply", "reply_received_handoff", "not_a_fit"],
  }).map(([name, values]) => ({
    name,
    type: "enumeration",
    options: values.map((value) => ({ value })),
  })),
];

function harness() {
  const state = initialState();
  const remote = {};
  const calls = [];
  const sent = [];
  const inbox = [];
  const control = {};
  state.paused = false;
  state.schedules.talks.enabled = true;
  for (const [i, slot] of state.templates.talks.entries()) {
    slot.published = {
      subject: "Stage " + (i + 1) + " for {name}",
      body: "Hello {name}, may I speak at your club?",
      version: 2,
    };
    slot.version = 3;
    slot.draft = { subject: "Unpublished", body: "Hidden" };
  }
  const env = (k) =>
    ({
      OUTREACH_MAILBOX: "sender@sor.example",
      OUTREACH_SENDER_NAME: "SOR",
      OUTREACH_POSTAL_ADDRESS: "Toronto, Canada",
      OUTREACH_HUBSPOT_PORTAL_ID: "12",
      OUTREACH_HUBSPOT_TOKEN: "mock",
      OUTREACH_GRAPH_CLIENT_ID: "app",
      OUTREACH_GRAPH_CLIENT_SECRET: "fake-only",
      OUTREACH_GRAPH_TENANT_ID: "tenant",
    }[k] || "");
  let clock = monday;
  const now = () => new Date(clock);
  const set = (value) => {
    clock = value;
  };
  const step = (seconds) => {
    set(new Date(+now() + seconds * 1000).toISOString());
  };
  function add(i, prior = false) {
    const id = String(i);
    const row = (remote[id] = {
      id,
      properties: {
        email: address(i),
        firstname: "Alex",
        lastname: "Doe",
        sor_outreach_group: "talks",
        sor_contact_verification: "verified",
        sendcount: prior ? "1" : "0",
        sor_outreach_status: prior ? "sent_awaiting_reply" : "",
      },
    });
    state.contacts[id] = {
      id,
      email: address(i),
      firstName: "Alex",
      lastName: "Doe",
      title: "Chair",
      company: "Club",
      verification: "verified",
      sendcount: prior ? 1 : 0,
      group: "talks",
      status: row.properties.sor_outreach_status,
      basis: "express",
      evidence: "Consent record",
      history: prior
        ? [{ group: "talks", accepted: true, at: "2026-02-24T15:00:00Z", stage: 1 }]
        : [],
    };
    state.consents.push({ email: address(i), group: "talks", grantedAt: "2026-02-20T15:00:00Z", withdrawnAt: null });
    return row;
  }
  const ctx = {
    env,
    now,
    live: true,
    writes: true,
    paid: false,
    render: (...args) => renderMessage(env, ...args),
    unsubscribe: async () => "https://example.test/optout",
    store: {
      read: async () => structuredClone(state),
      inventory: async () => 0,
      tx: async (fn) => {
        const next = structuredClone(state);
        const answer = fn(next);
        Object.assign(state, next);
        return structuredClone(answer);
      },
    },
    fetch: async (raw, options) => {
      const url = new URL(raw);
      const method = options.method || "GET";
      calls.push([url.hostname, url.pathname, method]);
      if (url.hostname === "login.microsoftonline.com") return json({ access_token: "local-only" });
      if (url.hostname === "graph.microsoft.com") {
        if (url.pathname.endsWith("/sendMail")) {
          const message = JSON.parse(options.body).message;
          assert.equal(message.body.contentType, "Text");
          if (control.throttle)
            return new Response(null, { status: 429, headers: { "retry-after": "120" } });
          const i = sent.length + 1;
          sent.push({
            ...message,
            id: "sent" + i,
            sentDateTime: clock,
            conversationId: "thread" + i,
            internetMessageId: "<" + i + "@sor.example>",
          });
          if (control.lost) throw new Error("connection lost");
          return new Response(null, { status: 202 });
        }
        const box = url.pathname.includes("sentitems") ? sent : inbox;
        const offset = Number(url.searchParams.get("offset") || "0");
        const rows = box.slice(offset);
        url.searchParams.set("offset", box.length);
        return json({ value: rows, "@odata.deltaLink": url.href });
      }
      assert.equal(url.hostname, "api.hubapi.com");
      if (url.pathname.endsWith("/properties/contacts"))
        return json({ results: control.definitions ?? defs });
      if (method === "GET") {
        (control.fields ??= []).push(url.searchParams.get("properties").split(","));
      }
      if (url.pathname.endsWith("/objects/contacts")) {
        if (method === "GET") return json({ results: Object.values(remote) });
        const id = String(Object.keys(remote).length + 1);
        remote[id] = { id, properties: JSON.parse(options.body).properties };
        return json(remote[id], 201);
      }
      const id = decodeURIComponent(url.pathname.split("/").at(-1));
      if (method === "PATCH") {
        if (control.crmFail) return json({}, 503);
        Object.assign(remote[id].properties, JSON.parse(options.body).properties);
      } else if (control.interrupt) control.interrupt();
      const row = remote[id] || Object.values(remote).find((r) => r.properties.email === id);
      return row ? json(row) : json({}, 404);
    },
  };
  const tick = (task) => mailTick(ctx, task);
  const ready = async () => {
    await checkHubSpot(ctx);
    await tick("inbox");
  };
  const deliver = async () => {
    await ready();
    await tick("mail");
    await tick("outbox");
  };
  return {
    ctx,
    state,
    add,
    set,
    step,
    now,
    calls,
    control,
    sent,
    inbox,
    remote,
    tick,
    ready,
    deliver,
  };
}

test("Talks demo: sourced business contact, review, CRM, permission, preview, acceptance and handoff", async () => {
  const h = harness();
  const { state, ctx, sent, remote } = h;
  const record = validateCandidate({
    firstName: "Alex",
    lastName: "Doe",
    company: "Investing Club",
    title: "Speaker chair",
    email: address(1),
    source: "https://club.example/events",
    fit: "Educational workshop for investors",
    evidence: "Organizer at Investing Club " + address(1),
  });
  state.candidates.a = { ...record, id: "a", group: "talks", status: "pending", checkedAt: monday };
  await checkHubSpot(ctx);
  await adminAction(ctx, { action: "review", command: "approve", id: "a" });
  assert.equal(state.candidates.a.status, "approved");
  await assert.rejects(adminAction(ctx, { action: "review", command: "approve", id: "a" }));
  assert.equal(remote[1].properties.sendcount, "0");
  assert.equal(state.contacts[1].verification, "unverified");
  remote[1].properties.sor_contact_verification = "verified";
  await h.ready();
  assert.match(contactView(state, state.contacts[1], h.now()).reason, /consent/);
  const consent = { email: address(1), group: "talks", grantedAt: "2026-02-20T15:00:00Z", withdrawnAt: null };
  for (const invalid of [
    { ...consent, group: "ria" },
    { ...consent, grantedAt: "2026-03-03T15:00:00Z" },
    { ...consent, withdrawnAt: "2026-02-21T15:00:00Z" },
  ]) {
    state.consents = [invalid];
    assert.equal(contactView(state, state.contacts[1], h.now()).consentOnFile, false);
    assert.match(contactView(state, state.contacts[1], h.now()).reason, /consent/);
  }
  state.consents = [consent];
  assert.equal(contactView(state, state.contacts[1], h.now()).consentOnFile, true);
  const copy = state.templates.talks[0].published;
  const preview = await adminAction(ctx, { action: "preview", contactId: "1", ...copy });
  assert.match(preview.subject, /Alex/);
  assert.match(preview.body, /Unsubscribe/);
  assert.equal(sent.length, 0);
  await h.tick("mail");
  await h.tick("outbox");
  assert.equal(sent.length, 1);
  assert.match(sent[0].body.content, /https:\/\/example.test\/optout/);
  assert.equal(state.contacts[1].history[0].version, 2);
  assert.equal(state.mail.ledger["1:1"].state, "accepted");
  h.step(60);
  h.inbox.push({
    id: "reply",
    receivedDateTime: h.now().toISOString(),
    from: { emailAddress: { address: address(1) } },
    internetMessageHeaders: [{ name: "In-Reply-To", value: "<1@sor.example>" }],
  });
  await h.tick("inbox");
  await h.tick("outbox");
  assert.equal(remote[1].properties.sor_outreach_status, "reply_received_handoff");
  h.set(later);
  await h.deliver();
  h.set(last);
  await h.deliver();
  assert.equal(sent.length, 1);
  assert.equal(remote[1].properties.sendcount, "1");
});

test("blank and unverified addresses qualify but malformed and bounced addresses remain blocked", async () => {
  const h = harness();
  for (let i = 1; i <= 5; i++) h.add(i);
  for (const [id, value] of [[1, ""], [2, "unverified"], [3, "bounced"]]) {
    h.state.contacts[id].verification = value;
    h.remote[id].properties.sor_contact_verification = value;
  }
  h.state.contacts[4].email = "bad address";
  h.remote[4].properties.email = "bad address";
  h.state.contacts[5].bounced = true;
  h.remote[5].properties.hs_email_hard_bounce_reason_enum = "UNKNOWN_USER";
  assert.match(contactView(h.state, h.state.contacts[3], h.now()).reason, /Suppressed/);
  assert.match(contactView(h.state, h.state.contacts[4], h.now()).reason, /Valid email/);
  assert.match(contactView(h.state, h.state.contacts[5], h.now()).reason, /Suppressed/);
  await h.deliver();
  assert.equal(h.sent.length, 2);
  assert.equal(h.remote[1].properties.sendcount, "1");
  assert.equal(h.remote[2].properties.sendcount, "1");
});

test("external sequence enrollment does not block a contact that passes the SOR checks", async () => {
  const h = harness();
  h.add(1);
  h.state.contacts[1].otherSequence = true;
  h.remote[1].properties.hs_sequences_is_enrolled = "true";
  await h.deliver();
  assert.equal(h.sent.length, 1);
  assert.equal(h.remote[1].properties.sendcount, "1");
});

test("actual Monday submission plus five calendar days targets Saturday, late follow-up shifts next due date across DST", async () => {
  const h = harness();
  h.add(1);
  await h.deliver();
  h.step(60);
  const view = () => contactView(h.state, h.state.contacts[1], h.now());
  assert.equal(view().nextAt, "2026-03-07T15:00:00.000Z");
  h.set(later);
  await h.deliver();
  h.step(60);
  assert.equal(view().nextAt, last);
  h.set(last);
  await h.deliver();
  assert.equal(h.sent.length, 3);
  assert.equal(view().status, "complete");
  assert.equal(h.remote[1].properties.sendcount, "3");
  h.step(24 * 3600);
  await h.deliver();
  assert.equal(h.sent.length, 3);
});

test("Toronto daily recurrence covers both DST boundaries and one repeated local hour", () => {
  const sch = initialState().schedules.talks;
  assert.deepEqual(nextRuns(sch, new Date("2026-03-07")), [
    "2026-03-07T15:00:00.000Z",
    "2026-03-08T14:00:00.000Z",
    "2026-03-09T14:00:00.000Z",
  ]);
  assert.deepEqual(nextRuns({ ...sch, time: "01:30" }, new Date("2026-10-31")), [
    "2026-10-31T05:30:00.000Z",
    "2026-11-01T05:30:00.000Z",
    "2026-11-02T06:30:00.000Z",
  ]);
  assert.equal(
    nextRuns({ ...sch, time: "02:30" }, new Date("2026-03-08"))[0],
    "2026-03-08T07:30:00.000Z"
  );
});

test("due follow-ups do not consume the group daily introduction quota", async () => {
  const h = harness();
  for (let i = 1; i <= 17; i++) h.add(i, i <= 4);
  const before = structuredClone(h.state);
  const plan = previewRun(h.state, "talks", h.now());
  assert.deepEqual(h.state, before);
  assert.equal(plan.introductions, 13);
  assert.equal(plan.followups, 4);
  assert.equal(plan.recipients.filter((r) => !r.reason).length, 16);
  await h.ready();
  for (let i = 0; i < 6; i++) await Promise.all([h.tick("mail"), h.tick("mail")]);
  assert.equal(h.sent.filter((r) => r.subject === "Stage 1 for Alex").length, 12);
  assert.equal(h.sent.filter((r) => r.subject === "Stage 2 for Alex").length, 4);
  assert.equal(new Set(h.sent.map((r) => r.toRecipients[0].emailAddress.address)).size, 16);
});

test("the dashboard introduction quota is shared by same-day runs and resets next day", async () => {
  const h = harness();
  Object.assign(h.state.schedules.talks, { hours: 2, limit: 1 });
  h.add(1);
  h.add(2);
  await h.deliver();
  assert.equal(h.sent.length, 1);
  h.step(2 * 60 * 60);
  const preview = previewRun(h.state, "talks", h.now());
  assert.match(preview.recipients.find((r) => r.id === "2").reason, /Introduction limit/);
  await h.deliver();
  assert.equal(h.sent.length, 1);
  h.step(24 * 60 * 60);
  await h.deliver();
  assert.equal(h.sent.length, 2);
});

test("CRM failure only retries the absolute CRM write, respecting later status and counter", async () => {
  const h = harness();
  h.add(1);
  h.control.crmFail = true;
  await h.deliver();
  assert.equal(h.state.contacts[1].history.length, 1);
  assert.equal(Object.keys(h.state.mail.outbox).length, 1);
  h.remote[1].properties.sendcount = "9";
  h.remote[1].properties.sor_outreach_status = "not_a_fit";
  h.control.crmFail = false;
  h.step(125);
  await h.tick("outbox");
  await h.deliver();
  assert.equal(h.sent.length, 1);
  assert.equal(h.remote[1].properties.sendcount, "9");
  assert.equal(h.remote[1].properties.sor_outreach_status, "not_a_fit");
  assert.equal(Object.keys(h.state.mail.outbox).length, 0);
});

test("lost acceptance stays blocked until Sent Items correlation, then advances exactly once", async () => {
  const h = harness();
  h.add(1);
  h.control.lost = true;
  await h.deliver();
  await h.tick("mail");
  assert.equal(h.sent.length, 1);
  assert.equal(h.state.mail.ledger["1:1"].state, "ambiguous");
  assert.equal(h.state.contacts[1].history.length, 0);
  h.step(60);
  await h.tick("inbox");
  await h.tick("inbox");
  await h.tick("outbox");
  assert.equal(h.state.mail.ledger["1:1"].state, "accepted");
  assert.equal(h.state.contacts[1].history.length, 1);
  assert.equal(h.remote[1].properties.sendcount, "1");
  assert.equal(h.sent.length, 1);
});

for (const condition of [
  "reply",
  "out_of_scope",
  "delete",
  "pause",
  "no history",
  "stale inbox",
  "duplicate",
  "opt-out",
  "withdrawn consent",
]) {
  test("block immediately before Graph when " + condition, async () => {
    const h = harness();
    h.add(1);
    await h.ready();
    h.control.interrupt = () => {
      const c = h.state.contacts[1],
        p = h.remote[1].properties;
      if (condition === "reply") c.replied = true;
      if (condition === "out_of_scope") p.sor_outreach_group = condition;
      if (condition === "delete") delete h.state.templates.talks[0].published;
      if (condition === "pause") h.state.paused = true;
      if (condition === "no history") p.sendcount = "2";
      if (condition === "stale inbox") h.step(300);
      if (condition === "duplicate") {
        h.add(2);
        h.state.contacts[2].email = address(1).toUpperCase();
      }
      if (condition === "opt-out") p.hs_email_optout = "true";
      if (condition === "withdrawn consent") h.state.consents[0].withdrawnAt = h.now().toISOString();
    };
    await h.tick("mail");
    assert.equal(h.sent.length, 0);
  });
}

test("zero introduction quota, hard bounce and suppressed duplicate", async () => {
  const h = harness();
  h.add(1, true);
  h.add(2);
  h.state.schedules.talks.limit = 0;
  await h.deliver();
  assert.equal(h.sent.length, 1);
  h.step(60);
  h.inbox.push({
    id: "bounce",
    receivedDateTime: h.now().toISOString(),
    bodyPreview: "550 5.1.1 address unknown",
    from: { emailAddress: { address: "postmaster@club.example" } },
    internetMessageHeaders: [{ name: "X-Failed-Recipients", value: address(1) }],
  });
  await h.tick("inbox");
  await h.tick("outbox");
  assert.equal(h.state.contacts[1].suppressed, true);
  assert.equal(h.remote[1].properties.sor_contact_verification, "bounced");
  assert.ok(h.state.mail.suppressions[address(1)]);
});

test("Graph retry-after honored, no quota duplication, no stale replay", async () => {
  const h = harness();
  h.add(1);
  h.control.throttle = true;
  await h.deliver();
  const id = h.state.mail.ledger["1:1"].correlation;
  h.control.throttle = false;
  h.step(60);
  await h.tick("inbox");
  await h.tick("mail");
  assert.equal(h.sent.length, 0);
  h.step(61);
  await h.deliver();
  assert.equal(h.sent.length, 1);
  assert.equal(h.state.mail.ledger["1:1"].correlation, id);
});

test("check portal fields including exact outreach group and detect deleted contact", async () => {
  assert.deepEqual(propertyErrors(defs), []);
  assert.match(
    propertyErrors(
      defs.map((d) => (d.name === "sor_outreach_group" ? { ...d, name: "sor_target_group" } : d))
    ).join(","),
    /sor_outreach_group/
  );
  const h = harness();
  h.add(1);
  await checkHubSpot(h.ctx);
  delete h.remote[1];
  h.step(1);
  await checkHubSpot(h.ctx);
  assert.equal(h.state.contacts[1].archived, true);
});

test("dry run simulation performs no IO, no reservations and no CRM mutation", async () => {
  const h = harness();
  h.add(1);
  h.ctx.live = h.ctx.writes = false;
  const before = structuredClone(h.state);
  await h.tick("inbox");
  await h.tick("mail");
  await h.tick("outbox");
  await adminAction(h.ctx, { action: "previewRun", group: "talks" });
  await assert.rejects(importContact(h.ctx, { email: address(1) }));
  assert.deepEqual(h.state, before);
  assert.equal(h.calls.length, 0);
});

test("mail arrives after selection during HubSpot check, before the introduction", async () => {
  const h = harness();
  h.add(1);
  await h.ready();
  h.control.interrupt = () =>
    h.inbox.push({
      id: "new",
      receivedDateTime: h.now().toISOString(),
      from: { emailAddress: { address: address(1) } },
      bodyPreview: "Please unsubscribe me",
    });
  await h.tick("mail");
  assert.equal(h.sent.length, 0);
  assert.ok(h.state.mail.suppressions[address(1)]);
});

test("ambiguous reply during queued follow-up stops mail without claiming a human response", async () => {
  const h = harness();
  h.add(1);
  await h.deliver();
  h.set(later);
  await h.ready();
  h.control.interrupt = () =>
    h.inbox.push({
      id: "new",
      receivedDateTime: h.now().toISOString(),
      from: { emailAddress: { address: address(1) } },
      bodyPreview: "Thanks",
    });
  await h.tick("mail");
  assert.equal(h.sent.length, 1);
  assert.match(h.state.contacts[1].mailboxHold, /Uncertain/);
  assert.equal(h.remote[1].properties.sor_outreach_status, "sent_awaiting_reply");
});

test("groups have independent dashboard introduction quotas in previews", () => {
  const h = harness();
  h.add(1);
  h.add(2);
  h.state.contacts["2"].group = "ria";
  h.state.consents[1].group = "ria";
  Object.assign(h.state.schedules.talks, { limit: 1 });
  Object.assign(h.state.schedules.ria, { enabled: true, limit: 1 });
  h.state.templates.ria = structuredClone(h.state.templates.talks);
  assert.equal(previewRun(h.state, "talks", h.now()).recipients[0].reason, "");
  assert.equal(previewRun(h.state, "ria", h.now()).recipients[0].reason, "");
});

test("a later due RIA follow-up never preempts an earlier Talks introduction", async () => {
  const h = harness();
  h.add(1);
  h.add(2, true).properties.sor_outreach_group = "ria";
  h.state.contacts[2].group = "ria";
  h.state.consents[1].group = "ria";
  h.state.contacts[2].history[0].group = "ria";
  h.state.schedules.talks.limit = 1;
  Object.assign(h.state.schedules.ria, { enabled: true, limit: 0 });
  h.state.templates.ria = structuredClone(h.state.templates.talks);
  await h.deliver();
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].toRecipients[0].emailAddress.address, address(1));
  h.step(30 * 60);
  await h.deliver();
  assert.equal(h.sent.length, 2);
  assert.equal(h.sent[1].toRecipients[0].emailAddress.address, address(2));
});

test("import retries reuse the HubSpot identity and preserve its existing data", async () => {
  const h = harness();
  const original = h.add(1, true);
  const previous = structuredClone(original);
  await checkHubSpot(h.ctx);
  const candidate = { email: address(1), group: "investors" };
  assert.equal(await importContact(h.ctx, candidate), "1");
  assert.deepEqual(h.remote[1], previous);
  assert.equal(
    h.calls.filter(([, path, method]) => path.endsWith("contacts") && method === "POST").length,
    0
  );
});

test("later reply to the first message hands off without resetting the accepted count", async () => {
  const h = harness();
  h.add(1);
  await h.deliver();
  h.set(later);
  await h.deliver();
  h.step(60);
  h.inbox.push({
    id: "late",
    receivedDateTime: h.now().toISOString(),
    from: { emailAddress: { address: address(1) } },
    internetMessageHeaders: [{ name: "In-Reply-To", value: "<1@sor.example>" }],
  });
  await h.tick("inbox");
  await h.tick("outbox");
  assert.equal(h.remote[1].properties.sendcount, "2");
  assert.equal(h.remote[1].properties.sor_outreach_status, "reply_received_handoff");
  h.set(last);
  await h.deliver();
  assert.equal(h.sent.length, 2);
});

const legacyBounce = "hs_email_hard_bounce_reason";
const enumBounce = "hs_email_hard_bounce_reason_enum";
const withoutBounce = defs.filter((d) => d.name !== legacyBounce);
for (const fields of [[enumBounce], [legacyBounce], [enumBounce, legacyBounce]]) {
  test("read and suppress using the available bounce fields " + fields.join(", "), async () => {
    const h = harness();
    h.control.definitions = [
      ...withoutBounce,
      ...fields.map((name) => ({ name, type: name === enumBounce ? "enumeration" : "string" })),
    ];
    fields.forEach((field, i) => {
      h.add(i + 1).properties[field] = "UNKNOWN_USER";
    });
    const late = h.add(3);
    late.properties[fields[0]] = "";
    await h.ready();
    assert.deepEqual(h.state.mail.schemaErrors, []);
    fields.forEach((_, i) => assert.ok(h.state.mail.suppressions[address(i + 1)]));
    assert.equal(h.state.contacts[3].bounced, false);
    late.properties[fields.at(-1)] = "OTHER";
    await h.tick("mail");
    assert.ok(h.state.mail.suppressions[address(3)]);
    assert.equal(h.sent.length, 0);
    assert.equal(h.control.fields.length, 2);
    for (const requested of h.control.fields)
      assert.deepEqual(requested.filter((key) => key.startsWith(legacyBounce)), fields);
  });
}

test("missing both bounce fields prevents dispatch and import while keeping CRM browsing", async () => {
  const h = harness();
  h.add(1);
  h.control.definitions = withoutBounce;
  await h.deliver();
  assert.match(h.state.mail.health.hubspot, /Missing hard bounce reason/);
  assert.equal(h.control.fields[0].some((key) => key.startsWith(legacyBounce)), false);
  assert.equal(h.sent.length, 0);
  await assert.rejects(importContact(h.ctx, { email: address(2), group: "talks" }), /definitions/);
});
