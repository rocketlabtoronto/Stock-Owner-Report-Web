const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { dirname, resolve } = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");

// Load handlers locally with SDK/network substitutes. No service credentials or deployed functions are used.
function loadEndpoint(name, options = {}) {
  let handler;
  const environment = {
    APP_BASE_URL: "https://www.stockownerreport.com",
    SUPABASE_URL: "https://supabase.example.test",
    SUPABASE_SERVICE_ROLE_KEY: "test-service-role",
    SNAPTRADE_CLIENT_ID: "test-client",
    SNAPTRADE_CONSUMER_KEY: "test-consumer",
    POSTMARK_SERVER_TOKEN: "test-postmark",
    FROM_EMAIL: "support@example.test",
    STRIPE_SECRET_KEY: "test-stripe",
    STRIPE_WEBHOOK_SECRET: "test-webhook",
    ...options.env,
  };
  const unexpected = () => {
    throw new Error("Unexpected external operation");
  };
  const modules = new Map();
  function load(filename) {
    if (modules.has(filename)) return modules.get(filename);
    const exports = {};
    modules.set(filename, exports);
    const source = ts.transpileModule(readFileSync(filename, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText;
    const localRequire = (specifier) => {
      if (specifier.includes("/http/server.ts"))
        return {
          serve: (callback) => {
            handler = callback;
          },
        };
      if (specifier.startsWith("npm:snaptrade-typescript-sdk"))
        return {
          Snaptrade: class {
            constructor() {
              return options.snaptrade ?? {};
            }
          },
        };
      if (specifier.startsWith("npm:stripe"))
        return class {
          webhooks = { constructEventAsync: options.constructEvent ?? unexpected };
        };
      if (specifier.startsWith("https://esm.sh/@supabase/"))
        return { createClient: options.createClient ?? unexpected };
      if (specifier.endsWith("/logging.ts"))
        return { createStructuredLogger: () => ({ info() {}, warn() {}, error() {} }) };
      return load(resolve(dirname(filename), specifier));
    };
    new Function("require", "exports", "Deno", "fetch", source)(
      localRequire,
      exports,
      { env: { get: (key) => environment[key] } },
      options.fetch ?? unexpected
    );
    return exports;
  }
  load(resolve(__dirname, "..", name, "index.ts"));
  assert.equal(typeof handler, "function");
  return handler;
}

function request(method = "POST", body, headers = {}) {
  return new Request("https://functions.example.test", {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    headers,
  });
}

test("SnapTrade browser endpoints retain wildcard preflight headers", async () => {
  for (const name of ["login-user", "disconnect-user", "snaptrade-accounts", "get-users"]) {
    const response = await loadEndpoint(name)(request("OPTIONS"));
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "ok");
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    assert.equal(response.headers.get("access-control-allow-methods"), "GET, POST, OPTIONS");
  }
});

test("unlink uploaded portfolio authorizes its owner and deletes only that workspace's accounts", async () => {
  const deleted = [];
  let workspace = { id: "w1", email: "owner@example.test", workspace_type: "upload_portfolio" };
  let deleteError = null;
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: "u1", email: "owner@example.test" } }, error: null }) },
    from(table) {
      if (table === "workspaces") return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: workspace, error: null }) }) }) };
      assert.equal(table, "workspace_accounts");
      return { delete: () => ({ eq: async (column, value) => {
        deleted.push([column, value]);
        return { error: deleteError };
      } }) };
    },
  };
  const handler = loadEndpoint("unlink-upload-portfolio", { createClient: () => client });
  const call = (id = "w1", token = "token") => handler(request("POST", { workspaceId: id }, { authorization: `Bearer ${token}` }));
  assert.equal((await handler(request("POST", { workspaceId: "w1" }))).status, 401);
  workspace = { ...workspace, email: "other@example.test" };
  assert.equal((await call()).status, 403);
  workspace = { ...workspace, email: "owner@example.test", workspace_type: "connect_brokerage" };
  assert.equal((await call()).status, 400);
  assert.deepEqual(deleted, []);
  workspace.workspace_type = "upload_portfolio";
  deleteError = { message: "failed" };
  assert.equal((await call()).status, 500);
  deleteError = null;
  assert.equal((await call()).status, 200);
  assert.deepEqual(deleted, [["workspace_id", "w1"], ["workspace_id", "w1"]]);
});

test("delete workspace account authorizes its owner, verifies account ownership, and deletes only that account", async () => {
  const deleted = [];
  let workspace = { id: "w1", email: "owner@example.test", workspace_type: "upload_portfolio" };
  let account = { id: "a1", workspace_id: "w1" };
  let deleteError = null;
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: "u1", email: "owner@example.test" } }, error: null }) },
    from(table) {
      if (table === "workspaces") return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: workspace, error: null }) }) }) };
      assert.equal(table, "workspace_accounts");
      return {
        select: (columns) => {
          if (String(columns).includes("account_name")) return { eq: async () => ({ data: [], error: null }) };
          return { eq: () => ({ maybeSingle: async () => ({ data: account, error: null }) }) };
        },
        delete: () => ({ eq: async (column, value) => {
          deleted.push([column, value]);
          return { error: deleteError };
        } }),
      };
    },
  };
  const handler = loadEndpoint("delete-workspace-account", { createClient: () => client });
  const call = (body = { workspaceId: "w1", accountId: "a1" }, token = "token") =>
    handler(request("POST", body, { authorization: `Bearer ${token}` }));
  assert.equal((await handler(request("POST", { workspaceId: "w1", accountId: "a1" }))).status, 401);
  workspace = { ...workspace, email: "other@example.test" };
  assert.equal((await call()).status, 403);
  workspace = { ...workspace, email: "owner@example.test", workspace_type: "connect_brokerage" };
  assert.equal((await call()).status, 400);
  assert.deepEqual(deleted, []);
  workspace.workspace_type = "upload_portfolio";
  account = { id: "a1", workspace_id: "other-workspace" };
  assert.equal((await call()).status, 404);
  assert.deepEqual(deleted, []);
  account = { id: "a1", workspace_id: "w1" };
  deleteError = { message: "failed" };
  assert.equal((await call()).status, 500);
  deleteError = null;
  assert.equal((await call()).status, 200);
  assert.deepEqual(deleted, [["id", "a1"], ["id", "a1"]]);
});

