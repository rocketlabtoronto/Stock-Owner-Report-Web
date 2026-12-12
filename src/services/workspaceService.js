import { supabase } from "../supabaseClient";
import { useAppStore } from "../stores/store";
import { useAuthStore } from "../stores/useAuthStore";
import { useReportAccountStore } from "../stores/useReportAccountStore";
import { accountSourceOf } from "../utils/portfolioSchema";
import { mapWorkspaceAccountsToSpreadsheet } from "./workspaceMappingService";

const SUPABASE_URL = process.env.REACT_APP_SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.REACT_APP_SUPABASE_ANON_KEY;
let accountsRevision = 0;

export const WORKSPACE_PROVIDERS = {
  google: "google",
  microsoft: "azure",
  linkedin: "linkedin_oidc",
};

async function getAccessToken() {
  const { data } = await supabase.auth.getSession();
  return data?.session?.access_token || SUPABASE_ANON_KEY;
}

async function callFunction(name, { method = "POST", params, body, accessToken } = {}) {
  const token = accessToken || (await getAccessToken());
  const url = new URL(`${SUPABASE_URL}/functions/v1/${name}`);
  Object.entries(params || {}).forEach(([key, value]) => url.searchParams.set(key, value));

  const res = await fetch(url.toString(), {
    method,
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok) {
    const error = new Error(payload?.error || `${name} failed: ${res.status}`);
    error.status = res.status;
    error.body = payload;
    throw error;
  }
  return payload;
}

const workspaceService = {
  // Full-page redirect to the provider; the session is established on return
  // to redirectTo (see src/layouts/AuthCallback.jsx) because detectSessionInUrl
  // is enabled on the shared supabase client.
  signInWithProvider(providerKey, redirectTo) {
    const provider = WORKSPACE_PROVIDERS[providerKey];
    if (!provider) throw new Error(`Unsupported sign-in provider: ${providerKey}`);
    // Signing out of the app cannot sign out of the provider without signing the user out of
    // Gmail/Outlook too, so Google and Microsoft are asked to show their account chooser instead
    // of silently reusing the browser's provider session. LinkedIn has no equivalent parameter.
    const selectAccount = provider === "google" || provider === "azure" ? { queryParams: { prompt: "select_account" } } : {};
    return supabase.auth.signInWithOAuth({
      provider,
      options: { redirectTo, ...(provider === "azure" ? { scopes: "email" } : {}), ...selectAccount },
    });
  },

  getSession() {
    return supabase.auth.getSession();
  },

  // Reports the session on page load and whenever it changes: sign-in, token refresh, sign-out,
  // expiry, and the same events from other tabs.
  onAuthStateChange(callback) {
    return supabase.auth.onAuthStateChange(callback);
  },

  // Ends the session in this browser only; the user's other devices stay signed in.
  signOut() {
    return supabase.auth.signOut({ scope: "local" });
  },

  // Whether the account that owns this browser's cached data has been deleted. Asked with the
  // anon key: deleting an account also ends its sessions, so its own token may no longer work.
  getAccountStatus(userId) {
    return callFunction("account-status", { body: { userId }, accessToken: SUPABASE_ANON_KEY });
  },

  resolveWorkspace() {
    return callFunction("resolve-workspace", { method: "GET" });
  },

  // Whether the signed-in account has full report access. Pass the token when one is already
  // in hand: the auth client must not be asked for its session from inside its own callback.
  getSubscription(accessToken) {
    return callFunction("get-subscription", { method: "GET", accessToken });
  },

  redeemAccessCode(code) {
    return callFunction("get-subscription", { body: { code } });
  },

  createWorkspace(workspaceType) {
    return callFunction("create-workspace", { body: { workspaceType } });
  },

  getReferenceData() {
    return callFunction("get-reference-data", { method: "GET" });
  },

  validatePortfolioUpload(workspaceId, rows) {
    return callFunction("validate-portfolio-upload", { body: { workspaceId, rows } });
  },

  importPortfolio(workspaceId, rows) {
    return callFunction("import-portfolio", { body: { workspaceId, rows } });
  },

  unlinkUploadPortfolio(workspaceId) {
    return callFunction("unlink-upload-portfolio", { body: { workspaceId } });
  },

  deleteWorkspaceAccount(workspaceId, accountId) {
    return callFunction("delete-workspace-account", { body: { workspaceId, accountId } });
  },

  getWorkspaceHoldings(workspaceId) {
    return callFunction("get-workspace-holdings", { method: "GET", params: { workspaceId } });
  },

  updateHoldingQuantity(workspaceId, holdingId, quantity) {
    return callFunction("update-holding-quantity", { body: { workspaceId, holdingId, quantity } });
  },

  saveBrokerageConnection(workspaceId, accounts) {
    return callFunction("save-brokerage-connection", { body: { workspaceId, accounts } });
  },
};

// Stores a workspace's saved accounts in the same shape, and through the same
// store action, as a brokerage connection (see SnapTradeRedirect), so both
// sources produce their reports through one pipeline.
export const getWorkspaceAccountsRevision = () => accountsRevision;

export function clearUploadedAccounts() {
  accountsRevision += 1;
  useAppStore.getState().replaceAccounts([]);
}

export function clearBrokerageAccounts(brokerageName) {
  if (!String(brokerageName || "").trim()) throw new Error("Choose a brokerage to unlink.");

  accountsRevision += 1;
  useAppStore.getState().unlinkBrokerage(brokerageName);

  const { accounts, setSnapTradeLastConnectedAt } = useAppStore.getState();
  const { selectedAccountId, selectAccount } = useReportAccountStore.getState();
  if (selectedAccountId && !accounts.some((account) => account.Account === selectedAccountId)) {
    selectAccount(null);
  }

  if (!accounts.some((account) => accountSourceOf(account) === "brokerage_connection")) {
    setSnapTradeLastConnectedAt(null);
    useAuthStore.getState().setSnapTradeContext(null, null);
  }
}

export function applyWorkspaceAccountsToStore(accounts, workspaceType, expectedRevision = accountsRevision) {
  if (expectedRevision !== accountsRevision) return;
  if (!Array.isArray(accounts)) throw new Error("Workspace accounts could not be loaded.");
  const mapped = mapWorkspaceAccountsToSpreadsheet(accounts).mappedItems.map((item) => ({
    Account: item.accountRaw,
    bank: item.bank,
    holdings: item.holdings,
    workspaceAccountId: item.workspaceAccountId,
  }));
  const { upsertAccount, replaceAccounts } = useAppStore.getState();
  if (workspaceType === "upload_portfolio") {
    accountsRevision += 1;
    replaceAccounts(mapped);
  } else {
    mapped.forEach(upsertAccount);
  }
}

// Deletes one account (Manage Portfolio) and refreshes the store with the
// workspace's remaining accounts, clearing the report tab selection if its
// account was the one removed (mirrors clearBrokerageAccounts above).
export async function removeWorkspaceAccount(workspaceId, accountId) {
  const result = await workspaceService.deleteWorkspaceAccount(workspaceId, accountId);
  applyWorkspaceAccountsToStore(result.accounts, "upload_portfolio");

  const { accounts } = useAppStore.getState();
  const { selectedAccountId, selectAccount } = useReportAccountStore.getState();
  if (selectedAccountId && !accounts.some((account) => account.Account === selectedAccountId)) {
    selectAccount(null);
  }

  return result;
}

export default workspaceService;
