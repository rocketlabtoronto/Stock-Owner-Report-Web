import { useAppStore } from "./store";
import { useAccount } from "./useSessionStore";

const noAccounts = [];

// The accounts cached in this browser (app-storage), as the pages may show them. Signing out
// keeps the cache, but only a signed-in user sees it: signed out, the pages look as if it had
// been cleared. While the session is still being checked nothing is shown, so the cache never
// flashes on a signed-out page load. `status` is useAccount's.
export default function useCachedPortfolio() {
  const { status } = useAccount();
  const accounts = useAppStore((state) => state.accounts);
  const snapTradeLastConnectedAt = useAppStore((state) => state.snapTradeLastConnectedAt);

  if (status !== "signedIn") return { status, accounts: noAccounts, snapTradeLastConnectedAt: null };
  return { status, accounts: accounts || noAccounts, snapTradeLastConnectedAt };
}