test("upload validation reads US tickers as anon and reports lookup failures", async () => {
  const keys = [];
  let lookupError = null;
  const publicRows = {
    workspaces: [{ id: "w1", email: "owner@example.test", workspace_type: "upload_portfolio" }],
    financial_institution_aliases: [{ alias: "questrade", institution_code: "q" }],
    financial_institutions: [{ code: "q", display_name: "Questrade" }],
    exchange_aliases: [{ alias: "nyse", exchange_code: "NYSE" }],
    exchanges: [{ code: "NYSE", display_name: "NYSE" }],
  };
  const createClient = (_url, key, options) => {
    keys.push(key);
    const dashboard = options.db.schema === "dashboard";
    return {
      auth: { getUser: async () => ({ data: { user: { id: "u1", email: "owner@example.test" } }, error: null }) },
      from(table) {
        let rows = dashboard ? [{ ticker: "AXP", exchange: "US" }] : [...(publicRows[table] || [])];
        const query = {
          select: () => query,
          eq: (column, value) => { rows = rows.filter((row) => row[column] === value); return query; },
          ilike: (column, value) => { rows = rows.filter((row) => row[column].toLowerCase() === value.toLowerCase()); return query; },
          limit: () => query,
          maybeSingle: async () => ({ data: rows[0] ?? null, error: dashboard ? lookupError : null }),
        };
        return query;
      },
    };
  };
  const handler = loadEndpoint("validate-portfolio-upload", {
    env: { SUPABASE_ANON_KEY: "test-anon" },
    createClient,
  });
  const call = () => handler(request("POST", { workspaceId: "w1", rows: [
    { ticker: "AXP", quantity: 1, accountName: "Test", financialInstitution: "Questrade", exchange: "NYSE" },
  ] }, { authorization: "Bearer token" }));
  const valid = await call();
  assert.equal(valid.status, 200);
  assert.equal((await valid.json()).status, "valid");
  assert.deepEqual(keys.slice(0, 2), ["test-service-role", "test-anon"]);
  lookupError = { message: "permission denied" };
  const failed = await call();
  assert.equal(failed.status, 500);
  assert.match((await failed.json()).error, /Could not validate/);
});

test("password endpoints preserve origin rejection and preflight policies", async () => {
  for (const name of [
    "send-password-reset-link-email",
    "set-password-with-token",
    "authenticate-user",
  ]) {
    const handler = loadEndpoint(name);
    const preflight = await handler(
      request("OPTIONS", undefined, { origin: "https://attacker.test" })
    );
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), null);
    const rejected = await handler(request("POST", {}, { origin: "https://attacker.test" }));
    assert.equal(rejected.status, 403);
    assert.deepEqual(await rejected.json(), { error: "Origin not allowed" });
  }
  const token = await loadEndpoint("create-and-get-tokenized-url")(request("OPTIONS"));
  assert.equal(token.headers.get("access-control-allow-origin"), "");
  const registration = await loadEndpoint("snaptrade-register-user-v2")(request("OPTIONS"));
  assert.equal(
    registration.headers.get("access-control-allow-origin"),
    "https://app.stockownerreport.com"
  );
});

test("SnapTrade registration accepts origins configured in ALLOWED_ORIGINS", async () => {
  const devOrigin = "https://stock-owner-report-dev.vercel.app";
  const handler = loadEndpoint("snaptrade-register-user-v2", {
    env: { ALLOWED_ORIGINS: devOrigin },
  });
  const allowedOrigin = async (origin) =>
    (await handler(request("OPTIONS", undefined, { origin }))).headers.get(
      "access-control-allow-origin"
    );
  assert.equal(await allowedOrigin(devOrigin), devOrigin);
  assert.equal(await allowedOrigin("https://stockownerreport.com"), "https://stockownerreport.com");
  assert.equal(await allowedOrigin("https://attacker.test"), "https://app.stockownerreport.com");
});

test("account snapshots keep partial failures and process accounts sequentially", async () => {
  const calls = [];
  const handler = loadEndpoint("snaptrade-accounts", {
    snaptrade: {
      accountInformation: {
        async listUserAccounts() {
          return {
            data: [
              { id: "one", name: "First", type: "cash" },
              { id: "two", name: "Second", type: "margin" },
            ],
          };
        },
        async getUserHoldings({ accountId }) {
          calls.push(`holdings:${accountId}`);
          if (accountId === "one") throw { response: { status: 403 } };
          return { data: ["position"] };
        },
        async getUserAccountDetails({ accountId }) {
          calls.push(`details:${accountId}`);
          return { data: { accountId } };
        },
      },
    },
  });
  const response = await handler(request("POST", { userId: "user", userSecret: "secret" }));
  assert.equal(response.status, 200);
  assert.deepEqual(calls, ["holdings:one", "details:one", "holdings:two", "details:two"]);
  assert.deepEqual(await response.json(), {
    accounts: [
      { id: "one", name: "First", type: "cash", holdings: null, details: { accountId: "one" } },
      {
        id: "two",
        name: "Second",
        type: "margin",
        holdings: ["position"],
        details: { accountId: "two" },
      },
    ],
  });
});

test("account snapshots wait briefly for SnapTrade's first sync, then ask the caller to retry", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const snapshot = async (syncedAfterAttempts) => {
    const calls = [];
    const handler = loadEndpoint("snaptrade-accounts", {
      snaptrade: {
        accountInformation: {
          async listUserAccounts() {
            return { data: [{ id: "one" }, { id: "two" }] };
          },
          async getUserHoldings({ accountId }) {
            calls.push(accountId);
            if (calls.length <= syncedAfterAttempts) throw { response: { status: 425 } };
            return { data: ["position"] };
          },
          async getUserAccountDetails() {
            return { data: {} };
          },
        },
      },
    });
    let response;
    handler(request("POST", { userId: "user", userSecret: "secret" })).then((value) => {
      response = value;
    });
    while (!response) {
      await new Promise((resolve) => setImmediate(resolve));
      t.mock.timers.tick(1000);
    }
    return { response, calls };
  };

  const synced = await snapshot(2);
  assert.equal(synced.response.status, 200);
  assert.deepEqual(synced.calls, ["one", "one", "one", "two"]);

  const syncing = await snapshot(Infinity);
  assert.equal(syncing.response.status, 425);
  assert.equal((await syncing.response.json()).syncing, true);
  assert.equal(syncing.calls.includes("two"), false);
  assert.ok(syncing.calls.length <= 11);
});

test("password reset email uses the generated URL and sends only after token generation succeeds", async () => {
  const calls = [];
  const fetch = async (url, options) => {
    calls.push([url, options]);
    return calls.length === 1
      ? Response.json({ tokenizedUrl: "https://app.example.test/set-password?token=test" })
      : Response.json({ sent: true });
  };
  const response = await loadEndpoint("send-password-reset-link-email", { fetch })(
    request("POST", { email: " user@example.test " })
  );
  assert.equal(response.status, 200);
  assert.deepEqual(JSON.parse(calls[0][1].body), { email: "user@example.test" });
  assert.equal(calls[0][1].headers.Authorization, "Bearer test-service-role");
  const email = JSON.parse(calls[1][1].body);
  assert.equal(email.To, "user@example.test");
  assert.equal(email.MessageStream, "outbound");
  assert.match(email.HtmlBody, /https:\/\/app\.example\.test\/set-password\?token=test/);
  const failed = await loadEndpoint("send-password-reset-link-email", {
    fetch: async () => new Response("failed", { status: 500 }),
  })(request("POST", { email: "user@example.test" }));
  assert.equal(failed.status, 500);
});

