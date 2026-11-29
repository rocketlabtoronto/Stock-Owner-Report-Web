import { useAuthStore } from "stores/useAuthStore";
import { supabase } from "../supabaseClient";
import supabaseService from "./supabaseService";
import { fetchSnapTradeAccounts, getSnapTradeContext } from "./snaptradeConnectionService";

jest.mock("./supabaseService", () => ({ registerUser: jest.fn() }));
jest.mock("../supabaseClient", () => ({ supabase: { functions: { invoke: jest.fn() } } }));

const failure = (body) => ({
  data: null,
  error: {
    message: "Edge Function returned a non-2xx status code",
    context: { json: async () => body },
  },
});

beforeEach(() => {
  useAuthStore.setState({ snapTradeUserId: null, snapUserSecret: null });
  supabaseService.registerUser.mockReset();
  supabase.functions.invoke.mockReset();
});

test("keeps asking for the account snapshot while SnapTrade is still syncing", async () => {
  supabase.functions.invoke
    .mockResolvedValueOnce(failure({ syncing: true }))
    .mockResolvedValueOnce(failure({ syncing: true }))
    .mockResolvedValueOnce({ data: { accounts: ["account"] }, error: null });
  const onSyncing = jest.fn();
  const sleep = jest.fn().mockResolvedValue();

  await expect(fetchSnapTradeAccounts("user", "secret", onSyncing, sleep)).resolves.toEqual({
    accounts: ["account"],
  });
  expect(supabase.functions.invoke).toHaveBeenCalledTimes(3);
  expect(supabase.functions.invoke).toHaveBeenLastCalledWith("snaptrade-accounts", {
    body: { userId: "user", userSecret: "secret" },
  });
  expect(onSyncing).toHaveBeenCalledTimes(2);
  expect(sleep).toHaveBeenCalledTimes(2);
});

test("gives up on a sync after ten minutes and reports any other failure straight away", async () => {
  const now = jest
    .spyOn(Date, "now")
    .mockReturnValueOnce(0)
    .mockReturnValue(10 * 60 * 1000);
  supabase.functions.invoke.mockResolvedValue(failure({ syncing: true }));
  await expect(fetchSnapTradeAccounts("user", "secret", undefined, jest.fn())).rejects.toThrow(
    "still syncing with SnapTrade"
  );
  expect(supabase.functions.invoke).toHaveBeenCalledTimes(1);
  now.mockRestore();

  const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
  const sleep = jest.fn();
  supabase.functions.invoke.mockResolvedValue(failure({ error: "Missing server configuration" }));
  await expect(fetchSnapTradeAccounts("user", "secret", undefined, sleep)).rejects.toThrow(
    "SnapTrade accounts fetch error"
  );
  expect(sleep).not.toHaveBeenCalled();
  consoleError.mockRestore();
});

test("reuses stored credentials without registering or replacing them", async () => {
  useAuthStore.setState({ snapTradeUserId: " user-123 ", snapUserSecret: " stored-secret " });
  await expect(getSnapTradeContext()).resolves.toEqual({
    userId: "user-123",
    userSecret: "stored-secret",
  });
  expect(supabaseService.registerUser).not.toHaveBeenCalled();
  expect(useAuthStore.getState().snapUserSecret).toBe(" stored-secret ");
});

test("shares registration across concurrent calls and persists the resulting context", async () => {
  let complete;
  supabaseService.registerUser.mockReturnValue(
    new Promise((resolve) => {
      complete = resolve;
    })
  );
  const first = getSnapTradeContext();
  const second = getSnapTradeContext();
  expect(supabaseService.registerUser).toHaveBeenCalledTimes(1);
  complete({ userSecret: "new-secret" });
  const context = await first;
  await expect(second).resolves.toEqual(context);
  expect(context.userSecret).toBe("new-secret");
  expect(useAuthStore.getState()).toMatchObject({
    snapTradeUserId: context.userId,
    snapUserSecret: context.userSecret,
  });
});

test("leaves existing state intact after registration fails and allows a later retry", async () => {
  useAuthStore.setState({ snapTradeUserId: "incomplete" });
  supabaseService.registerUser
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ userSecret: "ok" });
  await expect(getSnapTradeContext()).rejects.toThrow("Failed to register");
  expect(useAuthStore.getState().snapTradeUserId).toBe("incomplete");
  await expect(getSnapTradeContext()).resolves.toMatchObject({ userSecret: "ok" });
});
