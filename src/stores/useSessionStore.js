import { create } from "zustand";
import workspaceService from "../services/workspaceService";
import { checkDataOwner, rememberDataOwner } from "../services/deletedAccountService";
import { accountFromSession, forgetSessionProvider } from "../utils/sessionAccount";
import { useWorkspaceStore } from "./useWorkspaceStore";

// Who is signed in with Google, Microsoft or LinkedIn, as reported by Supabase Auth, and whether
// that account has full report access. Kept in memory only: the auth client owns the stored
// session and reports it again on every page load. `subscription` is null until it has been
// checked for the signed-in account.
export const useSessionStore = create(() => ({
  isLoading: true,
  account: null,
  subscription: null,
}));

let authListener = null;
let subscriptionRevision = 0;
let expiryTimer;

function storeSubscription(result) {
  const subscription = {
    subscribed: result.subscribed,
    expiresAt: result.expiresAt ?? null,
    ...(result.accessCodeExpiresAt ? { accessCodeExpiresAt: result.accessCodeExpiresAt } : {}),
  };
  useSessionStore.setState({ subscription });
  clearTimeout(expiryTimer);
  const deadlines = [subscription.expiresAt, subscription.accessCodeExpiresAt]
    .map((value) => Date.parse(value))
    .filter((time) => time > Date.now());
  if (subscription.subscribed && deadlines.length) {
    const deadline = Math.min(...deadlines);
    const schedule = () => {
      const remaining = deadline - Date.now();
      if (remaining > 0) {
        expiryTimer = setTimeout(schedule, Math.min(remaining, 2 ** 31 - 1));
      } else {
        // Expire the known grant immediately, even offline, then check for any renewal.
        storeSubscription({
          ...subscription,
          subscribed: !subscription.expiresAt || Date.parse(subscription.expiresAt) > Date.now(),
          accessCodeExpiresAt: Date.parse(subscription.accessCodeExpiresAt) > Date.now()
            ? subscription.accessCodeExpiresAt : null,
        });
        refreshSubscription();
      }
    };
    schedule();
  }
  return subscription;
}

export async function refreshSubscription(accessToken) {
  const email = useSessionStore.getState().account?.email;
  if (!email) return null;
  const revision = ++subscriptionRevision;
  try {
    const result = await workspaceService.getSubscription(accessToken);
    if (revision !== subscriptionRevision || useSessionStore.getState().account?.email !== email) return null;
    return storeSubscription(result);
  } catch (error) {
    console.error("Subscription status could not be checked:", error);
    if (revision !== subscriptionRevision || useSessionStore.getState().account?.email !== email) return null;
    return useSessionStore.getState().subscription ?? storeSubscription({ subscribed: false });
  }
}

export async function redeemAccessCode(code) {
  const account = useSessionStore.getState().account;
  if (!account) throw new Error("Sign in to redeem your access code.");
  const result = await workspaceService.redeemAccessCode(code);
  if (useSessionStore.getState().account?.email !== account.email || result.email !== account.email) {
    throw new Error("Your account changed. Please sign in and try again.");
  }
  ++subscriptionRevision;
  return storeSubscription(result);
}

// Started before the first render (index.js) so the header usually knows the answer by then,
// and so a session the auth client discards while starting up is still reported as a sign-out.
export function syncSessionStore() {
  if (authListener) return;
  authListener = workspaceService.onAuthStateChange((event, session) => {
    const account = session?.user ? accountFromSession(session) : null;
    // Token refreshes and tab focus report the same account again; only a new one is checked.
    const sameAccount =
      Boolean(account?.email) && account.email === useSessionStore.getState().account?.email;
    if (!sameAccount) {
      ++subscriptionRevision;
      clearTimeout(expiryTimer);
    }
    useSessionStore.setState({
      isLoading: false,
      account,
      ...(sameAccount ? {} : { subscription: null }),
    });
    if (account && !sameAccount) refreshSubscription(session.access_token);
    if (session?.user?.id) rememberDataOwner(session.user.id);
    if (event === "SIGNED_OUT") {
      // A workspace is only usable with the session that resolved it.
      useWorkspaceStore.getState().clearWorkspace();
      forgetSessionProvider();
      // A session can end because its account was deleted; if so, wipe that account's data.
      checkDataOwner({ force: true });
    }
  }).data.subscription;
}

// Ends the session in this browser. Accounts and SnapTrade credentials cached in the browser
// are kept, as before, unless the account itself is later deleted (see deletedAccountService).
export async function signOut() {
  try {
    const { error } = await workspaceService.signOut();
    if (error) throw error;
  } catch (error) {
    // The session is already removed from this browser; only the server-side revocation failed.
    console.error("Sign-out could not be confirmed with the server:", error);
  }
}

// What the header shows.
export function useAccount() {
  const isLoading = useSessionStore((state) => state.isLoading);
  const account = useSessionStore((state) => state.account);

  if (account) return { status: "signedIn", ...account };
  return { status: isLoading ? "loading" : "signedOut" };
}

// Whether the signed-in account can see full reports: "loading" until the session and its
// subscription are known, then "subscribed" or "none". Signed-out visitors are "none".
export function useSubscription() {
  const isLoading = useSessionStore((state) => state.isLoading);
  const account = useSessionStore((state) => state.account);
  const subscription = useSessionStore((state) => state.subscription);

  if (isLoading || (account && !subscription)) return { status: "loading" };
  if (account && subscription.subscribed &&
    (!subscription.expiresAt || Date.parse(subscription.expiresAt) > Date.now())) {
    return { status: "subscribed", expiresAt: subscription.expiresAt, accessCodeExpiresAt: subscription.accessCodeExpiresAt };
  }
  return { status: "none" };
}