test("Stripe checks signatures before event processing and preserves raw request body", async () => {
  const unsigned = await loadEndpoint("stripe-webhook")(request("POST", {}));
  assert.equal(unsigned.status, 400);
  assert.equal(await unsigned.text(), "Missing stripe-signature header");
  const raw = '{ "unaltered": true }';
  const handler = loadEndpoint("stripe-webhook", {
    constructEvent: async (body, signature, secret) => {
      assert.equal(body, raw);
      assert.equal(signature, "signature");
      assert.equal(secret, "test-webhook");
      return { type: "customer.updated" };
    },
  });
  assert.equal(
    (
      await handler(
        new Request("https://functions.example.test", {
          method: "POST",
          body: raw,
          headers: { "stripe-signature": "signature" },
        })
      )
    ).status,
    200
  );
  const invalid = await loadEndpoint("stripe-webhook", {
    constructEvent: async () => {
      throw new Error("Invalid signature");
    },
  })(request("POST", {}, { "stripe-signature": "invalid" }));
  assert.equal(invalid.status, 400);
});

test("paid invoices record the subscription on the subscribing account without an activation email", async () => {
  const signedInRow = { email: "user@example.test", last_payment_at: "2026-01-01T00:00:00" };
  const renewedRow = {
    email: "account@example.test",
    stripe_customer_id: "cus_renewal",
    subscription_interval: "month",
  };
  const upserts = [];
  const invoice = (customer, customer_email) => ({
    type: "invoice.payment_succeeded",
    data: {
      object: {
        customer,
        customer_email,
        customer_phone: " 123 ",
        lines: { data: [{ description: "Plan - Monthly" }] },
      },
    },
  });
  const events = [
    invoice("cus_new", " USER@EXAMPLE.TEST "),
    invoice("cus_renewal", "changed-in-stripe@example.test"),
  ];
  const handler = loadEndpoint("stripe-webhook", {
    constructEvent: async () => events.shift(),
    createClient: () => ({
      from: (table) => {
        assert.equal(table, "users");
        return {
          select: () => ({
            eq: (column, value) => ({
              maybeSingle: async () => ({
                data:
                  [signedInRow, renewedRow].find((row) => row[column] === value) ?? null,
                error: null,
              }),
            }),
          }),
          upsert: (value, options) => {
            upserts.push(value);
            assert.deepEqual(options, { onConflict: "email" });
            return {
              select: () => ({ single: async () => ({ data: { id: "user" }, error: null }) }),
            };
          },
        };
      },
    }),
    fetch: async () => assert.fail("No activation email or password link is requested"),
  });

  const first = await handler(request("POST", {}, { "stripe-signature": "signature" }));
  assert.equal(first.status, 200);
  assert.equal(upserts[0].email, "user@example.test");
  assert.equal(upserts[0].phone, "123");
  assert.equal(upserts[0].subscription_interval, "month");
  assert.equal(upserts[0].stripe_customer_id, "cus_new");

  const renewal = await handler(request("POST", {}, { "stripe-signature": "signature" }));
  assert.equal(renewal.status, 200);
  assert.equal(upserts[1].email, "account@example.test");
  assert.equal(upserts[1].stripe_customer_id, "cus_renewal");
});

test("get-subscription reports a paid, unexpired subscription for the signed-in account only", async () => {
  const user = { id: "u1", email: "owner@example.test", app_metadata: { provider: "google" } };
  const lastMonth = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000).toISOString();
  const longAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
  const subscriptionFor = async (row) => {
    const handler = loadEndpoint("get-subscription", {
      createClient: () => fakeWorkspaceClient({ user, data: { users: row ? [row] : [] } }),
    });
    const response = await handler(authedRequest("GET"));
    assert.equal(response.status, 200);
    return response.json();
  };
  const paid = { email: user.email, stripe_customer_id: "cus_1", subscription_interval: "month" };

  const active = await subscriptionFor({ ...paid, last_payment_at: lastMonth });
  assert.equal(active.subscribed, true);
  assert.ok(new Date(active.expiresAt) > new Date());
  assert.equal((await subscriptionFor({ ...paid, last_payment_at: longAgo })).subscribed, false);
  // Signing in creates a row with a timestamp but no payment.
  const signedInOnly = { email: user.email, last_payment_at: lastMonth, subscription_interval: null };
  assert.equal((await subscriptionFor(signedInOnly)).subscribed, false);
  assert.equal((await subscriptionFor(null)).subscribed, false);

  const signedOut = await loadEndpoint("get-subscription", {
    createClient: () => fakeWorkspaceClient({}),
  })(new Request("https://functions.example.test", { method: "GET" }));
  assert.equal(signedOut.status, 401);
});

test("code redemption persists only the caller's grant, never payment fields, and stops at Toronto midnight", async (t) => {
  const cutoff = "2028-01-01T05:00:00.000Z";
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(cutoff) - 1 });
  const user = { id: "owner", email: "owner@example.test" };
  const owner = { email: user.email, access_code_expires_at: null };
  const other = { email: "other@example.test", access_code_expires_at: null };
  const users = [owner, other];
  const client = fakeWorkspaceClient({ user, data: { users } });
  const handler = loadEndpoint("get-subscription", {
    env: { SUBSCRIPTION_ACCESS_CODE: "Sample" },
    createClient: () => client,
  });
  const post = (code) => handler(authedRequest("POST", { code, email: other.email }));
  const read = async () => (await handler(authedRequest("GET"))).json();
  assert.equal((await handler(request("POST", { code: "sample" }))).status, 401);
  for (const invalid of ["Wrong", "sam ple", "---", null]) {
    const response = await post(invalid);
    assert.equal(response.status, 400);
    assert.doesNotMatch((await response.json()).error, /sample/i);
    assert.equal(owner.access_code_expires_at, null);
  }
  for (const value of ["SAMPLE", "sample", "  SaM-ple  "]) {
    const response = await post(value);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).accessCodeExpiresAt, cutoff);
    assert.equal((await read()).subscribed, true);
    assert.deepEqual(owner, { email: user.email, access_code_expires_at: cutoff });
    assert.equal(other.access_code_expires_at, null);
  }
  t.mock.timers.setTime(Date.parse(cutoff));
  assert.equal((await post("sample")).status, 410);
  assert.equal((await read()).subscribed, false);
  t.mock.timers.setTime(Date.parse(cutoff) + 1);
  assert.equal((await read()).accessCodeExpiresAt, null);

  // An existing payment outlasting the grant is neither shortened nor extended.
  t.mock.timers.setTime(Date.parse(cutoff) - 1000);
  Object.assign(owner, {
    stripe_customer_id: "cus_paid", subscription_interval: "month",
    last_payment_at: "2027-12-15T12:00:00.000Z",
  });
  const before = { ...owner };
  assert.equal((await post("sample")).status, 200);
  assert.deepEqual(owner, before);
  t.mock.timers.setTime(Date.parse(cutoff));
  assert.deepEqual(await read(), {
    email: owner.email, subscribed: true, expiresAt: "2028-01-15T12:00:00.000Z", accessCodeExpiresAt: null,
  });
});

