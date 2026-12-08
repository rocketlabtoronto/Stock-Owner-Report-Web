import { supabase } from "../supabaseClient";
import workspaceService, { applyWorkspaceAccountsToStore, clearUploadedAccounts, getWorkspaceAccountsRevision } from "./workspaceService";
import { useAppStore } from "../stores/store";

jest.mock("../supabaseClient", () => ({
  supabase: { auth: { signInWithOAuth: jest.fn(), signOut: jest.fn() } },
}));

const redirectTo = "https://app.stockownerreport.com/auth/callback";

beforeEach(() => {
  supabase.auth.signInWithOAuth.mockReset();
});

test("Microsoft requests the email scope required to create a workspace", async () => {
  const result = { data: { url: "https://login.microsoftonline.com/" }, error: null };
  supabase.auth.signInWithOAuth.mockResolvedValue(result);

  await expect(workspaceService.signInWithProvider("microsoft", redirectTo)).resolves.toBe(result);
  expect(supabase.auth.signInWithOAuth).toHaveBeenCalledWith({
    provider: "azure",
    options: { redirectTo, scopes: "email", queryParams: { prompt: "select_account" } },
  });
});

test("Google shows its account chooser instead of silently reusing the browser's Google session", () => {
  workspaceService.signInWithProvider("google", redirectTo);

  expect(supabase.auth.signInWithOAuth).toHaveBeenCalledWith({
    provider: "google",
    options: { redirectTo, queryParams: { prompt: "select_account" } },
  });
});

test("LinkedIn keeps its existing provider and redirect options", () => {
  workspaceService.signInWithProvider("linkedin", redirectTo);

  expect(supabase.auth.signInWithOAuth).toHaveBeenCalledWith({
    provider: "linkedin_oidc",
    options: { redirectTo },
  });
});

test("unsupported providers are rejected before starting OAuth", () => {
  expect(() => workspaceService.signInWithProvider("unknown", redirectTo)).toThrow(
    "Unsupported sign-in provider"
  );
  expect(supabase.auth.signInWithOAuth).not.toHaveBeenCalled();
});

test("signing out ends this browser's session without signing out the user's other devices", () => {
  workspaceService.signOut();
  expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
});

test("uploaded accounts are replaced, unlink clears them, and stale loads cannot restore them", () => {
  const account = (name, symbol) => ({ Account: `Questrade - ${name}`, holdings: [{ Symbol: symbol }] });
  applyWorkspaceAccountsToStore([account("Old", "AXP")], "upload_portfolio");
  const staleRevision = getWorkspaceAccountsRevision();
  clearUploadedAccounts();
  expect(useAppStore.getState().accounts).toEqual([]);
  applyWorkspaceAccountsToStore([account("Old", "AXP")], "upload_portfolio", staleRevision);
  expect(useAppStore.getState().accounts).toEqual([]);
  applyWorkspaceAccountsToStore([account("New", "CAT")], "upload_portfolio");
  expect(useAppStore.getState().accounts.map((item) => item.Account)).toEqual(["Questrade - New"]);
  applyWorkspaceAccountsToStore([], "upload_portfolio");
  expect(useAppStore.getState().accounts).toEqual([]);
});
