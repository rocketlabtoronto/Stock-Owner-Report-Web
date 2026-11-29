import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuthStore } from "stores/useAuthStore";
import { useAppStore } from "stores/store";
import { useWorkspaceStore } from "stores/useWorkspaceStore";
import { supabase } from "../supabaseClient";
import { fetchSnapTradeAccounts } from "services/snaptradeConnectionService";
import { mapSnapTradeAccountsToSpreadsheet } from "services/snaptradeMappingService";
import workspaceService from "services/workspaceService";
import Backdrop from "@mui/material/Backdrop";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";

const SUPABASE_URL = process.env.REACT_APP_SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.REACT_APP_SUPABASE_ANON_KEY;

const MESSAGES = {
  loading: ["Loading your SnapTrade accounts…", "Hang tight while we sync your accounts."],
  syncing: [
    "Still syncing with your brokerage…",
    "This can take a few minutes for a brokerage with several accounts. Please keep this page open.",
  ],
  success: ["SnapTrade connection complete", "Redirecting you back to Brokerages & Accounts…"],
  error: [
    "We couldn’t finish loading your SnapTrade accounts",
    "Please try again or return to your accounts page.",
  ],
};

async function disconnectSnapTradeUser(userId, userSecret) {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    throw new Error("Missing Supabase configuration for disconnect-user");
  }

  const { data, error } = await supabase.functions.invoke("disconnect-user", {
    body: { userId, userSecret },
  });

  if (error) {
    console.error("disconnect-user invoke error:", error);
    throw new Error(`disconnect-user error: ${error.message || error}`);
  }

  return data;
}

export default function SnapTradeRedirect() {
  const navigate = useNavigate();
  const snapTradeUserId = useAuthStore((state) => state.snapTradeUserId);
  const userSecret = useAuthStore((state) => state.snapUserSecret);
  const [status, setStatus] = useState("loading");
  const [error, setError] = useState("");

  const upsertAccount = useAppStore((state) => state.upsertAccount);
  const setSnapTradeLastConnectedAt = useAppStore((state) => state.setSnapTradeLastConnectedAt);

  useEffect(() => {
    async function load() {
      let resolvedUserSecret;
      let didAttemptSnapTradeAccountsFetch = false;
      try {
        setStatus("loading");
        setError("");

        if (window.self !== window.top) {
          window.parent?.postMessage(
            { status: "SNAPTRADE_REDIRECT" },
            window.location.origin
          );
          window.top.location.assign("/snapTradeRedirect");
          return;
        }

        resolvedUserSecret = userSecret;

        if (!snapTradeUserId || !resolvedUserSecret) {
          throw new Error("Missing SnapTrade connection context. Please reconnect your brokerage.");
        }

        didAttemptSnapTradeAccountsFetch = true;
        const result = await fetchSnapTradeAccounts(snapTradeUserId, resolvedUserSecret, () =>
          setStatus("syncing")
        );

        const { mappedItems } = mapSnapTradeAccountsToSpreadsheet(result.accounts);

        mappedItems.forEach((item) => {
          upsertAccount({ Account: item.accountRaw, bank: item.bank, holdings: item.holdings });
        });

        // Read when saving, not as an effect dependency: the workspace is refreshed while this
        // page loads, and re-running would fetch a second snapshot after the first disconnects.
        const { workspace } = useWorkspaceStore.getState();
        if (workspace?.workspace_type === "connect_brokerage") {
          try {
            await workspaceService.saveBrokerageConnection(workspace.id, mappedItems);
          } catch (persistError) {
            // Local SnapTrade sync already succeeded; keep showing it even if
            // the server-side workspace save fails (e.g. transient network issue).
            console.error("Failed to save brokerage connection to workspace:", persistError);
          }
        }

        setSnapTradeLastConnectedAt(new Date().toISOString());

        setStatus("success");
        setTimeout(() => navigate("/brokeragesAndAccounts"), 500);
      } catch (e) {
        console.error("SnapTradeRedirect error:", e);
        setStatus("error");
        setError(e?.message || "Failed to load SnapTrade accounts.");
      } finally {
        if (didAttemptSnapTradeAccountsFetch && snapTradeUserId && resolvedUserSecret) {
          try {
            await disconnectSnapTradeUser(snapTradeUserId, resolvedUserSecret);
          } catch (disconnectError) {
            console.error("SnapTrade disconnect cleanup failed:", disconnectError);
          }
        }
      }
    }
    load();
  }, [snapTradeUserId, userSecret, upsertAccount, setSnapTradeLastConnectedAt, navigate]);

  const [title, subtitle] = MESSAGES[status];

  return (
    <Backdrop
      open
      sx={{
        color: "#0f172a",
        zIndex: (theme) => theme.zIndex.modal + 20,
        backgroundColor: "rgba(248, 250, 252, 0.92)",
        backdropFilter: "blur(6px)",
      }}
    >
      <Box
        sx={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 2,
          px: 4,
          py: 3,
          borderRadius: 3,
          background: "#ffffff",
          boxShadow: "0 18px 48px rgba(15, 23, 42, 0.15)",
          border: "1px solid rgba(226, 232, 240, 0.9)",
          minWidth: 320,
          maxWidth: 420,
          textAlign: "center",
        }}
      >
        {status !== "error" ? (
          <Box
            sx={{
              width: 56,
              height: 56,
              borderRadius: "50%",
              border: "4px solid rgba(148, 163, 184, 0.35)",
              borderTopColor: "#38bdf8",
              borderRightColor: "#22c55e",
              animation: "snaptrade-spin 1s linear infinite",
              "@keyframes snaptrade-spin": {
                to: { transform: "rotate(360deg)" },
              },
            }}
          />
        ) : (
          <CircularProgress size={36} color="error" />
        )}
        <Typography variant="h6" sx={{ fontWeight: 600 }}>
          {title}
        </Typography>
        <Typography variant="body2" sx={{ color: "rgba(71, 85, 105, 0.9)" }}>
          {subtitle}
        </Typography>
        {status === "error" && (
          <Box sx={{ mt: 1, width: "100%" }}>
            <Typography variant="caption" sx={{ color: "#fda4af" }}>
              {error}
            </Typography>
            <Button
              variant="contained"
              sx={{ mt: 2, textTransform: "none", fontWeight: 600 }}
              onClick={() => navigate("/brokeragesAndAccounts")}
            >
              Go back
            </Button>
          </Box>
        )}
      </Box>
    </Backdrop>
  );
}