// Mirrors src/services/encryptionService.js so test fixtures decrypt correctly
// against the real authenticate-user handler (no mocking of the crypto itself).
async function encryptPasswordForTest(password) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode("LTPSecretKey123!"),
    { name: "PBKDF2" },
    false,
    ["deriveKey"]
  );
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: enc.encode("LTP-Salt-2025"), iterations: 100000, hash: "SHA-256" },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"]
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    enc.encode(password)
  );
  const combined = new Uint8Array(iv.length + ciphertext.byteLength);
  combined.set(iv);
  combined.set(new Uint8Array(ciphertext), iv.length);
  return Buffer.from(combined).toString("base64");
}

test("authenticate-user verifies credentials against public.users via the service role", async () => {
  const passwordHash = await encryptPasswordForTest("CorrectHorseBattery1!");
  const users = {
    "active@example.test": {
      email: "active@example.test",
      phone: null,
      subscription_interval: "month",
      last_payment_at: new Date().toISOString(),
      password_hash: passwordHash,
    },
    "expired@example.test": {
      email: "expired@example.test",
      phone: null,
      subscription_interval: "month",
      last_payment_at: "2000-01-01T00:00:00.000Z",
      password_hash: passwordHash,
    },
  };
  const createClient = () => ({
    from: (table) => {
      assert.equal(table, "users");
      return {
        select: () => ({
          eq: (column, value) => {
            assert.equal(column, "email");
            return { maybeSingle: async () => ({ data: users[value] ?? null, error: null }) };
          },
        }),
      };
    },
  });
  const handler = loadEndpoint("authenticate-user", { createClient });

  const ok = await handler(
    request("POST", { email: "active@example.test", password: "CorrectHorseBattery1!" })
  );
  const okBody = await ok.json();
  assert.equal(okBody.success, true);
  assert.equal(okBody.user.email, "active@example.test");
  assert.equal("password_hash" in okBody.user, false);

  const wrongPassword = await handler(
    request("POST", { email: "active@example.test", password: "nope" })
  );
  assert.deepEqual(await wrongPassword.json(), {
    success: false,
    error: "Invalid email or password.",
  });

  const unknown = await handler(request("POST", { email: "missing@example.test", password: "x" }));
  assert.deepEqual(await unknown.json(), {
    success: false,
    error: "Invalid email or password.",
  });

  const expired = await handler(
    request("POST", { email: "expired@example.test", password: "CorrectHorseBattery1!" })
  );
  const expiredBody = await expired.json();
  assert.equal(expiredBody.success, false);
  assert.equal(expiredBody.subscriptionExpired, true);
  assert.ok(expiredBody.expiresAt);
});

// Minimal chainable Supabase mock covering the select/eq/in/insert/update/upsert
// surface the workspace endpoints use, keyed by table name so each test can
// seed exactly the rows it needs.
function fakeWorkspaceClient({ user, data = {} }) {
  function builder(table, rows) {
    let filtered = Array.isArray(rows) ? [...rows] : [];
    let updateValues;
    const applyUpdate = () => {
      if (updateValues) filtered.forEach((row) => Object.assign(row, updateValues));
    };
    const self = {
      select: () => self,
      eq: (column, value) => {
        filtered = filtered.filter((row) => String(row[column]) === String(value));
        return self;
      },
      is: (column, value) => {
        filtered = filtered.filter((row) => row[column] === value);
        return self;
      },
      in: (column, values) => {
        filtered = filtered.filter((row) => values.includes(row[column]));
        return self;
      },
      ilike: (column, value) => {
        filtered = filtered.filter(
          (row) => String(row[column]).toLowerCase() === String(value).toLowerCase()
        );
        return self;
      },
      order: () => self,
      limit: () => self,
      then: (resolve) => {
        applyUpdate();
        resolve({ data: filtered, error: null });
      },
      maybeSingle: async () => { applyUpdate(); return { data: filtered[0] ?? null, error: null }; },
      single: async () => {
        applyUpdate();
        return filtered[0]
          ? { data: filtered[0], error: null }
          : { data: null, error: { message: "not found" } };
      },
      insert: (value) => {
        const row = { id: `new-${table}-id`, ...value };
        (data[table] ||= []).push(row);
        return builder(table, [row]);
      },
      update: (value) => {
        updateValues = value;
        return self;
      },
      upsert: (value) => builder(table, Array.isArray(value) ? value : [value]),
    };
    return self;
  }
  return {
    auth: {
      getUser: async (token) =>
        token === "valid-token" && user ? { data: { user }, error: null } : { data: null, error: new Error("invalid") },
    },
    from: (table) => builder(table, data[table]),
  };
}

function authedRequest(method, body) {
  return new Request("https://functions.example.test", {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    headers: { authorization: "Bearer valid-token", "content-type": "application/json" },
  });
}

test("workspace endpoints reject disallowed origins and preserve preflight policies", async () => {
  for (const name of [
    "resolve-workspace",
    "create-workspace",
    "get-reference-data",
    "validate-portfolio-upload",
    "import-portfolio",
    "get-workspace-holdings",
    "update-holding-quantity",
    "save-brokerage-connection",
  ]) {
    const handler = loadEndpoint(name, { createClient: () => fakeWorkspaceClient({}) });
    const preflight = await handler(
      new Request("https://functions.example.test", {
        method: "OPTIONS",
        headers: { origin: "https://attacker.test" },
      })
    );
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), null);
  }
});

test("workspace endpoints require a signed-in Supabase Auth session", async () => {
  const handler = loadEndpoint("resolve-workspace", {
    createClient: () => fakeWorkspaceClient({}),
  });
  const response = await handler(new Request("https://functions.example.test", { method: "GET" }));
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "Not signed in" });
});

test("resolve-workspace returns the existing workspace for a returning email regardless of provider", async () => {
  const user = { id: "u1", email: "owner@example.test", app_metadata: { provider: "azure" } };
  const handler = loadEndpoint("resolve-workspace", {
    createClient: () =>
      fakeWorkspaceClient({
        user,
        data: {
          workspaces: [
            {
              id: "ws-1",
              email: "owner@example.test",
              workspace_type: "upload_portfolio",
              auth_provider: "google",
            },
          ],
        },
      }),
  });
  const response = await handler(authedRequest("GET"));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.workspace.id, "ws-1");
  assert.equal(body.workspace.workspace_type, "upload_portfolio");
  assert.equal(body.provider, "azure");
});

test("create-workspace is idempotent per email and rejects an invalid workspace type", async () => {
  const user = { id: "u1", email: "new@example.test", app_metadata: { provider: "google" } };
  const makeClient = (data) => fakeWorkspaceClient({ user, data });

  const invalid = await loadEndpoint("create-workspace", { createClient: () => makeClient({}) })(
    authedRequest("POST", { workspaceType: "not_a_real_type" })
  );
  assert.equal(invalid.status, 400);

  const data = {};
  const client = makeClient(data);
  const handler = loadEndpoint("create-workspace", { createClient: () => client });
  const created = await handler(authedRequest("POST", { workspaceType: "upload_portfolio" }));
  assert.equal(created.status, 201);
  const createdBody = await created.json();
  assert.equal(createdBody.created, true);
  assert.equal(createdBody.workspace.workspace_type, "upload_portfolio");

  const again = await handler(authedRequest("POST", { workspaceType: "connect_brokerage" }));
  assert.equal(again.status, 200);
  const againBody = await again.json();
  assert.equal(againBody.created, false);
  assert.equal(againBody.workspace.workspace_type, "upload_portfolio");
});

