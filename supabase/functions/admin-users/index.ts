import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { createStructuredLogger } from "../_shared/logging.ts";
import { createCorsHeaders, createJsonResponder, parseAllowedOrigins } from "../_shared/http.ts";
import {
  createLoginThrottle,
  readAdminConfig,
  signAdminToken,
  verifyAdminCredentials,
  verifyAdminToken,
} from "../_shared/admin-auth.ts";
import { computeSubscriptionExpiry } from "../_shared/subscription.ts";

// Business purpose: let the site administrator search registered users and delete an account
// together with its workspace and portfolio data. Every request is authorized here on the
// server (signed admin token); the browser never holds a service-role key or touches the tables.

const ADMIN_TOKEN_HEADER = "x-admin-token";
const AVAILABILITY_COLUMNS = "enter_app_enabled, brokerage_connection_enabled";
const MAX_BODY_BYTES = 4096;
const AUTH_PAGE_SIZE = 200;
const AUTH_MAX_PAGES = 25;
const ROW_PAGE_SIZE = 1000;
const ROW_MAX_PAGES = 20;
const ID_CHUNK_SIZE = 50;
const DEFAULT_LIST_LIMIT = 200;
const MAX_LIST_LIMIT = 500;
// Same fixed deadline the free-access code uses (see get-subscription).
const CODE_CUTOFF = Date.parse("2028-01-01T00:00:00-05:00");
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const buildCorsHeaders = createCorsHeaders(parseAllowedOrigins(Deno.env.get("ALLOWED_ORIGINS")), {
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": `authorization, apikey, content-type, x-client-info, ${ADMIN_TOKEN_HEADER}`,
  "Access-Control-Max-Age": "86400",
  Vary: "Origin",
});

const throttle = createLoginThrottle();

const normalizeEmail = (value: unknown) => (typeof value === "string" ? value.trim().toLowerCase() : "");

function clientKey(req: Request): string {
  const forwarded = (req.headers.get("x-forwarded-for") ?? "").split(",")[0]?.trim();
  return req.headers.get("cf-connecting-ip") ?? (forwarded || "unknown");
}

function isMissingRelation(error: { code?: string; message?: string } | null | undefined) {
  return Boolean(
    error && (error.code === "42P01" || error.code === "PGRST205" || /does not exist|schema cache/i.test(error.message ?? ""))
  );
}

// deno-lint-ignore no-explicit-any
type Supabase = any;

async function fetchAllRows(supabase: Supabase, table: string, columns: string, orderBy?: string) {
  const rows: Record<string, unknown>[] = [];
  for (let page = 0; page < ROW_MAX_PAGES; page++) {
    let query = supabase.from(table).select(columns);
    if (orderBy) query = query.order(orderBy);
    const { data, error } = await query.range(page * ROW_PAGE_SIZE, (page + 1) * ROW_PAGE_SIZE - 1);
    if (error) throw new Error(`${table}: ${error.message}`);
    rows.push(...(data ?? []));
    if ((data ?? []).length < ROW_PAGE_SIZE) break;
  }
  return rows;
}

async function countByWorkspace(supabase: Supabase, table: string, workspaceIds: string[]) {
  const counts = new Map<string, number>();
  for (let start = 0; start < workspaceIds.length; start += ID_CHUNK_SIZE) {
    const chunk = workspaceIds.slice(start, start + ID_CHUNK_SIZE);
    for (let page = 0; page < ROW_MAX_PAGES; page++) {
      const { data, error } = await supabase
        .from(table)
        .select("workspace_id")
        .in("workspace_id", chunk)
        .range(page * ROW_PAGE_SIZE, (page + 1) * ROW_PAGE_SIZE - 1);
      if (error) throw new Error(`${table}: ${error.message}`);
      for (const row of data ?? []) counts.set(row.workspace_id, (counts.get(row.workspace_id) ?? 0) + 1);
      if ((data ?? []).length < ROW_PAGE_SIZE) break;
    }
  }
  return counts;
}

async function listAuthUsers(supabase: Supabase) {
  // deno-lint-ignore no-explicit-any
  const users: any[] = [];
  let truncated = false;
  for (let page = 1; page <= AUTH_MAX_PAGES; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: AUTH_PAGE_SIZE });
    if (error) throw new Error(`auth users: ${error.message}`);
    const batch = data?.users ?? [];
    users.push(...batch);
    if (batch.length < AUTH_PAGE_SIZE) return { users, truncated };
    truncated = page === AUTH_MAX_PAGES;
  }
  return { users, truncated };
}

