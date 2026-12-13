import { readAdminConfig, verifyAdminToken } from "../admin-auth.ts";
import { createCorsHeaders, parseAllowedOrigins } from "../http.ts";
import { ACTIVE, InputError, type Context, type Store } from "./types.ts";
import { adminAction, initialState } from "./admin.ts";
import {
  identity,
  optOutEmail,
  optOutLink,
  renderMessage,
  suppress,
  unsubscribeBase,
} from "./message.ts";
import { localAction, researchTick } from "./research.ts";
import { mailTick } from "./mail.ts";
import { postgresStore, postgrest, type Rpc } from "./store.ts";

type Env = (key: string) => string;
type Dependencies = { env: Env; now: () => Date; fetch: typeof fetch; rpc?: Rpc };
const workerHeader = "x-outreach-worker",
  runnerHeader = "x-outreach-runner";
const maxBytes = 256 * 1024;

export function makeContext(deps: Dependencies, store: Store): Context {
  const { env, fetch, now } = deps;
  const writes = env("OUTREACH_CRM_WRITES") === "true";
  const origin = env("APP_BASE_URL").replace(/\/$/, "");
  const live =
    env("OUTREACH_LIVE") === "true" &&
    writes &&
    identity(env).ready &&
    !!unsubscribeBase(env) &&
    parseAllowedOrigins(env("ALLOWED_ORIGINS")).has(origin) &&
    [
      "HUBSPOT_TOKEN",
      "HUBSPOT_PORTAL_ID",
      "GRAPH_TENANT_ID",
      "GRAPH_CLIENT_ID",
      "GRAPH_CLIENT_SECRET",
    ].every((k) => !!env("OUTREACH_" + k));
  return {
    now,
    env,
    fetch,
    store,
    writes,
    live,
    paid: env("OUTREACH_PAID_ENABLED") === "true",
    render: (copy, name, url) => renderMessage(env, copy, name, url),
    unsubscribe: (email) => optOutLink(env, email),
  };
}

async function matches(value: string | null, env: Env) {
  const expected = env("OUTREACH_RUNNER_TOKEN");
  const hash = env("OUTREACH_RUNNER_TOKEN_SHA256");
  if (!value || value.length < 32 || value.length > 512) return false;
  if (hash ? !/^[0-9a-f]{64}$/.test(hash) : expected.length < 32) return false;
  const digest = async (text: string) =>
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  const a = await digest(value);
  const b = hash
    ? Uint8Array.from(hash.match(/../g)!, (pair) => parseInt(pair, 16))
    : await digest(expected);
  return a.reduce((n, byte, i) => n | (byte ^ b[i]), 0) === 0;
}

const families = {
  delivery: ["inbox", "mail"],
  crm: ["outbox", "sync"],
  research: ACTIVE,
} as const;
// pg_net stores pending headers. Bind each signature to a single job family and short window.
async function verifyPulse(header: string, family: unknown, env: Env, now: Date, rpc: Rpc) {
  if (typeof family !== "string" || !Object.hasOwn(families, family)) return false;
  const parts = /^v1\.(\d{10})\.([0-9a-f]{64})$/.exec(header);
  if (!parts) return false;
  const age = now.getTime() - Number(parts[1]) * 1000;
  if (age < -5000 || age > 55000) return false;
  if (env("OUTREACH_WORKER_VAULT") === "true") {
    return (
      (await rpc("verify_pulse", {
        p_family: family,
        p_stamp: Number(parts[1]),
        p_mac: parts[2],
      })) === true
    );
  }
  const secret = env("OUTREACH_WORKER_TOKEN");
  if (secret.length < 32) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"]
  );
  const signature = Uint8Array.from(parts[2].match(/../g)!, (pair) => parseInt(pair, 16));
  return crypto.subtle.verify(
    "HMAC",
    key,
    signature,
    enc.encode("outreach:v1:tick:" + family + ":" + parts[1])
  );
}