test("update-holding-quantity only allows editing the caller's own Excel-imported holdings", async () => {
  const user = { id: "u1", email: "owner@example.test", app_metadata: { provider: "google" } };
  const baseData = {
    workspaces: [{ id: "ws-1", email: "owner@example.test", workspace_type: "upload_portfolio" }],
    workspace_holdings: [
      { id: "holding-1", workspace_id: "ws-1", account_id: "acct-1", exchange_code: "TSX", ticker: "RY", quantity: 25, source: "excel_upload" },
      { id: "holding-2", workspace_id: "ws-1", account_id: "acct-1", exchange_code: "TSX", ticker: "TD", quantity: 10, source: "brokerage_connection" },
    ],
  };

  const handler = loadEndpoint("update-holding-quantity", {
    createClient: () => fakeWorkspaceClient({ user, data: baseData }),
  });

  const ok = await handler(
    authedRequest("POST", { workspaceId: "ws-1", holdingId: "holding-1", quantity: 40 })
  );
  assert.equal(ok.status, 200);
  const okBody = await ok.json();
  assert.equal(okBody.holding.Quantity, "40");

  const readOnly = await handler(
    authedRequest("POST", { workspaceId: "ws-1", holdingId: "holding-2", quantity: 99 })
  );
  assert.equal(readOnly.status, 400);

  const otherWorkspace = await handler(
    authedRequest("POST", { workspaceId: "ws-other", holdingId: "holding-1", quantity: 5 })
  );
  assert.equal(otherWorkspace.status, 403);

  const invalidQuantity = await handler(
    authedRequest("POST", { workspaceId: "ws-1", holdingId: "holding-1", quantity: -1 })
  );
  assert.equal(invalidQuantity.status, 400);
});

function atlantisRequest(query) {
  return new Request(`https://functions.example.test/atlantis-financials${query}`);
}

function fakeAtlantis(responses) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url: String(url), headers: init?.headers ?? {} });
    const { status = 200, body = {}, headers = {} } = responses[calls.length - 1] ?? {};
    return new Response(JSON.stringify(body), { status, headers });
  };
  return { fetch, calls };
}

test("atlantis-financials returns the latest annual statements and keeps the API key server-side", async () => {
  const { fetch, calls } = fakeAtlantis([
    {
      body: {
        name: "Royal Bank Of Canada",
        currency: "CAD",
        periods: [
          { period_type: "annual", period_end: "2024-10-31", fiscal_year: 2024, values: { total_assets: 1 } },
          { period_type: "interim", period_end: "2026-01-31", fiscal_year: 2026, values: { total_assets: 3 } },
          {
            period_type: "annual",
            period_end: "2025-10-31",
            fiscal_year: 2025,
            currency: "CAD",
            values: { total_assets: 2, gross_profit: null, interest_income: 9, market_cap: 100, share_price: 4, pe_ratio: 12 },
          },
        ],
      },
    },
  ]);
  const handler = loadEndpoint("atlantis-financials", { fetch, env: { ATLANTIS_API_KEY: "secret-key" } });

  const response = await handler(atlantisRequest("?ticker=ry"));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(calls[0].url, "https://atlantisdatasolutions.com/v1/ca/company/RY.TO/ratios?period=annual");
  assert.equal(calls[0].headers["X-API-Key"], "secret-key");
  assert.equal(JSON.stringify(body).includes("secret-key"), false);
  assert.deepEqual(
    { available: body.available, ticker: body.ticker, currency: body.currency, periodEnd: body.periodEnd },
    { available: true, ticker: "RY", currency: "CAD", periodEnd: "2025-10-31" }
  );
  assert.equal(body.values.total_assets, 2);
  assert.equal(body.values.gross_profit, null);
  assert.equal(body.values.revenue, null);
  assert.equal(body.values.market_cap, 100);
  assert.equal(body.values.interest_income, 9);
  assert.equal("pe_ratio" in body.values, false);
});

test("atlantis-financials history returns every annual period with its own currency and missing values", async () => {
  const { fetch } = fakeAtlantis([{ body: {
    name: "Example", currency: "CAD",
    periods: [
      { period_type: "annual", period_end: "2025-12-31", currency: "USD", values: { net_income: 0 } },
      { period_type: "interim", period_end: "2025-06-30", values: { revenue: 50 } },
      { period_type: "annual", period_end: "2016-12-31", values: { net_income: -12 } },
    ],
  } }]);
  const handler = loadEndpoint("atlantis-financials", { fetch });
  const response = await handler(atlantisRequest("?ticker=RY&history=1"));
  const { periods } = await response.json();
  assert.deepEqual(periods.map((p) => [p.periodEnd, p.currency, p.values.net_income, p.values.gross_profit]), [
    ["2016-12-31", "CAD", -12, null], ["2025-12-31", "USD", 0, null],
  ]);
});

test("atlantis-financials resolves class shares and aliased issuers, and reports gaps without failing", async () => {
  const { fetch, calls } = fakeAtlantis([
    { status: 404, body: { error: "not found" } },
    { body: { name: "Canadian National Railway", currency: "CAD", periods: [] } },
    { body: { name: "Some Other Company", periods: [{ period_type: "annual", period_end: "2025-12-31" }] } },
    { status: 429, headers: { "Retry-After": "120" } },
    { status: 500 },
  ]);
  const handler = loadEndpoint("atlantis-financials", { fetch });

  const notCovered = await handler(atlantisRequest("?ticker=GIB.A&period=annual"));
  assert.equal(calls[0].url.includes("/company/GIB-A.TO/"), true);
  assert.equal("X-API-Key" in calls[0].headers, false);
  assert.equal(notCovered.status, 200);
  assert.deepEqual(await notCovered.json(), {
    available: false,
    reason: "not_covered",
    ticker: "GIB.A",
    period: "annual",
  });

  const noAnnual = await handler(atlantisRequest("?ticker=CNR"));
  assert.equal(calls[1].url.includes("/company/3SU7BEP7TH9YEQOZCS77/"), true);
  assert.equal((await noAnnual.json()).reason, "no_annual_period");

  // An alias that resolves to a different company must not be reported under this ticker.
  const mismatch = await handler(atlantisRequest("?ticker=T"));
  assert.equal((await mismatch.json()).available, false);

  const limited = await handler(atlantisRequest("?ticker=TD"));
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("Retry-After"), "120");
  assert.equal((await handler(atlantisRequest("?ticker=TD"))).status, 502);

  for (const query of ["", "?ticker=../admin", "?ticker=RY&period=interim"]) {
    assert.equal((await handler(atlantisRequest(query))).status, 400);
  }
  assert.equal(calls.length, 5);
  assert.equal((await handler(request("POST", {}))).status, 405);
});

const ADMIN_ENV = {
  ADMIN_USERNAME: "admin",
  ADMIN_PASSWORD: "correct horse battery",
  ADMIN_SESSION_SECRET: "s".repeat(32),
  ALLOWED_ORIGINS: "https://admin.example.test",
};

