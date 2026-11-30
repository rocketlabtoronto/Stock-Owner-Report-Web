import { create } from "zustand";
import { persist } from "zustand/middleware";

// This browser's SnapTrade credential pair. It is not the signed-in account (see
// useSessionStore) and is deliberately kept when the user signs out.
export const useAuthStore = create(
  persist(
    (set) => ({
      snapTradeUserId: null,
      snapUserSecret: null,
      hasHydrated: false,
      setSnapTradeContext: (snapTradeUserId, snapUserSecret) =>
        set({ snapTradeUserId, snapUserSecret }),
      setHasHydrated: (hasHydrated) => set({ hasHydrated }),
    }),
    {
      name: "auth-storage",
      onRehydrateStorage: () => (state) => {
        state?.setHasHydrated(true);
      },
      partialize: (state) => ({
        snapTradeUserId: state.snapTradeUserId,
        snapUserSecret: state.snapUserSecret,
      }),
    }
  )
);
