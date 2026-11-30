import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { createStructuredLogger } from "../_shared/logging.ts";
import { createCorsHeaders, createJsonResponder, parseAllowedOrigins } from "../_shared/http.ts";
import { computeSubscriptionExpiry } from "../_shared/subscription.ts";
import { resolveAuthenticatedCaller } from "../_shared/workspace-auth.ts";

// Business purpose: tell the signed-in account (Google, Microsoft or LinkedIn) whether it has
// a paid subscription. public.users is locked down to the service role, and a subscription is
// the row for the account's email that the Stripe webhook has marked as paid.
const ALLOWED_ORIGINS = parseAllowedOrigins(Deno.env.get("ALLOWED_ORIGINS"));
const buildCorsHeaders = createCorsHeaders(ALLOWED_ORIGINS, {
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Max-Age": "86400",
  Vary: "Origin",
});

serve(async (req: Request) => {
  const logger = createStructuredLogger("get-subscription");
  const json = createJsonResponder({
    ...buildCorsHeaders(req),
    "Content-Type": "application/json",
  });

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: buildCorsHeaders(req) });
  }

  if (req.method !== "GET") {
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

  const { data: row, error } = await supabase
    .from("users")
    .select("subscription_interval, last_payment_at, stripe_customer_id")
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
  const subscribed = Boolean(row?.stripe_customer_id) && (!expiry || expiry > new Date());

  logger.info("S3", "Resolved subscription for signed-in account", {
    email: caller.email,
    subscribed,
  });

  return json(200, {
    email: caller.email,
    subscribed,
    expiresAt: expiry ? expiry.toISOString() : null,
  });
});