function adminRequest(body, { token, method = "POST", headers = {} } = {}) {
  return new Request("https://functions.example.test", {
    method,
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    headers: { "content-type": "application/json", ...(token ? { "x-admin-token": token } : {}), ...headers },
  });
}

async function adminLogin(handler, password = ADMIN_ENV.ADMIN_PASSWORD) {
  const response = await handler(adminRequest({ action: "login", username: "admin", password }));
  return response.status === 200 ? (await response.json()).token : null;
}

// Stateful fake of the service-role client surface admin-users uses; `log` records the order of deletions.
function fakeAdminClient(options = {}) {
  options.authUsers ??= [];
  options.tables ??= {};
  options.log ??= [];
  const { authUsers, tables, log } = options;
  const builder = (table) => {
    let rows = [...(tables[table] ?? [])];
    let mode = "select";
    let update = null;
    let slice = null;
    const run = () => {
      if (update) rows.forEach((row) => Object.assign(row, update));
      if (mode === "delete") {
        if (options.missingTable === table) return { error: { code: "42P01", message: `relation "${table}" does not exist` } };
        if (options.failDelete === table) return { error: { message: `boom ${table}` } };
        const doomed = new Set(rows);
        tables[table] = (tables[table] ?? []).filter((row) => !doomed.has(row));
        log.push(`delete:${table}`);
        return { error: null };
      }
      return { data: slice ? rows.slice(slice[0], slice[1] + 1) : rows, error: null };
    };
    const self = {
      select: () => self,
      order: () => self,
      eq: (column, value) => {
        rows = rows.filter((row) => String(row[column]).toLowerCase() === String(value).toLowerCase());
        return self;
      },
      in: (column, values) => {
        rows = rows.filter((row) => values.includes(row[column]));
        return self;
      },
      range: (from, to) => {
        slice = [from, to];
        return self;
      },
      delete: () => {
        mode = "delete";
        return self;
      },
      update: (values) => {
        update = values;
        return self;
      },
      single: async () => {
        const result = run();
        return result.data?.length === 1
          ? { data: result.data[0], error: null }
          : { data: null, error: { message: "Expected one row" } };
      },
      maybeSingle: async () => ({ data: run().data?.[0] ?? null, error: null }),
      then: (resolve, reject) => Promise.resolve(run()).then(resolve, reject),
    };
    return self;
  };
  return {
    from: builder,
    auth: {
      admin: {
        listUsers: async ({ page, perPage }) => ({
          data: { users: authUsers.slice((page - 1) * perPage, page * perPage) },
          error: null,
        }),
        getUserById: async (id) => {
          const user = authUsers.find((candidate) => candidate.id === id);
          return user
            ? { data: { user }, error: null }
            : { data: { user: null }, error: { status: 404, message: "User not found" } };
        },
        deleteUser: async (id) => {
          if (options.failDelete === "auth") return { error: { message: "boom auth" } };
          authUsers.splice(authUsers.findIndex((user) => user.id === id), 1);
          log.push("delete:auth");
          return { data: {}, error: null };
        },
      },
    },
  };
}

const ID_OWNER = "11111111-1111-4111-8111-111111111111";
const ID_OTHER = "22222222-2222-4222-8222-222222222222";
const ID_ADMIN = "33333333-3333-4333-8333-333333333333";
const WS_OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const WS_OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function adminFixture(overrides = {}) {
  const now = Date.now();
  return {
    authUsers: [
      {
        id: ID_OWNER,
        email: "Owner@Example.test",
        created_at: "2026-02-01T00:00:00Z",
        last_sign_in_at: "2026-03-01T00:00:00Z",
        app_metadata: { provider: "google" },
        user_metadata: { full_name: "Olive Owner" },
      },
      {
        id: ID_OTHER,
        email: "other@example.test",
        created_at: "2026-04-01T00:00:00Z",
        app_metadata: { provider: "linkedin_oidc" },
        user_metadata: {},
      },
      { id: ID_ADMIN, email: "boss@example.test", created_at: "2026-01-01T00:00:00Z", app_metadata: {}, user_metadata: {} },
    ],
    tables: {
      users: [
        {
          email: "owner@example.test",
          stripe_customer_id: "cus_paid",
          subscription_interval: "month",
          last_payment_at: new Date(now - 5 * 86400000).toISOString(),
          password_hash: "legacy-secret-hash",
          phone: "555-0100",
        },
        { email: "other@example.test", stripe_customer_id: null, access_code_expires_at: new Date(now + 86400000).toISOString() },
      ],
      workspaces: [
        { id: WS_OWNER, email: "owner@example.test", workspace_type: "connect_brokerage", auth_provider: "google" },
        { id: WS_OTHER, email: "other@example.test", workspace_type: "upload_portfolio", auth_provider: "linkedin_oidc" },
      ],
      workspace_accounts: [
        { id: "a1", workspace_id: WS_OWNER },
        { id: "a2", workspace_id: WS_OWNER },
        { id: "a3", workspace_id: WS_OTHER },
      ],
      workspace_holdings: [
        { id: "h1", workspace_id: WS_OWNER, account_id: "a1" },
        { id: "h2", workspace_id: WS_OWNER, account_id: "a1" },
        { id: "h3", workspace_id: WS_OWNER, account_id: "a2" },
        { id: "h4", workspace_id: WS_OTHER, account_id: "a3" },
      ],
      password_reset_tokens: [{ email: "owner@example.test" }, { email: "other@example.test" }],
    },
    ...overrides,
  };
}

test("admin-users signs the administrator in only with the configured credentials and throttles guessing", async () => {
  const handler = loadEndpoint("admin-users", { env: ADMIN_ENV });
  const attempt = (username, password) => handler(adminRequest({ action: "login", username, password }));

  const ok = await attempt("admin", ADMIN_ENV.ADMIN_PASSWORD);
  assert.equal(ok.status, 200);
  const session = await ok.json();
  assert.match(session.token, /^v1\.[\w-]+\.[\w-]+$/);
  assert.ok(Date.parse(session.expiresAt) > Date.now());
  assert.ok(!JSON.stringify(session).includes(ADMIN_ENV.ADMIN_PASSWORD));

  for (const [user, password] of [["admin", "wrong"], ["root", ADMIN_ENV.ADMIN_PASSWORD], [undefined, undefined], [{ a: 1 }, ["x"]], ["", ""]]) {
    const response = await attempt(user, password);
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "Invalid username or password." });
  }

  // Five failures from one client lock it out, even for the right password.
  const blocked = await attempt("admin", ADMIN_ENV.ADMIN_PASSWORD);
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get("retry-after")) > 0);
  assert.equal((await blocked.json()).error, "Too many failed attempts. Try again later.");

  assert.equal((await handler(adminRequest(undefined, { method: "GET" }))).status, 405);
  assert.equal((await handler(adminRequest("not json"))).status, 400);
  assert.equal((await handler(adminRequest({ action: "login", pad: "x".repeat(5000) }))).status, 413);
});

