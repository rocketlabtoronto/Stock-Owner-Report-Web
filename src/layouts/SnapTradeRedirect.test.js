import { act, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { fetchSnapTradeAccounts } from "services/snaptradeConnectionService";
import workspaceService from "services/workspaceService";
import { useAuthStore } from "stores/useAuthStore";
import { useWorkspaceStore } from "stores/useWorkspaceStore";
import { supabase } from "../supabaseClient";
import SnapTradeRedirect from "./SnapTradeRedirect";

jest.mock("../supabaseClient", () => ({ supabase: { functions: { invoke: jest.fn() } } }));
jest.mock("services/snaptradeConnectionService", () => ({ fetchSnapTradeAccounts: jest.fn() }));
jest.mock("services/workspaceService", () => ({
  __esModule: true,
  default: { saveBrokerageConnection: jest.fn() },
}));

test("takes one snapshot, explains a long sync, and saves to the workspace refreshed meanwhile", async () => {
  useAuthStore.setState({ snapTradeUserId: "user", snapUserSecret: "secret" });
  useWorkspaceStore.setState({ workspace: { id: "stale", workspace_type: "connect_brokerage" } });
  supabase.functions.invoke.mockResolvedValue({ data: { disconnected: 1 }, error: null });
  workspaceService.saveBrokerageConnection.mockResolvedValue({});
  let finishSnapshot;
  fetchSnapTradeAccounts.mockReturnValue(
    new Promise((resolve) => {
      finishSnapshot = resolve;
    })
  );

  render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <SnapTradeRedirect />
    </MemoryRouter>
  );
  expect(screen.getByText("Loading your SnapTrade accounts…")).toBeTruthy();

  act(() =>
    useWorkspaceStore.setState({ workspace: { id: "fresh", workspace_type: "connect_brokerage" } })
  );
  expect(fetchSnapTradeAccounts).toHaveBeenCalledTimes(1);

  act(() => fetchSnapTradeAccounts.mock.calls[0][2]());
  expect(screen.getByText("Still syncing with your brokerage…")).toBeTruthy();

  await act(async () => finishSnapshot({ accounts: [{ id: "one", name: "RESP" }] }));
  expect(await screen.findByText("SnapTrade connection complete")).toBeTruthy();
  expect(workspaceService.saveBrokerageConnection).toHaveBeenCalledWith("fresh", [
    expect.objectContaining({ accountRaw: "Unknown Brokerage - RESP" }),
  ]);
  await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledTimes(1));
  expect(supabase.functions.invoke).toHaveBeenCalledWith("disconnect-user", {
    body: { userId: "user", userSecret: "secret" },
  });
});
