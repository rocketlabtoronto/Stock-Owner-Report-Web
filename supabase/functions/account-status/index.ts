import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { createStructuredLogger } from "../_shared/logging.ts";
import { createCorsHeaders, createJsonResponder, parseAllowedOrigins } from "../_shared/http.ts";

// Business purpose: when the administrator deletes an account, the browsers that account used
// still hold its cached portfolio and SnapTrade credentials. Each browser remembers the account
// that owns its cached data and asks here whether that account still exists; only a definite
// "no" tells it to wipe. The browser's own session cannot be used for this, because deleting
// the account also deletes its sessions, so the question is asked by account id alone and the
// answer reveals nothing beyond whether that id still belongs to an account.

const MAX_BODY_BYTES = 512;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const buildCorsHeaders = createCorsHeaders(parseAllowedOrigins(Deno.env.get("ALLOWED_ORIGINS")), {
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Max-Age": "86400",
  Vary: "Origin",
});

serve(async (req: Request) => {
  const logger = createStructuredLogger("account-status");
  const json = createJsonResponder({
    ...buildCorsHeaders(req),
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: buildCorsHeaders(req) });
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) return json(413, { error: "Request too large" });
  let userId = "";
  try {
    const parsed = JSON.parse(raw);
    userId = typeof parsed?.userId === "string" ? parsed.userId.trim() : "";
  } catch {
    userId = "";
  }
  if (!UUID_PATTERN.test(userId)) return json(400, { error: "A valid account id is required." });

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
  const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    logger.error("C0", "Stop because server config is incomplete", {
      hasSupabaseUrl: Boolean(SUPABASE_URL),
      hasServiceRoleKey: Boolean(SERVICE_ROLE_KEY),
    });
    return json(500, { error: "Missing server configuration" });
  }
  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });

  const { data, error } = await supabase.auth.admin.getUserById(userId);
  if (data?.user) return json(200, { deleted: false });
  if (!error || (error.status !== 404 && error.code !== "user_not_found")) {
    // Anything but a definite "not found" must never be reported as a deletion: that would
    // wipe a live user's browser.
    logger.error("C1", "Could not look up account", { message: error?.message ?? "no user and no error" });
    return json(500, { error: "Could not check the account. Please try again." });
  }
  logger.info("C2", "Report a deleted account to its browser", { userId });
  return json(200, { deleted: true });
});
