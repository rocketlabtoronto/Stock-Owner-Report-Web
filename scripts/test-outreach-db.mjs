// Only in-memory PostgreSQL. No hosted URL, Docker, network or project credentials.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { postgresStore } from "../supabase/functions/_shared/outreach/store.ts";
import { initialState } from "../supabase/functions/_shared/outreach/admin.ts";

const require = createRequire(resolve(process.argv[2] || ".", "package.json"));
const { PGlite } = require("@electric-sql/pglite");
const { pgcrypto } = require("@electric-sql/pglite/contrib/pgcrypto");
const db = new PGlite({ extensions: { pgcrypto } });
const migration = readFileSync(
  new URL("../supabase/migrations/20261213093036_outreach_queue.sql", import.meta.url),
  "utf-8"
);
const rpc = async (name, params) => {
  const bindings = Object.keys(params).map((p, i) => p + " => $" + (i + 1));
  const values = Object.values(params).map((x) =>
    x && typeof x === "object" ? JSON.stringify(x) : x
  );
  const result = await db.query(
    "select public.outreach_" + name + "(" + bindings.join(",") + ") as value",
    values
  );
  return result.rows[0].value;
};
try {
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  await db.exec(migration);
  for (const role of ["anon", "authenticated"]) {
    await db.exec("set role " + role);
    await assert.rejects(db.exec("select * from public.outreach_records"), /permission denied/);
    await assert.rejects(rpc("read", { p_known: -1 }), /permission denied/);
    await assert.rejects(rpc("claim", { p_task: "mail" }), /permission denied/);
    await db.exec("reset role");
  }
  const rls = await db.query(
    "select count(*)::int n from pg_class where relname like 'outreach_%' and relrowsecurity"
  );
  assert.equal(rls.rows[0].n, 3);
  await db.exec("set role service_role");
  const a = postgresStore(rpc, initialState),
    b = postgresStore(rpc, initialState);
  const ready = {
    id: "1",
    group: "talks",
    sendcount: 0,
    status: "",
    email: "a@example.org",
    verification: "verified",
    basis: "express",
    evidence: "record",
  };
  assert.equal((await a.read()).paused, true);
  await a.tx((s) => {
    s.contacts["1"] = ready;
    s.candidates.foo = { group: "talks" };
    s.budget.daily = 1;
  });
  assert.equal((await b.read()).contacts["1"].email, ready.email);
  assert.equal(await a.inventory("talks"), 1);
  await b.tx((s) => {
    s.contacts["2"] = { ...ready, id: "2", email: "A@EXAMPLE.ORG" };
    delete s.candidates.foo;
  });
  assert.equal(await a.inventory("talks"), 0);
  await a.tx((s) => {
    delete s.contacts["2"];
    s.mail.suppressions = { [ready.email]: "now" };
  });
  assert.equal(await b.inventory("talks"), 0);
  assert.deepEqual((await b.read()).candidates, {});
  // Both callers make the same decision against one revision. Only one may spend.
  const reserve = (store) =>
    store.tx((s) => {
      if (s.budget.daily < 1) return false;
      s.budget.daily--;
      s.mail.ledger["1:1"] = { email: ready.email, template: { subject: "Published" } };
      return true;
    });
  assert.equal((await Promise.all([reserve(a), reserve(b)])).filter(Boolean).length, 1);
  assert.equal((await a.read()).budget.daily, 0);
  // A later worker updates the ledger without retrieving or losing the archived copy.
  const worker = postgresStore(rpc, initialState);
  assert.equal((await worker.read()).mail.ledger["1:1"].template, undefined);
  await worker.tx((s) => {
    s.mail.ledger["1:1"].state = "accepted";
  });
  assert.equal(
    (
      await db.query(
        "select data->'template'->>'subject' subject from outreach_records where collection='ledger'"
      )
    ).rows[0].subject,
    "Published"
  );
  await a.tx((s) => {
    delete s.mail.suppressions;
  });
  assert.equal(await b.inventory("talks"), 0);
  for (const task of ["talks", "ria", "investors", "mail", "sync", "outbox"])
    assert.equal(await rpc("claim", { p_task: task }), null);
  await a.tx((s) => {
    s.paused = false;
    s.schedules.talks.enabled = true;
    s.research.groups.talks.manual = true;
  });
  assert.ok(await rpc("claim", { p_task: "talks" }));
  const lease = await rpc("claim", { p_task: "mail" });
  assert.ok(lease);
  assert.equal(await rpc("claim", { p_task: "mail" }), null);
  await db.exec("update outreach_jobs set available_at=now()-interval '2 seconds'");
  const next = await rpc("claim", { p_task: "mail" });
  assert.ok(next && next !== lease);
  await assert.rejects(
    postgresStore(rpc, initialState, lease).tx((s) => (s.paused = true)),
    /lease lost/
  );
  assert.equal((await b.read()).paused, false);
  assert.equal(await rpc("finish", { p_lease: lease, p_ok: true }), false);
  assert.equal(await rpc("finish", { p_lease: next, p_ok: false }), true);
  assert.equal(await rpc("claim", { p_task: "mail" }), null);
  await db.exec("update outreach_jobs set available_at=now()-interval '2 seconds'");
  const last = await rpc("claim", { p_task: "mail" });
  await rpc("finish", { p_lease: last, p_ok: false });
  assert.equal(
    (await db.query("select state from outreach_jobs where task='mail'")).rows[0].state,
    "failed"
  );
  const valid = await rpc("claim", { p_task: "sync" });
  assert.equal(await rpc("finish", { p_lease: valid, p_ok: true }), true);
  assert.equal(await rpc("claim", { p_task: "sync" }), null);
  // Reapplying the migration must preserve settings, the ledger and all job checkpoints.
  await db.exec("reset role");
  const beforeReplay = await rpc("read", { p_known: -1 });
  const jobsBeforeReplay = await db.query("select * from outreach_jobs order by task,slot");
  await db.exec(migration);
  assert.deepEqual(await rpc("read", { p_known: -1 }), beforeReplay);
  assert.deepEqual(
    (await db.query("select * from outreach_jobs order by task,slot")).rows,
    jobsBeforeReplay.rows
  );
  // Parse and execute the separate operator script with inert in-memory extension substitutes.
  await db.exec(`reset role;
    create schema extensions;
    create extension pgcrypto with schema extensions;
    create schema vault;
    create schema cron;
    create schema net;
    create table vault.decrypted_secrets(name text, decrypted_secret text);
    insert into vault.decrypted_secrets values
      ('outreach_project_url','https://abcdefghijklmnopqrst.supabase.co'), ('outreach_worker_token',repeat('test',8));
    create table cron.jobs(name text, schedule text, command text);
    create function cron.schedule(text,text,text) returns void language sql as
      $$ insert into cron.jobs values($1,$2,$3); $$;
    create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds int)
      returns jsonb language sql as $$ select body || jsonb_build_object('auth',headers->>'x-outreach-worker'); $$;`);
  await db.exec(
    readFileSync(
      new URL("../supabase/migrations/20261213101017_outreach_vault_pulse.sql", import.meta.url),
      "utf8"
    )
  );
  for (const role of ["anon", "authenticated"]) {
    await db.exec("set role " + role);
    await assert.rejects(
      rpc("verify_pulse", { p_family: "crm", p_stamp: 0, p_mac: "" }),
      /permission denied/
    );
    await db.exec("reset role");
  }
  await db.exec("grant usage on schema extensions,vault to service_role");
  await db.exec("grant select on vault.decrypted_secrets to service_role");
  await db.exec(readFileSync(new URL("outreach-cron.sql", import.meta.url), "utf8"));
  const jobs = await db.query("select * from cron.jobs order by name");
  assert.equal(jobs.rows.length, 3);
  for (const job of jobs.rows) {
    assert.equal(job.schedule, "* * * * *");
    const data = (await db.query(job.command)).rows[0].http_post;
    assert.equal(data.action, "tick");
    assert.equal("sor-outreach-" + data.family, job.name);
    const [prefix, stamp, signature] = data.auth.split(".");
    assert.equal(prefix, "v1");
    assert.ok(Math.abs(Number(stamp) * 1000 - Date.now()) < 10000);
    const mac = createHmac("sha256", "test".repeat(8))
      .update("outreach:v1:tick:" + data.family + ":" + stamp)
      .digest("hex");
    assert.equal(signature, mac);
    const input = { p_family: data.family, p_stamp: Number(stamp), p_mac: signature };
    await db.exec("set role service_role");
    assert.equal(await rpc("verify_pulse", input), true);
    assert.equal(await rpc("verify_pulse", { ...input, p_mac: "0".repeat(64) }), false);
    assert.equal(await rpc("verify_pulse", { ...input, p_stamp: 0 }), false);
    await db.exec("reset role");
  }
  console.log(
    "Outreach database checks passed: grants, RLS, inventory, ledger, conflicts, leases, retries, deduplication and simulated cron."
  );
} finally {
  await db.close();
}