// deno-lint-ignore no-explicit-any
function describeSubscription(row: any, now: number) {
  const stripeCustomerId: string | null = row?.stripe_customer_id ?? null;
  // Some environments predate the stripe_customer_id column; fall back to the interval the
  // webhook stamps, which sign-in rows never carry.
  const paymentRecorded = row
    ? ("stripe_customer_id" in row ? Boolean(stripeCustomerId) : Boolean(row.subscription_interval))
    : false;
  const expiry = paymentRecorded ? computeSubscriptionExpiry(row.subscription_interval, row.last_payment_at) : null;
  const paidActive = paymentRecorded && (!expiry || expiry.getTime() > now);
  const codeEnd = Math.min(Date.parse(row?.access_code_expires_at ?? ""), CODE_CUTOFF);
  const freeActive = codeEnd > now;
  const status = paidActive ? "paid" : freeActive ? "free_code" : paymentRecorded ? "expired" : "none";
  return {
    status,
    interval: paymentRecorded ? row.subscription_interval ?? null : null,
    lastPaymentAt: paymentRecorded ? row.last_payment_at ?? null : null,
    expiresAt: expiry ? expiry.toISOString() : null,
    accessCodeExpiresAt: freeActive ? new Date(codeEnd).toISOString() : null,
    stripeCustomerId,
  };
}

async function listUsersAction(supabase: Supabase, body: Record<string, unknown>, protectedEmails: Set<string>) {
  const query = typeof body.q === "string" ? body.q.trim().toLowerCase() : "";
  const requested = Number(body.limit);
  const limit = Number.isFinite(requested) && requested > 0 ? Math.min(Math.floor(requested), MAX_LIST_LIMIT) : DEFAULT_LIST_LIMIT;
  const now = Date.now();

  const [{ users: authUsers, truncated }, userRows, workspaceRows] = await Promise.all([
    listAuthUsers(supabase),
    fetchAllRows(supabase, "users", "*", "email"),
    fetchAllRows(supabase, "workspaces", "id, email, workspace_type, auth_provider, created_at", "email"),
  ]);
  // deno-lint-ignore no-explicit-any
  const userByEmail = new Map<string, any>(userRows.map((row) => [normalizeEmail(row.email), row]));
  // deno-lint-ignore no-explicit-any
  const workspaceByEmail = new Map<string, any>(workspaceRows.map((row) => [normalizeEmail(row.email), row]));

  const candidates = authUsers
    .map((authUser) => {
      const email = String(authUser.email ?? "");
      const metadata = authUser.user_metadata ?? {};
      const row = userByEmail.get(normalizeEmail(email));
      return {
        id: authUser.id,
        email,
        name: metadata.full_name ?? metadata.name ?? null,
        provider: authUser.app_metadata?.provider ?? authUser.identities?.[0]?.provider ?? null,
        createdAt: authUser.created_at ?? null,
        lastSignInAt: authUser.last_sign_in_at ?? null,
        phone: row?.phone ?? authUser.phone ?? null,
        subscription: describeSubscription(row, now),
        workspace: workspaceByEmail.get(normalizeEmail(email)) ?? null,
        protected: protectedEmails.has(normalizeEmail(email)),
      };
    })
    .filter((user) =>
      !query ||
      [user.email, user.name, user.id, user.phone, user.subscription.stripeCustomerId].some((value) =>
        String(value ?? "").toLowerCase().includes(query)
      )
    )
    .sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));

  const page = candidates.slice(0, limit);
  const workspaceIds = page.flatMap((user) => (user.workspace ? [user.workspace.id as string] : []));
  const [accountCounts, holdingCounts] = await Promise.all([
    countByWorkspace(supabase, "workspace_accounts", workspaceIds),
    countByWorkspace(supabase, "workspace_holdings", workspaceIds),
  ]);

  return {
    users: page.map((user) => ({
      id: user.id,
      email: user.email,
      name: user.name,
      provider: user.provider,
      createdAt: user.createdAt,
      lastSignInAt: user.lastSignInAt,
      phone: user.phone,
      protected: user.protected,
      subscription: user.subscription,
      workspace: user.workspace
        ? {
            id: user.workspace.id,
            type: user.workspace.workspace_type,
            authProvider: user.workspace.auth_provider ?? null,
            createdAt: user.workspace.created_at ?? null,
            accounts: accountCounts.get(user.workspace.id) ?? 0,
            holdings: holdingCounts.get(user.workspace.id) ?? 0,
          }
        : null,
    })),
    total: authUsers.length,
    matched: candidates.length,
    truncated,
  };
}

