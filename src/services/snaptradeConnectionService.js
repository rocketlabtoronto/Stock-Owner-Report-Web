import { useAuthStore } from "stores/useAuthStore";
import { supabase } from "../supabaseClient";
import supabaseService from "./supabaseService";

const SYNC_POLL_INTERVAL_MS = 3000;
const SYNC_TIMEOUT_MS = 10 * 60 * 1000;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const isNonEmpty = (value) => typeof value === "string" && value.trim().length > 0;
let registration;

const readErrorBody = async (error) => {
  try {
    return await error.context.json();
  } catch {
    return null;
  }
};

// snaptrade-accounts answers 425 { syncing: true } while SnapTrade is still copying a newly
// connected brokerage, which can take minutes. Keep asking until the snapshot is ready.
export async function fetchSnapTradeAccounts(
  userId,
  userSecret,
  onSyncing = () => {},
  wait = pause
) {
  const deadline = Date.now() + SYNC_TIMEOUT_MS;
  for (;;) {
    const { data, error } = await supabase.functions.invoke("snaptrade-accounts", {
      body: { userId, userSecret },
    });
    if (!error) return data;

    const body = await readErrorBody(error);
    if (!body?.syncing) {
      console.error("SnapTrade accounts invoke error:", error);
      throw new Error(`SnapTrade accounts fetch error: ${error.message || error}`);
    }
    if (Date.now() >= deadline) {
      throw new Error(
        "Your brokerage is still syncing with SnapTrade. Please connect it again in a few minutes."
      );
    }
    onSyncing();
    await wait(SYNC_POLL_INTERVAL_MS);
  }
}

// Share registration while requests overlap; rejected stored credentials are never replaced here.
export async function getSnapTradeContext() {
  const { snapTradeUserId, snapUserSecret } = useAuthStore.getState();
  if (isNonEmpty(snapTradeUserId) && isNonEmpty(snapUserSecret)) {
    return { userId: snapTradeUserId.trim(), userSecret: snapUserSecret.trim() };
  }
  if (!registration) {
    registration = (async () => {
      const userId =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const result = await supabaseService.registerUser(userId);
      if (!isNonEmpty(result?.userSecret)) {
        throw new Error("Failed to register with SnapTrade. Please try again later.");
      }
      useAuthStore.getState().setSnapTradeContext(userId, result.userSecret);
      return { userId, userSecret: result.userSecret };
    })().finally(() => {
      registration = undefined;
    });
  }
  return registration;
}
