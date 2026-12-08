import { create } from "zustand";
import { persist } from "zustand/middleware";
import { accountSourceOf, splitAccountLabel } from "utils/portfolioSchema";

const FAKE_EQUITY_ENABLED =
  String(process.env.REACT_APP_FAKE_EQUITY || process.env.REACT_FAKE_EQUITY || "").toLowerCase() ===
  "true";
const FAKE_EQUITY_SYMBOLS = ["MSFT", "AMZN", "TSLA", "AAPL", "GS"];
const PERSISTED_KEYS = ["accounts", "snapTradeLastConnectedAt"];

const normalizeLower = (value) =>
  String(value || "")
    .trim()
    .toLowerCase();
const asArray = (value) => (Array.isArray(value) ? value : []);
const resolveHoldings = (account) => asArray(account?.holdings);
const pickPersistedState = (state) =>
  Object.fromEntries(PERSISTED_KEYS.map((key) => [key, state[key]]));
const resolveAccountKey = (account) => {
  const key =
    account?.Account ||
    account?.id ||
    account?.accountId ||
    account?.accountID ||
    account?.number ||
    account?.accountNumber ||
    "";

  if (String(key).trim()) return String(key);

  const brokerage =
    account?.brokerageName ||
    account?.institutionName ||
    account?.brokerage ||
    account?.institution ||
    "";
  const type = account?.accountType || account?.type || "";
  const name = account?.name || account?.accountName || "";

  return [brokerage, type, name]
    .map((value) => String(value || "").trim())
    .filter(Boolean)
    .join("::");
};
const isUsMarketHolding = (holding) =>
  ["NASDAQ", "NYSE"].includes(String(holding?.Market || holding?.market || "").toUpperCase());
const addFakeEquitiesToHoldings = (holdings) => {
  const list = [...asArray(holdings)];
  const existing = new Set(
    list
      .map((holding) => String(holding?.Symbol || holding?.symbol || "").toUpperCase())
      .filter(Boolean)
  );
  FAKE_EQUITY_SYMBOLS.forEach((symbol) => {
    if (!existing.has(symbol)) {
      list.push({
        Symbol: symbol,
        symbol,
        Market: "NYSE",
        market: "NYSE",
        Quantity: "100",
        shares: 100,
      });
    }
  });
  return list;
};
const pickTargetAccountKey = (accounts) => {
  const candidates = asArray(accounts).map((account) => ({
    key: resolveAccountKey(account),
    holdings: resolveHoldings(account),
  }));

  const withHoldings = candidates.filter((entry) => entry.holdings.length > 0);
  if (withHoldings.length === 0) return "";

  const usMarket = withHoldings.filter((entry) => entry.holdings.some(isUsMarketHolding));
  const pool = usMarket.length > 0 ? usMarket : withHoldings;

  return pool.reduce((best, current) => {
    if (!best) return current;
    return current.holdings.length > best.holdings.length ? current : best;
  }, null)?.key;
};
const applyFakeEquitiesToAccounts = (accounts) => {
  if (!Array.isArray(accounts) || !FAKE_EQUITY_ENABLED) return accounts;
  const targetKey = pickTargetAccountKey(accounts);
  if (!targetKey) return accounts;
  return accounts.map((account) => {
    if (resolveAccountKey(account) !== targetKey) return account;
    const augmented = addFakeEquitiesToHoldings(resolveHoldings(account));
    return { ...account, holdings: augmented };
  });
};
export const useAppStore = create(
  persist(
    (set) => ({
      accounts: [],
      replaceAccounts: (accounts) => set({ accounts: applyFakeEquitiesToAccounts(accounts) }),
      upsertAccount: (item) =>
        set((state) => {
          const list = [...asArray(state.accounts)];
          const accountKey = resolveAccountKey(item);
          const idx = list.findIndex((x) => resolveAccountKey(x) === accountKey);
          if (idx >= 0) {
            list[idx] = { ...list[idx], ...item };
          } else {
            list.push({ ...item, holdings: asArray(item?.holdings) });
          }
          return { accounts: applyFakeEquitiesToAccounts(list) };
        }),
      snapTradeLastConnectedAt: null,
      setSnapTradeLastConnectedAt: (timestamp) => set({ snapTradeLastConnectedAt: timestamp }),

      unlinkBrokerage: (brokerageName) =>
        set((state) => {
          const target = normalizeLower(brokerageName);
          const isUnknownTarget = target === "unknown brokerage";
          const shouldRemoveBrokerage = (value) => {
            const normalized = normalizeLower(value);
            return isUnknownTarget ? !normalized || normalized === target : normalized === target;
          };
          const shouldKeepBrokerage = (value) => {
            const normalized = normalizeLower(value);
            return !shouldRemoveBrokerage(value) && (!isUnknownTarget || Boolean(normalized));
          };

          const originalAccounts = asArray(state.accounts);
          const accounts = originalAccounts.filter(
            (item) =>
              accountSourceOf(item) === "excel_upload" ||
              shouldKeepBrokerage(splitAccountLabel(item?.Account)[0])
          );

          return {
            accounts,
          };
        }),

      // Mirrors a server-saved share-count edit (Balance Sheet / Income
      // Statement Edit action) into the shared holdings so both reports and
      // portfolio totals recompute immediately.
      updateHoldingQuantity: (workspaceHoldingId, quantity) =>
        set((state) => ({
          accounts: asArray(state.accounts).map((account) => ({
            ...account,
            holdings: asArray(account.holdings).map((holding) =>
              holding.workspaceHoldingId === workspaceHoldingId
                ? { ...holding, Quantity: String(quantity) }
                : holding
            ),
          })),
        })),
    }),
    {
      name: "app-storage",
      partialize: pickPersistedState,
    }
  )
);
