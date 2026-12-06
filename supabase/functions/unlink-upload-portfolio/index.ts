import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { createStructuredLogger } from "../_shared/logging.ts";
import { createCorsHeaders, createJsonResponder, parseAllowedOrigins, parseBody } from "../_shared/http.ts";
import { resolveAuthenticatedCaller } from "../_shared/workspace-auth.ts";

const buildCorsHeaders = createCorsHeaders(parseAllowedOrigins(Deno.env.get("ALLOWED_ORIGINS")), {
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Max-Age": "86400",
  Vary: "Origin",
});

serve(async (req: Request) => {
  const logger = createStructuredLogger("unlink-upload-portfolio");
  const json = createJsonResponder({ ...buildCorsHeaders(req), "Content-Type": "application/json" });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: buildCorsHeaders(req) });
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!url || !key) return json(500, { error: "Missing server configuration" });
  const supabase = createClient(url, key, { auth: { persistSession: false } });
  const caller = await resolveAuthenticatedCaller(req, supabase);
  if (!caller) return json(401, { error: "Not signed in" });

  const body = await parseBody(req);
  const workspaceId = String(body?.workspaceId ?? "");
  if (!workspaceId) return json(400, { error: "Missing workspaceId" });
  const { data: workspace, error: workspaceError } = await supabase
    .from("workspaces").select("id, email, workspace_type").eq("id", workspaceId).maybeSingle();
  if (workspaceError) {
    logger.error("S1", "Failed to look up workspace", { message: workspaceError.message });
    return json(500, { error: "Could not unlink portfolio" });
  }
  if (!workspace || workspace.email !== caller.email) return json(403, { error: "Workspace not found for this account" });
  if (workspace.workspace_type !== "upload_portfolio") return json(400, { error: "Only uploaded portfolios can be unlinked here" });

  // The account foreign key cascades to its holdings.
  const { error } = await supabase.from("workspace_accounts").delete().eq("workspace_id", workspaceId);
  if (error) {
    logger.error("S2", "Failed to unlink uploaded portfolio", { message: error.message });
    return json(500, { error: "Could not unlink portfolio" });
  }
  return json(200, { success: true });
});
