import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { createStructuredLogger } from "../_shared/logging.ts";
import { createCorsHeaders, createJsonResponder, parseAllowedOrigins, parseBody } from "../_shared/http.ts";
import { computeSubscriptionExpiry } from "../_shared/subscription.ts";
import { resolveAuthenticatedCaller } from "../_shared/workspace-auth.ts";

// Midnight January 1 in America/Toronto (EST). This is an exclusive, fixed deadline.
const CODE_CUTOFF = Date.parse("2028-01-01T00:00:00-05:00");
const normalizeCode = (value: unknown) =>
  typeof value === "string" ? value.trim().replace(/-/g, "").toUpperCase() : "";
const ALLOWED_ORIGINS = parseAllowedOrigins(Deno.env.get("ALLOWED_ORIGINS"));
const buildCorsHeaders = createCorsHeaders(ALLOWED_ORIGINS, {
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Max-Age": "86400",
  Vary: "Origin",
});

serve(async (req: Request) => {
  const logger = createStructuredLogger("get-subscription");
  const json = createJsonResponder({
    ...buildCorsHeaders(req),
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: buildCorsHeaders(req) });
  }

  if (req.method !== "GET" && req.method !== "POST") {
    return json(405, { error: "Method not allowed" });
  }

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
  const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    logger.error("S0", "Stop because server config is incomplete", {
      hasSupabaseUrl: Boolean(SUPABASE_URL),
      hasServiceRoleKey: Boolean(SERVICE_ROLE_KEY),
    });
    return json(500, { error: "Missing server configuration" });
  }

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });

  const caller = await resolveAuthenticatedCaller(req, supabase);
  if (!caller) {
    logger.warn("S1", "Reject request without a valid signed-in session");
    return json(401, { error: "Not signed in" });
  }

  const redeeming = req.method === "POST";
  if (redeeming) {
    if (Date.now() >= CODE_CUTOFF) return json(410, { error: "This offer has ended." });
    const expected = normalizeCode(Deno.env.get("SUBSCRIPTION_ACCESS_CODE"));
    if (!expected) {
      logger.error("S2", "Access code is not configured");
      return json(503, { error: "Code redemption is not available right now." });
    }
    const body = await parseBody(req);
    if (normalizeCode(body?.code) !== expected) {
      return json(400, { error: "That access code is not valid. Please try again." });
    }
    // The sign-in trigger creates this row. Only fill an unset grant, including on concurrent
    // retries; the webhook owns the Stripe columns and neither writer changes the other's fields.
    const { error } = await supabase.from("users")
      .update({ access_code_expires_at: new Date(CODE_CUTOFF).toISOString() })
      .eq("email", caller.email).is("access_code_expires_at", null);
    if (error) {
      logger.error("S2", "Could not save access grant", { message: error.message });
      return json(500, { error: "Could not activate free access. Please try again." });
    }
  }

  const { data: row, error } = await supabase
    .from("users")
    .select("subscription_interval, last_payment_at, stripe_customer_id, access_code_expires_at")
    .eq("email", caller.email)
    .maybeSingle();

  if (error) {
    logger.error("S2", "Subscription lookup failed", { message: error.message });
    return json(500, { error: "Could not look up subscription" });
  }

  // Signing in creates a row too, so only a row the Stripe webhook has stamped counts as paid.
  const expiry = row?.stripe_customer_id
    ? computeSubscriptionExpiry(row.subscription_interval, row.last_payment_at)
    : null;
  const now = Date.now();
  const paid = Boolean(row?.stripe_customer_id) && (!expiry || expiry.getTime() > now);
  const codeEnd = Math.min(Date.parse(row?.access_code_expires_at ?? ""), CODE_CUTOFF);
  const free = codeEnd > now;
  if (redeeming && !free) {
    if (now >= CODE_CUTOFF) return json(410, { error: "This offer has ended." });
    logger.error("S2", "No active grant after redemption");
    return json(409, { error: "Could not activate free access for this account." });
  }
  const subscribed = paid || free;
  const codeLastsLonger = free && (!paid || (expiry !== null && codeEnd > expiry.getTime()));
  const end = codeLastsLonger ? new Date(codeEnd) : expiry;

  logger.info("S3", "Resolved subscription for signed-in account", {
    email: caller.email,
    subscribed,
  });

  return json(200, {
    email: caller.email,
    subscribed,
    expiresAt: end?.toISOString() ?? null,
    accessCodeExpiresAt: free ? new Date(codeEnd).toISOString() : null,
  });
});