// A request processes just one short slice per task. The next cron call resumes from the
// checked-in cursors. Payment and message reservations are independent of this pulse.
async function tick(deps: Dependencies, rpc: Rpc, family: keyof typeof families) {
  if (!Object.hasOwn(families, family)) throw new InputError("Unknown worker family.");
  const results: Record<string, string> = {};
  const started = Date.now();
  for (const task of families[family]) {
    if (Date.now() - started > 75_000) break;
    const lease = await rpc("claim", { p_task: task });
    if (typeof lease !== "string") {
      results[task] = "idle or already claimed";
      continue;
    }
    const ctx = makeContext(deps, postgresStore(rpc, initialState, lease));
    let ok = false;
    try {
      if (task === "talks" || task === "ria" || task === "investors") await researchTick(ctx, task);
      else await mailTick(ctx, task);
      ok = true;
    } catch {
      // Exclude provider responses, credentials and recipient data from worker logs.
      console.warn("Outreach task needs review", task);
    }
    const finished = await rpc("finish", { p_lease: lease, p_ok: ok });
    results[task] = ok && finished ? "complete" : "retry or review";
    if (task === "inbox" && results[task] !== "complete") break;
  }
  return { results };
}

async function bodyOf(req: Request) {
  if (!req.body || Number(req.headers.get("content-length")) > maxBytes)
    throw new InputError("Invalid request size.");
  const reader = req.body.getReader(),
    decoder = new TextDecoder();
  let text = "",
    size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((size += value.length) > maxBytes) {
      await reader.cancel();
      throw new InputError("Request too large.");
    }
    text += decoder.decode(value, { stream: true });
  }
  try {
    const body = JSON.parse(text + decoder.decode());
    if (typeof body?.action === "string") return body;
  } catch {
    /* untrusted request */
  }
  throw new InputError("Expected a JSON action.");
}

export function handler(deps: Dependencies) {
  const { env } = deps;
  const origins = parseAllowedOrigins(env("ALLOWED_ORIGINS"));
  const cors = createCorsHeaders(origins, {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers":
      "authorization, apikey, content-type, x-client-info, x-admin-token",
    "Cache-Control": "no-store",
    Vary: "Origin",
  });
  const rpc = deps.rpc ?? postgrest(env, deps.fetch);
  return async (req: Request) => {
    const headers = cors(req);
    const reply = (status: number, data: unknown) => Response.json(data, { status, headers });
    const denied = () => reply(401, { error: "Missing, invalid or expired credentials." });
    try {
      if (req.method === "OPTIONS") return new Response("ok", { headers });
      if (req.method !== "POST") return reply(405, { error: "Use POST." });
      const origin = req.headers.get("origin");
      if (origin && !origins.has(origin)) return reply(403, { error: "Origin not allowed." });
      const worker = req.headers.get(workerHeader),
        runner = req.headers.get(runnerHeader),
        admin = req.headers.get("x-admin-token");
      if ([worker, runner, admin].filter((x) => x !== null).length > 1) return denied();
      const body = await bodyOf(req);
      const ctx = makeContext(deps, postgresStore(rpc, initialState));
      if (worker !== null || runner !== null) {
        if (
          origin ||
          (env("OUTREACH_RUNNER_TOKEN") &&
            env("OUTREACH_RUNNER_TOKEN") === env("OUTREACH_WORKER_TOKEN"))
        )
          return denied();
        if (worker !== null) {
          if (
            body.action !== "tick" ||
            !(await verifyPulse(worker, body.family, env, deps.now(), rpc))
          )
            return denied();
          return reply(200, await tick(deps, rpc, body.family));
        }
        if (!["claim", "complete", "report"].includes(body.action) || !(await matches(runner, env)))
          return denied();
        return reply(200, await localAction(ctx, body));
      }
      if (body.action === "unsubscribe") {
        const email = await optOutEmail(env, body.token);
        await ctx.store.tx((s) => suppress(s, email, deps.now().toISOString()));
        return reply(200, { ok: true });
      }
      const config = readAdminConfig(env);
      if (!config || !(await verifyAdminToken(config, admin, deps.now().getTime())))
        return denied();
      return reply(200, await adminAction(ctx, body));
    } catch (error) {
      if (error instanceof InputError) return reply(400, { error: error.message });
      return reply(503, {
        error:
          "Outreach could not finish. Check the migration, worker status and integration settings, then refresh.",
      });
    }
  };
}