test("admin-users shares one failure budget across client addresses and refuses to run unconfigured", async () => {
  const handler = loadEndpoint("admin-users", { env: ADMIN_ENV });
  for (let i = 0; i < 30; i++) {
    const response = await handler(
      adminRequest({ action: "login", username: "admin", password: "nope" }, { headers: { "cf-connecting-ip": `10.0.0.${i}` } })
    );
    assert.equal(response.status, 401);
  }
  const lockedOut = await handler(
    adminRequest({ action: "login", username: "admin", password: ADMIN_ENV.ADMIN_PASSWORD }, { headers: { "cf-connecting-ip": "10.9.9.9" } })
  );
  assert.equal(lockedOut.status, 429);

  for (const env of [{ ADMIN_PASSWORD: "" }, { ADMIN_USERNAME: "" }, { ADMIN_SESSION_SECRET: "short" }]) {
    const unconfigured = loadEndpoint("admin-users", { env: { ...ADMIN_ENV, ...env } });
    const response = await unconfigured(adminRequest({ action: "login", username: "admin", password: ADMIN_ENV.ADMIN_PASSWORD }));
    assert.equal(response.status, 503);
  }
});

test("admin-users answers CORS preflight only for allowed origins and accepts the admin token header", async () => {
  const handler = loadEndpoint("admin-users", { env: ADMIN_ENV });
  const preflight = (origin) =>
    handler(new Request("https://functions.example.test", { method: "OPTIONS", headers: { origin } }));
  const allowed = await preflight("https://admin.example.test");
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get("access-control-allow-origin"), "https://admin.example.test");
  assert.match(allowed.headers.get("access-control-allow-headers"), /x-admin-token/);
  assert.equal((await preflight("https://attacker.test")).headers.get("access-control-allow-origin"), null);
});

test("admin-users rejects protected actions without a valid, unexpired admin session", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-06-01T12:00:00Z") });
  const createClient = () => {
    throw new Error("the database must not be reached without an admin session");
  };
  const handler = loadEndpoint("admin-users", { env: ADMIN_ENV, createClient });
  const token = await adminLogin(handler);
  assert.ok(token);
  const [version, payload, signature] = token.split(".");
  const forgedPayload = Buffer.from(JSON.stringify({ sub: "admin", exp: Date.now() + 86400000 })).toString("base64url");
  const rotated = loadEndpoint("admin-users", { env: { ...ADMIN_ENV, ADMIN_PASSWORD: "a different password" }, createClient });

  const unauthorized = [
    undefined,
    "",
    "garbage",
    `${version}.${payload}`,
    `${version}.${payload}.${signature}.extra`,
    `${version}.${forgedPayload}.${signature}`,
    `${version}.${payload}.${"A".repeat(signature.length)}`,
    // An anon/user Supabase JWT is not an admin session.
    "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.sig",
  ];
  for (const action of ["list", "delete", "get-availability", "set-availability", "something-else", undefined]) {
    for (const candidate of unauthorized) {
      const response = await handler(adminRequest({ action, userId: ID_OWNER, confirmEmail: "x" }, { token: candidate }));
      assert.equal(response.status, 401);
    }
    assert.equal((await rotated(adminRequest({ action }, { token }))).status, 401);
  }

  t.mock.timers.setTime(Date.now() + 31 * 60 * 1000);
  assert.equal((await handler(adminRequest({ action: "list" }, { token }))).status, 401);
});

test("admin-users reads and saves persisted availability using strict booleans", async () => {
  const client = fakeAdminClient({
    tables: { app_availability: [{ id: true, enter_app_enabled: false, brokerage_connection_enabled: true }] },
  });
  const handler = loadEndpoint("admin-users", { env: ADMIN_ENV, createClient: () => client });
  const token = await adminLogin(handler);
  const request = (action, settings) => handler(adminRequest({ action, ...settings }, { token }));
  assert.deepEqual(await (await request("get-availability")).json(), {
    enterAppEnabled: false, brokerageConnectionEnabled: true,
  });
  const update = { enterAppEnabled: true, brokerageConnectionEnabled: false };
  assert.equal((await request("set-availability", { ...update, brokerageConnectionEnabled: "false" })).status, 400);
  assert.deepEqual(await (await request("set-availability", update)).json(), update);
  assert.deepEqual(await (await request("get-availability")).json(), update);
});

test("admin-users lists and searches users with workspace and subscription details, without secrets", async () => {
  const fixture = adminFixture();
  const handler = loadEndpoint("admin-users", {
    env: { ...ADMIN_ENV, ADMIN_PROTECTED_EMAILS: " Boss@Example.test " },
    createClient: () => fakeAdminClient(fixture),
  });
  const token = await adminLogin(handler);
  const list = async (body = {}) => {
    const response = await handler(adminRequest({ action: "list", ...body }, { token }));
    assert.equal(response.status, 200);
    return response.json();
  };

  const all = await list();
  assert.equal(all.total, 3);
  assert.equal(all.matched, 3);
  assert.deepEqual(all.users.map((user) => user.id), [ID_OTHER, ID_OWNER, ID_ADMIN]);
  const owner = all.users.find((user) => user.id === ID_OWNER);
  assert.equal(owner.name, "Olive Owner");
  assert.equal(owner.provider, "google");
  assert.equal(owner.phone, "555-0100");
  assert.equal(owner.subscription.status, "paid");
  assert.equal(owner.subscription.stripeCustomerId, "cus_paid");
  assert.ok(owner.subscription.expiresAt);
  assert.equal(owner.workspace.type, "connect_brokerage");
  assert.equal(owner.workspace.accounts, 2);
  assert.equal(owner.workspace.holdings, 3);
  const other = all.users.find((user) => user.id === ID_OTHER);
  assert.equal(other.subscription.status, "free_code");
  assert.equal(other.workspace.accounts, 1);
  assert.equal(other.workspace.holdings, 1);
  const boss = all.users.find((user) => user.id === ID_ADMIN);
  assert.equal(boss.subscription.status, "none");
  assert.equal(boss.workspace, null);
  assert.equal(boss.protected, true);
  assert.equal(owner.protected, false);
  assert.ok(!JSON.stringify(all).includes("legacy-secret-hash"));
  assert.ok(!JSON.stringify(all).includes("password_hash"));

  for (const [q, expected] of [
    ["OLIVE", [ID_OWNER]],
    ["other@", [ID_OTHER]],
    [ID_ADMIN.slice(0, 8), [ID_ADMIN]],
    ["cus_paid", [ID_OWNER]],
    ["555-0100", [ID_OWNER]],
    ["example.test", [ID_OTHER, ID_OWNER, ID_ADMIN]],
    ["nobody", []],
  ]) {
    assert.deepEqual((await list({ q })).users.map((user) => user.id), expected, q);
  }
  const limited = await list({ limit: 1 });
  assert.equal(limited.users.length, 1);
  assert.equal(limited.matched, 3);
});

