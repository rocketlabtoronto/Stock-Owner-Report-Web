import { create } from "zustand";
import workspaceService from "../services/workspaceService";
import { accountFromSession, forgetSessionProvider } from "../utils/sessionAccount";
import { useWorkspaceStore } from "./useWorkspaceStore";

// Who is signed in with Google, Microsoft or LinkedIn, as reported by Supabase Auth, and whether
// that account has a paid subscription. Kept in memory only: the auth client owns the stored
// session and reports it again on every page load. `subscription` is null until it has been
// checked for the signed-in account.
export const useSessionStore = create(() => ({
  isLoading: true,
  account: null,
  subscription: null,
}));

let authListener = null;

// Asks the server whether the signed-in account is subscribed. An answer that arrives after
// sign-out, or for a previous account, is dropped.
export async function refreshSubscription(accessToken) {
  const email = useSessionStore.getState().account?.email;
  if (!email) return null;

  let subscription;
  try {
    const result = await workspaceService.getSubscription(accessToken);
    subscription = {
      subscribed: Boolean(result?.subscribed),
      expiresAt: result?.expiresAt ?? null,
    };
  } catch (error) {
    console.error("Subscription status could not be checked:", error);
    // Keep the last known answer; without one, the account is treated as not subscribed.
    subscription = useSessionStore.getState().subscription ?? {
      subscribed: false,
      expiresAt: null,
    };
  }

  if (useSessionStore.getState().account?.email !== email) return null;
  useSessionStore.setState({ subscription });
  return subscription;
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
    useSessionStore.setState({
      isLoading: false,
      account,
      ...(sameAccount ? {} : { subscription: null }),
    });
    if (account && !sameAccount) refreshSubscription(session.access_token);
    if (event === "SIGNED_OUT") {
      // A workspace is only usable with the session that resolved it.
      useWorkspaceStore.getState().clearWorkspace();
      forgetSessionProvider();
    }
  }).data.subscription;
}

// Ends the session in this browser. Accounts and SnapTrade credentials cached in the browser
// are kept, as before.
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
  if (account && subscription.subscribed) {
    return { status: "subscribed", expiresAt: subscription.expiresAt };
  }
  return { status: "none" };
}
