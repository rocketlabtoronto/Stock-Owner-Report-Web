import workspaceService from "../services/workspaceService";
import { useAuthStore } from "./useAuthStore";
import { signOut, syncSessionStore, useSessionStore } from "./useSessionStore";
import { useWorkspaceStore } from "./useWorkspaceStore";

jest.mock("../services/workspaceService", () => ({
  __esModule: true,
  default: { onAuthStateChange: jest.fn(), signOut: jest.fn() },
}));

const session = {
  access_token: "opaque",
  user: {
    email: "jane.doe@example.com",
    user_metadata: { name: "Jane Doe" },
    app_metadata: { provider: "google", providers: ["google"] },
  },
};
const workspace = { id: "workspace-1", workspace_type: "upload_portfolio" };

let emit;
let subscriptions;
beforeAll(() => {
  workspaceService.onAuthStateChange.mockImplementation((callback) => {
    emit = callback;
    return { data: { subscription: { unsubscribe: jest.fn() } } };
  });
  syncSessionStore();
  syncSessionStore();
  subscriptions = workspaceService.onAuthStateChange.mock.calls.length;
});

test("is checking until Supabase reports the session, and subscribes only once", () => {
  expect(subscriptions).toBe(1);
  expect(useSessionStore.getState()).toEqual({ isLoading: true, account: null });

  emit("INITIAL_SESSION", session);
  expect(useSessionStore.getState()).toEqual({
    isLoading: false,
    account: { name: "Jane Doe", email: "jane.doe@example.com", providerName: "Google" },
  });
});

test("a sign-out or expired session ends the account and its workspace", () => {
  useWorkspaceStore.setState({ workspace });
  emit("TOKEN_REFRESHED", session);
  expect(useWorkspaceStore.getState().workspace).toBe(workspace);

  emit("SIGNED_OUT", null);
  expect(useSessionStore.getState()).toEqual({ isLoading: false, account: null });
  expect(useWorkspaceStore.getState().workspace).toBeNull();
});

test("signing out ends the subscription login and this browser's Supabase session", async () => {
  useAuthStore.setState({ user: { email: "owner@example.com" }, snapTradeUserId: "snap-user" });
  workspaceService.signOut.mockResolvedValue({ error: new Error("offline") });
  jest.spyOn(console, "error").mockImplementation(() => {});

  await expect(signOut()).resolves.toEqual({ endedSubscriptionLogin: true });

  expect(workspaceService.signOut).toHaveBeenCalledTimes(1);
  expect(useAuthStore.getState()).toMatchObject({ user: null, snapTradeUserId: "snap-user" });
  await expect(signOut()).resolves.toEqual({ endedSubscriptionLogin: false });
  console.error.mockRestore();
});