test("admin-users classifies subscriptions, including environments without a stripe_customer_id column", async () => {
  const now = Date.now();
  const iso = (offset) => new Date(now + offset * 86400000).toISOString();
  const fixture = adminFixture();
  fixture.tables.users = [
    { email: "owner@example.test", subscription_interval: "month", last_payment_at: iso(-5) },
    { email: "other@example.test", subscription_interval: "month", last_payment_at: iso(-90) },
    { email: "boss@example.test", subscription_interval: null, last_payment_at: iso(-1) },
  ];
  const handler = loadEndpoint("admin-users", { env: ADMIN_ENV, createClient: () => fakeAdminClient(fixture) });
  const token = await adminLogin(handler);
  const { users } = await (await handler(adminRequest({ action: "list" }, { token }))).json();
  const statusOf = (id) => users.find((user) => user.id === id).subscription;
  assert.equal(statusOf(ID_OWNER).status, "paid");
  assert.equal(statusOf(ID_OWNER).stripeCustomerId, null);
  assert.equal(statusOf(ID_OTHER).status, "expired");
  // A sign-in row carries a timestamp but no interval, so it is not a payment.
  assert.equal(statusOf(ID_ADMIN).status, "none");
});

test("admin-users deletes a verified user's data in order and leaves other users untouched", async () => {
  const fixture = adminFixture();
  const log = [];
  const handler = loadEndpoint("admin-users", {
    env: { ...ADMIN_ENV, ADMIN_PROTECTED_EMAILS: "boss@example.test" },
    createClient: () => fakeAdminClient({ ...fixture, log }),
  });
  const token = await adminLogin(handler);
  const remove = (body) => handler(adminRequest({ action: "delete", ...body }, { token }));

  for (const [body, status] of [
    [{}, 400],
    [{ userId: "not-a-uuid", confirmEmail: "owner@example.test" }, 400],
    [{ userId: "99999999-9999-4999-8999-999999999999", confirmEmail: "x@example.test" }, 404],
    [{ userId: ID_OWNER }, 400],
    [{ userId: ID_OWNER, confirmEmail: "other@example.test" }, 400],
    [{ userId: ID_OWNER, confirmEmail: "owner@example.tes" }, 400],
    [{ userId: ID_ADMIN, confirmEmail: "boss@example.test" }, 403],
  ]) {
    assert.equal((await remove(body)).status, status, JSON.stringify(body));
  }
  assert.deepEqual(log, []);
  assert.equal(fixture.authUsers.length, 3);

  const response = await remove({ userId: ID_OWNER, confirmEmail: "  OWNER@example.TEST " });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    success: true,
    email: "Owner@Example.test",
    deleted: { accounts: 2, holdings: 3, workspace: true, profile: true, resetTokens: true, authUser: true },
  });
  assert.deepEqual(log, [
    "delete:workspace_holdings",
    "delete:workspace_accounts",
    "delete:workspaces",
    "delete:users",
    "delete:password_reset_tokens",
    "delete:auth",
  ]);
  assert.deepEqual(fixture.authUsers.map((user) => user.id), [ID_OTHER, ID_ADMIN]);
  assert.deepEqual(fixture.tables.users.map((row) => row.email), ["other@example.test"]);
  assert.deepEqual(fixture.tables.workspaces.map((row) => row.id), [WS_OTHER]);
  assert.deepEqual(fixture.tables.workspace_accounts.map((row) => row.id), ["a3"]);
  assert.deepEqual(fixture.tables.workspace_holdings.map((row) => row.id), ["h4"]);
  assert.deepEqual(fixture.tables.password_reset_tokens, [{ email: "other@example.test" }]);
  assert.equal((await remove({ userId: ID_OWNER, confirmEmail: "owner@example.test" })).status, 404);
});

test("admin-users stops on a failed step, keeps the user listed, and can be retried", async () => {
  const fixture = adminFixture();
  const log = [];
  const options = { ...fixture, failDelete: "workspace_accounts", log };
  const client = fakeAdminClient(options);
  const handler = loadEndpoint("admin-users", { env: ADMIN_ENV, createClient: () => client });
  const token = await adminLogin(handler);
  const attempt = () => handler(adminRequest({ action: "delete", userId: ID_OWNER, confirmEmail: "owner@example.test" }, { token }));

  const failed = await attempt();
  assert.equal(failed.status, 500);
  const failure = await failed.json();
  assert.match(failure.error, /portfolio accounts/);
  assert.match(failure.error, /Already removed: portfolio holdings/);
  assert.deepEqual(failure.completed, ["portfolio holdings"]);
  assert.equal(fixture.authUsers.length, 3);
  assert.equal(fixture.tables.users.length, 2);
  assert.deepEqual(log, ["delete:workspace_holdings"]);

  options.failDelete = "auth";
  assert.equal((await attempt()).status, 500);
  assert.equal(fixture.authUsers.length, 3);
  assert.equal(fixture.tables.workspaces.length, 1);

  options.failDelete = null;
  const retried = await attempt();
  assert.equal(retried.status, 200);
  assert.deepEqual(fixture.authUsers.map((user) => user.id), [ID_OTHER, ID_ADMIN]);
});

test("admin-users deletes accounts that have no workspace and tolerates a missing reset-token table", async () => {
  const fixture = adminFixture();
  const log = [];
  const handler = loadEndpoint("admin-users", {
    env: ADMIN_ENV,
    createClient: () => fakeAdminClient({ ...fixture, missingTable: "password_reset_tokens", log }),
  });
  const token = await adminLogin(handler);
  const response = await handler(adminRequest({ action: "delete", userId: ID_ADMIN, confirmEmail: "boss@example.test" }, { token }));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.deleted.workspace, false);
  assert.equal(result.deleted.accounts, 0);
  assert.deepEqual(log, ["delete:users", "delete:auth"]);
  assert.deepEqual(fixture.authUsers.map((user) => user.id), [ID_OWNER, ID_OTHER]);
});

test("account-status reports a deletion only when Supabase Auth definitely has no such account", async () => {
  const lookups = { [ID_OWNER]: { data: { user: { id: ID_OWNER } }, error: null } };
  let failure = null;
  const createClient = () => ({
    auth: {
      admin: {
        getUserById: async (id) =>
          failure ?? lookups[id] ?? { data: { user: null }, error: { status: 404, code: "user_not_found", message: "User not found" } },
      },
    },
  });
  const handler = loadEndpoint("account-status", { createClient });
  const ask = async (body, method = "POST") => {
    const response = await handler(request(method, body));
    return { status: response.status, body: await response.json() };
  };

  assert.deepEqual(await ask({ userId: ID_OWNER }), { status: 200, body: { deleted: false } });
  assert.deepEqual(await ask({ userId: ID_OTHER }), { status: 200, body: { deleted: true } });
  for (const body of [{}, { userId: "not-a-uuid" }, { userId: 42 }]) {
    assert.equal((await ask(body)).status, 400);
  }
  assert.equal((await ask(undefined, "GET")).status, 405);
  assert.equal((await handler(request("POST", { userId: ID_OWNER, pad: "x".repeat(600) }))).status, 413);

  for (failure of [
    { data: { user: null }, error: { status: 500, message: "auth is down" } },
    { data: { user: null }, error: null },
  ]) {
    const result = await ask({ userId: ID_OTHER });
    assert.equal(result.status, 500);
    assert.equal(result.body.deleted, undefined);
  }
});
