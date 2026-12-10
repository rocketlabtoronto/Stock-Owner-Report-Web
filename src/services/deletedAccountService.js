import workspaceService from "./workspaceService";
import { useAppStore } from "../stores/store";
import { useAuthStore } from "../stores/useAuthStore";
import { useReportAccountStore } from "../stores/useReportAccountStore";
import { useWorkspaceStore } from "../stores/useWorkspaceStore";

// When the administrator deletes an account, the browsers it signed in on still cache its
// accounts, holdings and SnapTrade credentials, which survive sign-out by design. Each browser
// remembers which account owns that cached data and, on load and whenever the tab returns,
// asks the server whether the account still exists. A deleted account's data is wiped here.

const OWNER_KEY = "sor_data_owner";
const RECHECK_INTERVAL_MS = 60 * 1000;

let lastCheckedAt = 0;
let pendingCheck = null;
let watching = false;

function readOwner() {
  try {
    return localStorage.getItem(OWNER_KEY) || null;
  } catch {
    return null;
  }
}

export function rememberDataOwner(userId) {
  if (!userId) return;
  try {
    localStorage.setItem(OWNER_KEY, userId);
  } catch {
    // Storage unavailable: there is no cached data to protect either.
  }
}

export async function wipeBrowserData() {
  try {
    await workspaceService.signOut();
  } catch {
    // The account is gone; the local session is removed below regardless.
  }
  // Reset the stores first, so nothing they persist afterwards brings the data back.
  [useAppStore, useAuthStore, useReportAccountStore, useWorkspaceStore].forEach((store) =>
    store.setState(store.getInitialState(), true)
  );
  for (const storage of [window.localStorage, window.sessionStorage]) {
    try {
      storage.clear();
    } catch {
      // Storage unavailable: nothing was stored in it.
    }
  }
  window.location.reload();
}

// Resolves true when this browser's data belonged to a deleted account and has been wiped.
export function checkDataOwner({ force = false } = {}) {
  const owner = readOwner();
  if (!owner) return Promise.resolve(false);
  if (pendingCheck) return pendingCheck;
  if (!force && Date.now() - lastCheckedAt < RECHECK_INTERVAL_MS) return Promise.resolve(false);
  lastCheckedAt = Date.now();

  pendingCheck = (async () => {
    try {
      const status = await workspaceService.getAccountStatus(owner);
      // Another account may have signed in while the answer was on its way.
      if (status?.deleted !== true || readOwner() !== owner) return false;
      await wipeBrowserData();
      return true;
    } catch (error) {
      // Offline or server trouble: keep the data and ask again later.
      console.error("Could not check whether this browser's account still exists:", error);
      return false;
    } finally {
      pendingCheck = null;
    }
  })();
  return pendingCheck;
}

export function watchForDeletedAccount() {
  if (watching) return;
  watching = true;
  checkDataOwner({ force: true });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") checkDataOwner();
  });
}
