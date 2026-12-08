import workspaceService from "../services/workspaceService";
import { redeemAccessCode, signOut, syncSessionStore, useSessionStore } from "./useSessionStore";
import { useWorkspaceStore } from "./useWorkspaceStore";

jest.mock("../services/workspaceService", () => ({
  __esModule: true,
  default: { onAuthStateChange: jest.fn(), signOut: jest.fn(), getSubscription: jest.fn(), redeemAccessCode: jest.fn() },
}));

const session = {
  access_token: "opaque",
  user: {
    email: "jane.doe@example.com",
    user_metadata: { name: "Jane Doe" },
    app_metadata: { provider: "google", providers: ["google"] },
  },
};
const account = { name: "Jane Doe", email: "jane.doe@example.com", providerName: "Google" };
const workspace = { id: "workspace-1", workspace_type: "upload_portfolio" };
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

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

test("is checking until Supabase reports the session, and subscribes only once", async () => {
  expect(subscriptions).toBe(1);
  expect(useSessionStore.getState()).toEqual({
    isLoading: true,
    account: null,
    subscription: null,
  });

  workspaceService.getSubscription.mockResolvedValue({ subscribed: false, expiresAt: null });
  emit("INITIAL_SESSION", session);
  expect(useSessionStore.getState()).toEqual({ isLoading: false, account, subscription: null });
  await settled();
});

test("checks the account's subscription once, using the token from the session", async () => {
  emit("SIGNED_OUT", null);
  const expiresAt = "2027-01-01T00:00:00.000Z";
  workspaceService.getSubscription.mockResolvedValue({ subscribed: true, expiresAt });

  emit("SIGNED_IN", session);
  emit("TOKEN_REFRESHED", session);
  await settled();

  expect(workspaceService.getSubscription).toHaveBeenCalledTimes(1);
  expect(workspaceService.getSubscription).toHaveBeenCalledWith("opaque");
  expect(useSessionStore.getState().subscription).toEqual({ subscribed: true, expiresAt });
});

test("an answer that arrives after sign-out is not applied to the next visitor", async () => {
  emit("SIGNED_OUT", null);
  let answer;
  workspaceService.getSubscription.mockReturnValue(
    new Promise((resolve) => {
      answer = resolve;
    })
  );
  emit("SIGNED_IN", session);
  emit("SIGNED_OUT", null);
  answer({ subscribed: true, expiresAt: null });
  await settled();

  expect(useSessionStore.getState()).toEqual({
    isLoading: false,
    account: null,
    subscription: null,
  });
});

test("a sign-out or expired session ends the account and its workspace", async () => {
  workspaceService.getSubscription.mockResolvedValue({ subscribed: true, expiresAt: null });
  useWorkspaceStore.setState({ workspace });
  emit("TOKEN_REFRESHED", session);
  await settled();
  expect(useWorkspaceStore.getState().workspace).toBe(workspace);

  emit("SIGNED_OUT", null);
  expect(useSessionStore.getState()).toEqual({
    isLoading: false,
    account: null,
    subscription: null,
  });
  expect(useWorkspaceStore.getState().workspace).toBeNull();
});

test("signing out ends this browser's Supabase session even when the server cannot confirm", async () => {
  workspaceService.signOut.mockResolvedValue({ error: new Error("offline") });
  jest.spyOn(console, "error").mockImplementation(() => {});

  await expect(signOut()).resolves.toBeUndefined();

  expect(workspaceService.signOut).toHaveBeenCalledTimes(1);
  console.error.mockRestore();
});

test.each([false, true])("open sessions expire a code at Toronto midnight (later paid access: %s)", async (paid) => {
  emit("SIGNED_OUT", null);
  jest.useFakeTimers();
  try {
    const deadline = "2028-01-01T05:00:00.000Z";
    const paidEnd = "2028-02-01T05:00:00.000Z";
    jest.setSystemTime(Date.parse(deadline) - 1000);
    useSessionStore.setState({ account, subscription: null });
    workspaceService.redeemAccessCode.mockResolvedValue({
      email: account.email, subscribed: true, expiresAt: paid ? paidEnd : deadline, accessCodeExpiresAt: deadline,
    });
    await redeemAccessCode("sample");
    workspaceService.getSubscription.mockResolvedValue({ subscribed: paid, expiresAt: paid ? paidEnd : null });
    jest.advanceTimersByTime(999);
    expect(useSessionStore.getState().subscription.accessCodeExpiresAt).toBe(deadline);
    jest.advanceTimersByTime(1);
    expect(useSessionStore.getState().subscription.subscribed).toBe(paid);
    expect(useSessionStore.getState().subscription.accessCodeExpiresAt).toBeUndefined();
    await Promise.resolve();
    expect(useSessionStore.getState().subscription.subscribed).toBe(paid);
  } finally {
    emit("SIGNED_OUT", null);
    jest.useRealTimers();
  }
});
