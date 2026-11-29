import { create } from "zustand";
import workspaceService from "../services/workspaceService";
import { accountFromSession, forgetSessionProvider } from "../utils/sessionAccount";
import { useAuthStore } from "./useAuthStore";
import { useWorkspaceStore } from "./useWorkspaceStore";

// Who is signed in with Google, Microsoft or LinkedIn, as reported by Supabase Auth. Kept in
// memory only: the auth client owns the stored session and reports it again on every page load.
export const useSessionStore = create(() => ({ isLoading: true, account: null }));

let subscription = null;

// Started before the first render (index.js) so the header usually knows the answer by then,
// and so a session the auth client discards while starting up is still reported as a sign-out.
export function syncSessionStore() {
  if (subscription) return;
  subscription = workspaceService.onAuthStateChange((event, session) => {
    useSessionStore.setState({
      isLoading: false,
      account: session?.user ? accountFromSession(session) : null,
    });
    if (event === "SIGNED_OUT") {
      // A workspace is only usable with the session that resolved it.
      useWorkspaceStore.getState().clearWorkspace();
      forgetSessionProvider();
    }
  }).data.subscription;
}

// Ends both sign-ins in this browser: the Supabase Auth session and the subscription login.
// Accounts and SnapTrade credentials cached in the browser are kept, as before. Callers return
// to /login when a subscription login was ended, because that is the page it is made from.
export async function signOut() {
  const endedSubscriptionLogin = Boolean(useAuthStore.getState().user);
  useAuthStore.getState().clearUser();
  try {
    const { error } = await workspaceService.signOut();
    if (error) throw error;
  } catch (error) {
    // The session is already removed from this browser; only the server-side revocation failed.
    console.error("Sign-out could not be confirmed with the server:", error);
  }
  return { endedSubscriptionLogin };
}

// What the header shows. A Google, Microsoft or LinkedIn session takes precedence over the
// subscription login, which has no provider and lasts only until the page reloads.
export function useAccount() {
  const isLoading = useSessionStore((state) => state.isLoading);
  const account = useSessionStore((state) => state.account);
  const subscriber = useAuthStore((state) => state.user);

  if (account) return { status: "signedIn", ...account };
  if (subscriber) {
    const email = subscriber.email || "";
    return { status: "signedIn", name: subscriber.name || email, email, providerName: null };
  }
  return { status: isLoading ? "loading" : "signedOut" };
}