type Step = { label: string; run: () => PromiseLike<{ error: { code?: string; message?: string } | null }>; optional?: boolean };

serve(async (req: Request) => {
  const logger = createStructuredLogger("admin-users");
  const json = createJsonResponder({
    ...buildCorsHeaders(req),
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: buildCorsHeaders(req) });
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const config = readAdminConfig((key) => Deno.env.get(key));
  if (!config) {
    logger.error("A0", "Stop because admin credentials are not configured", {});
    return json(503, { error: "The admin panel is not configured on this server." });
  }

  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) return json(413, { error: "Request too large" });
  let body: Record<string, unknown> | null = null;
  try {
    const parsed = JSON.parse(raw);
    body = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    body = null;
  }
  if (!body) return json(400, { error: "Invalid request body" });
  const action = body.action;

  if (action === "login") {
    const key = clientKey(req);
    const gate = throttle.check(key);
    if (gate.blocked) {
      logger.warn("A1", "Reject sign-in because of too many failed attempts", { client: key });
      return new Response(
        JSON.stringify({ error: "Too many failed attempts. Try again later.", retryAfterSeconds: gate.retryAfterSeconds }),
        {
          status: 429,
          headers: {
            ...buildCorsHeaders(req),
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
            "Retry-After": String(gate.retryAfterSeconds),
          },
        }
      );
    }
    if (!(await verifyAdminCredentials(config, body.username, body.password))) {
      throttle.fail(key);
      logger.warn("A1", "Reject admin sign-in with wrong credentials", { client: key });
      return json(401, { error: "Invalid username or password." });
    }
    throttle.reset(key);
    const { token, expiresAt } = await signAdminToken(config);
    logger.info("A1", "Admin signed in", { client: key });
    return json(200, { token, expiresAt: new Date(expiresAt).toISOString() });
  }

  if (!(await verifyAdminToken(config, req.headers.get(ADMIN_TOKEN_HEADER)))) {
    logger.warn("A2", "Reject admin request without a valid session token", { action: String(action ?? "") });
    return json(401, { error: "Admin session expired or invalid. Sign in again." });
  }
  if (action !== "list" && action !== "delete" && action !== "get-availability" && action !== "set-availability") {
    return json(400, { error: "Unknown action" });
  }

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
  const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    logger.error("A0", "Stop because server config is incomplete", {
      hasSupabaseUrl: Boolean(SUPABASE_URL),
      hasServiceRoleKey: Boolean(SERVICE_ROLE_KEY),
    });
    return json(500, { error: "Missing server configuration" });
  }
  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  if (action === "get-availability" || action === "set-availability") {
    const { enterAppEnabled, brokerageConnectionEnabled } = body;
    if (action === "set-availability" &&
      (typeof enterAppEnabled !== "boolean" || typeof brokerageConnectionEnabled !== "boolean")) {
      return json(400, { error: "Both availability settings must be Boolean values." });
    }
    const table = supabase.from("app_availability");
    const { data, error } = action === "set-availability"
      ? await table.update({
        enter_app_enabled: enterAppEnabled,
        brokerage_connection_enabled: brokerageConnectionEnabled,
      }).eq("id", true).select(AVAILABILITY_COLUMNS).single()
      : await table.select(AVAILABILITY_COLUMNS).single();
    if (error || !data) {
      logger.error("A5", "Could not access app availability", { action, message: error?.message });
      return json(500, { error: "Could not load or save availability settings. Please try again." });
    }
    if (action === "set-availability") logger.info("A5", "Updated app availability", data);
    return json(200, {
      enterAppEnabled: data.enter_app_enabled,
      brokerageConnectionEnabled: data.brokerage_connection_enabled,
    });
  }
  const protectedEmails = new Set(
    (Deno.env.get("ADMIN_PROTECTED_EMAILS") ?? "").split(",").map(normalizeEmail).filter(Boolean)
  );

  if (action === "list") {
    try {
      return json(200, await listUsersAction(supabase, body, protectedEmails));
    } catch (error) {
      logger.error("A3", "Could not list users", { message: (error as Error).message });
      return json(500, { error: "Could not load users. Please try again." });
    }
  }

  const userId = typeof body.userId === "string" ? body.userId.trim() : "";
  if (!UUID_PATTERN.test(userId)) return json(400, { error: "A valid user id is required." });

  const { data: found, error: lookupError } = await supabase.auth.admin.getUserById(userId);
  const target = found?.user;
  if (!target) {
    if (lookupError && lookupError.status !== 404 && lookupError.code !== "user_not_found") {
      logger.error("A4", "Could not look up user to delete", { message: lookupError.message });
      return json(500, { error: "Could not look up that user. Please try again." });
    }
    return json(404, { error: "That user no longer exists." });
  }
  const email = String(target.email ?? "").trim();
  if (!email) return json(422, { error: "This account has no email address and cannot be deleted here." });
  if (normalizeEmail(body.confirmEmail) !== email.toLowerCase()) {
    return json(400, { error: "The confirmation email does not match this account. Nothing was deleted." });
  }
  if (protectedEmails.has(email.toLowerCase())) {
    logger.warn("A4", "Refuse to delete a protected account", { email });
    return json(403, { error: "This account is protected and cannot be deleted from the admin panel." });
  }

  const { data: workspace, error: workspaceError } = await supabase
    .from("workspaces").select("id, workspace_type").eq("email", email).maybeSingle();
  if (workspaceError) {
    logger.error("A4", "Could not read workspace before deleting", { message: workspaceError.message });
    return json(500, { error: "Could not read this user's workspace. Nothing was deleted." });
  }

  const removed = { accounts: 0, holdings: 0, workspace: false, profile: false, resetTokens: false, authUser: false };
  if (workspace) {
    try {
      const [accounts, holdings] = await Promise.all([
        countByWorkspace(supabase, "workspace_accounts", [workspace.id]),
        countByWorkspace(supabase, "workspace_holdings", [workspace.id]),
      ]);
      removed.accounts = accounts.get(workspace.id) ?? 0;
      removed.holdings = holdings.get(workspace.id) ?? 0;
    } catch (error) {
      logger.error("A4", "Could not count workspace data before deleting", { message: (error as Error).message });
      return json(500, { error: "Could not read this user's portfolio data. Nothing was deleted." });
    }
  }

  // Data first and the sign-in account last: a failure part-way leaves the user listed so the
  // deletion can simply be retried, and nothing can recreate the profile row before it ends.
  const steps: Step[] = [
    ...(workspace
      ? [
          { label: "portfolio holdings", run: () => supabase.from("workspace_holdings").delete().eq("workspace_id", workspace.id) },
          { label: "portfolio accounts", run: () => supabase.from("workspace_accounts").delete().eq("workspace_id", workspace.id) },
          { label: "workspace", run: () => supabase.from("workspaces").delete().eq("id", workspace.id) },
        ]
      : []),
    { label: "profile", run: () => supabase.from("users").delete().eq("email", email) },
    { label: "password reset tokens", run: () => supabase.from("password_reset_tokens").delete().eq("email", email), optional: true },
    { label: "sign-in account", run: () => supabase.auth.admin.deleteUser(userId) },
  ];
  const completed: string[] = [];
  for (const step of steps) {
    const { error } = await step.run();
    if (error && !(step.optional && isMissingRelation(error))) {
      logger.error("A4", "Deleting a user stopped part-way", { email, step: step.label, message: error.message, completed });
      return json(500, {
        error: `Deletion stopped while removing ${step.label}. ${
          completed.length ? `Already removed: ${completed.join(", ")}. ` : "Nothing was removed. "
        }The user is still listed; you can try again.`,
        completed,
      });
    }
    completed.push(step.label);
  }
  removed.workspace = Boolean(workspace);
  removed.profile = true;
  removed.resetTokens = true;
  removed.authUser = true;

  logger.info("A4", "Admin deleted a user and their data", { email, userId, ...removed });
  return json(200, { success: true, email, deleted: removed });
});
