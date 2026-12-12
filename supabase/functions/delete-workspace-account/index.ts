import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { createStructuredLogger } from "../_shared/logging.ts";
import { createCorsHeaders, createJsonResponder, parseAllowedOrigins, parseBody } from "../_shared/http.ts";
import { resolveAuthenticatedCaller } from "../_shared/workspace-auth.ts";
import { loadWorkspaceHoldings } from "../_shared/workspace-holdings.ts";

// Business purpose: delete one account (and, via the workspace_holdings foreign
// key cascade, its holdings) from the signed-in user's Upload Portfolio
// workspace, so Manage Portfolio can remove a single account without
// unlinking the whole portfolio. Other accounts in the workspace are untouched.
const ALLOWED_ORIGINS = parseAllowedOrigins(Deno.env.get("ALLOWED_ORIGINS"));
const buildCorsHeaders = createCorsHeaders(ALLOWED_ORIGINS, {
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Max-Age": "86400",
  Vary: "Origin",
});

serve(async (req: Request) => {
  const logger = createStructuredLogger("delete-workspace-account");
  const json = createJsonResponder({
    ...buildCorsHeaders(req),
    "Content-Type": "application/json",
  });

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: buildCorsHeaders(req) });
  }

  if (req.method !== "POST") {
    return json(405, { error: "Method not allowed" });
  }

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
  const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    logger.error("S0", "Stop because server config is incomplete");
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

  const body = await parseBody(req);
  const workspaceId = String(body?.workspaceId ?? "");
  const accountId = String(body?.accountId ?? "");
  if (!workspaceId || !accountId) {
    return json(400, { error: "Missing workspaceId or accountId" });
  }

  const { data: workspace, error: workspaceError } = await supabase
    .from("workspaces")
    .select("id, email, workspace_type")
    .eq("id", workspaceId)
    .maybeSingle();

  if (workspaceError || !workspace || workspace.email !== caller.email) {
    logger.warn("S2", "Reject delete for a workspace the caller does not own");
    return json(403, { error: "Workspace not found for this account" });
  }

  if (workspace.workspace_type !== "upload_portfolio") {
    return json(400, { error: "Only Upload Portfolio workspaces support deleting an account here" });
  }

  const { data: account, error: accountError } = await supabase
    .from("workspace_accounts")
    .select("id, workspace_id")
    .eq("id", accountId)
    .maybeSingle();

  if (accountError || !account || account.workspace_id !== workspaceId) {
    logger.warn("S3", "Reject delete for an account outside this workspace");
    return json(404, { error: "Account not found in this workspace" });
  }

  // Holdings cascade via workspace_holdings_account_id_fkey (ON DELETE CASCADE).
  const { error: deleteError } = await supabase.from("workspace_accounts").delete().eq("id", accountId);
  if (deleteError) {
    logger.error("S4", "Failed to delete workspace account", { message: deleteError.message });
    return json(500, { error: "Could not delete this account" });
  }

  const accounts = await loadWorkspaceHoldings(supabase, workspaceId);
  logger.info("S5", "Deleted workspace account", { workspaceId, accountId });

  return json(200, { accounts });
});
