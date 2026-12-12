/* eslint-disable react/prop-types -- Component mocks only forward test content. */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { useAppStore } from "stores/store";
import { useAuthStore } from "stores/useAuthStore";
import { useReportAccountStore } from "stores/useReportAccountStore";
import { useSessionStore } from "stores/useSessionStore";
import { useWorkspaceStore } from "stores/useWorkspaceStore";
import workspaceService, {
  applyWorkspaceAccountsToStore,
  getWorkspaceAccountsRevision,
} from "services/workspaceService";
import BrokeragesAndAccounts from "./index";

jest.mock("./useAccountBalances", () => () => ({ balances: {}, loading: false }));
jest.mock("ui/LayoutContainers/DashboardLayout", () => ({ children }) => <div>{children}</div>);
jest.mock("ui/Navbars/DashboardNavbar", () => () => null);
jest.mock("components/CustomBox", () => ({ children }) => <div>{children}</div>);
jest.mock("./AddBrokerageDialog", () => () => null);
jest.mock("./ConsentModal", () => () => null);
jest.mock("./SecurityDataPanel", () => () => null);
jest.mock("./SecurityDetailsModal", () => () => null);
jest.mock("./workspace/SignInModal", () => () => null);
jest.mock("./workspace/UploadPortfolioDialog", () => ({ open, onClose, onImported }) =>
  open ? (
    <div>
      <button type="button" onClick={onClose}>
        Mock Upload Cancel
      </button>
      <button type="button" onClick={onImported}>
        Mock Upload Imported
      </button>
    </div>
  ) : null
);

const connectedAt = "2026-12-01T12:00:00.000Z";
const signedIn = { isLoading: false, account: { email: "owner@example.com" } };
const account = (name, source = "brokerage_connection", workspaceAccountId) => ({
  Account: name,
  bank: "questrade",
  holdings: [{ Symbol: "AAPL", Market: "NASDAQ", Quantity: "10", source }],
  ...(workspaceAccountId ? { workspaceAccountId } : {}),
});
const renderAccounts = () =>
  render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <BrokeragesAndAccounts />
    </MemoryRouter>
  );

beforeEach(() => {
  localStorage.clear();
  useSessionStore.setState(signedIn);
  useAppStore.setState({ accounts: [], snapTradeLastConnectedAt: connectedAt });
  useAuthStore.getState().setSnapTradeContext("test-snaptrade-user", "test-snaptrade-secret");
  useReportAccountStore.setState({ selectedAccountId: null });
  useWorkspaceStore.setState({
    workspace: { id: "workspace-1", workspace_type: "connect_brokerage" },
  });
});

afterEach(() => {
  delete window.brokerageConnectionEnabled;
  jest.restoreAllMocks();
});

test.each([false, true])("brokerage availability (%s) does not affect the Upload a Portfolio button", (enabled) => {
  window.brokerageConnectionEnabled = enabled;
  renderAccounts();
  expect(screen.getByRole("button", { name: "Connect a Brokerage" }).disabled).toBe(!enabled);
  expect(screen.getByRole("button", { name: "Upload a Portfolio" }).disabled).toBe(false);
});

test("signed out, the page looks empty while the cached accounts and SnapTrade credentials are kept", () => {
  const cached = account("Questrade - TFSA");
  useAppStore.getState().replaceAccounts([cached]);
  const storedAccounts = localStorage.getItem("app-storage");
  const storedCredentials = localStorage.getItem("auth-storage");
  renderAccounts();
  expect(screen.getByText("Questrade")).toBeTruthy();

  act(() => useSessionStore.setState({ account: null }));

  expect(screen.getByText("Connect Your Investment Accounts")).toBeTruthy();
  expect(screen.queryByText("Questrade")).toBeNull();
  expect(screen.queryByText(/SnapTrade Sync/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Unlink Brokerage" })).toBeNull();
  expect(useAppStore.getState().accounts).toEqual([cached]);
  expect(useAppStore.getState().snapTradeLastConnectedAt).toBe(connectedAt);
  expect(localStorage.getItem("app-storage")).toBe(storedAccounts);
  expect(localStorage.getItem("auth-storage")).toBe(storedCredentials);

  act(() => useSessionStore.setState(signedIn));
  expect(screen.getByText("Questrade")).toBeTruthy();
  expect(screen.getByText(/SnapTrade Sync/)).toBeTruthy();
});

test("a page load shows neither the cache nor the empty page until the session is known", () => {
  useAppStore.getState().replaceAccounts([account("Questrade - TFSA")]);
  useSessionStore.setState({ isLoading: true, account: null });
  renderAccounts();

  expect(screen.getByRole("status").textContent).toBe("Loading accounts…");
  expect(screen.queryByText("Questrade")).toBeNull();
  expect(screen.queryByText("Connect Your Investment Accounts")).toBeNull();

  act(() => useSessionStore.setState({ isLoading: false }));
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.getByText("Connect Your Investment Accounts")).toBeTruthy();
  expect(screen.queryByText("Questrade")).toBeNull();
});

test("Unlink Brokerage deletes its cached accounts and holdings without removing other brokerages", () => {
  const target = account("Questrade - TFSA - Joint");
  const sibling = account("Questrade - RRSP");
  const other = account("RBC - Cash");
  const uploaded = account("Questrade - Uploaded Savings", "excel_upload");
  useAppStore.getState().replaceAccounts([target, sibling, other, uploaded]);
  useReportAccountStore.getState().selectAccount(target.Account);
  renderAccounts();

  fireEvent.click(screen.getByRole("button", { name: "Unlink Brokerage" }));

  expect(useAppStore.getState().accounts).toEqual([other, uploaded]);
  expect(JSON.parse(localStorage.getItem("app-storage")).state.accounts).toEqual([other, uploaded]);
  expect(useReportAccountStore.getState().selectedAccountId).toBeNull();
  expect(useAppStore.getState().snapTradeLastConnectedAt).toBe(connectedAt);
  expect(useAuthStore.getState().snapTradeUserId).toBe("test-snaptrade-user");
  expect(useAuthStore.getState().snapUserSecret).toBe("test-snaptrade-secret");
});

test("unlinking the last brokerage clears its connection data but preserves an uploaded account", async () => {
  const target = account("Questrade - TFSA");
  const uploaded = account("Uploaded Bank - Savings", "excel_upload");
  useAppStore.getState().replaceAccounts([uploaded, target]);
  useReportAccountStore.getState().selectAccount(uploaded.Account);
  renderAccounts();

  fireEvent.click(screen.getByRole("button", { name: "Unlink Brokerage" }));

  expect(useAppStore.getState().accounts).toEqual([uploaded]);
  expect(useReportAccountStore.getState().selectedAccountId).toBe(uploaded.Account);
  expect(useAppStore.getState().snapTradeLastConnectedAt).toBeNull();
  expect(JSON.parse(localStorage.getItem("auth-storage")).state).toEqual({
    snapTradeUserId: null,
    snapUserSecret: null,
  });

  await act(async () => {
    await useAppStore.persist.rehydrate();
    await useAuthStore.persist.rehydrate();
  });

  expect(useAppStore.getState().accounts).toEqual([uploaded]);
  expect(useAppStore.getState().snapTradeLastConnectedAt).toBeNull();
  expect(useAuthStore.getState().snapTradeUserId).toBeNull();
  expect(useAuthStore.getState().snapUserSecret).toBeNull();
  expect(useWorkspaceStore.getState().workspace.id).toBe("workspace-1");
});

test("an in-flight workspace load cannot restore a brokerage after the unlink button clears it", () => {
  const target = account("Questrade - TFSA");
  useAppStore.getState().replaceAccounts([target]);
  const staleRevision = getWorkspaceAccountsRevision();
  renderAccounts();

  fireEvent.click(screen.getByRole("button", { name: "Unlink Brokerage" }));
  expect(screen.getByText("Connect Your Investment Accounts")).toBeTruthy();

  act(() => {
    applyWorkspaceAccountsToStore([target], "connect_brokerage", staleRevision);
  });

  expect(useAppStore.getState().accounts).toEqual([]);
  expect(JSON.parse(localStorage.getItem("app-storage")).state.accounts).toEqual([]);
  expect(screen.getByText("Connect Your Investment Accounts")).toBeTruthy();
});

test("Manage Portfolio lists uploaded accounts and Add Accounts reaches Upload Portfolio and back", async () => {
  const uploaded = account("Uploaded Bank - Savings", "excel_upload", "account-1");
  useAppStore.getState().replaceAccounts([uploaded]);
  useWorkspaceStore.setState({
    workspace: { id: "workspace-1", workspace_type: "upload_portfolio" },
  });
  renderAccounts();

  fireEvent.click(screen.getByRole("button", { name: "Manage Portfolio" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText("Financial Institution")).toBeTruthy();
  expect(dialog.getByText("Uploaded Bank")).toBeTruthy();
  expect(dialog.getByText("Savings")).toBeTruthy();

  // getByText (unlike getByRole) ignores the aria-hidden MUI leaves on the page
  // while the Manage Portfolio dialog's exit transition is still settling.
  fireEvent.click(dialog.getByText("+ Add Accounts"));
  expect(await screen.findByText("Mock Upload Cancel")).toBeTruthy();

  fireEvent.click(screen.getByText("Mock Upload Cancel"));
  expect(await screen.findByText("Financial Institution")).toBeTruthy();
});

test("deleting an account from Manage Portfolio removes it and refreshes the store", async () => {
  const uploaded = account("Uploaded Bank - Savings", "excel_upload", "account-1");
  useAppStore.getState().replaceAccounts([uploaded]);
  useWorkspaceStore.setState({
    workspace: { id: "workspace-1", workspace_type: "upload_portfolio" },
  });
  useReportAccountStore.getState().selectAccount(uploaded.Account);
  jest.spyOn(workspaceService, "deleteWorkspaceAccount").mockResolvedValue({ accounts: [] });
  renderAccounts();

  fireEvent.click(screen.getByRole("button", { name: "Manage Portfolio" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  expect(
    screen.getByText(/Are you sure you want to delete your Savings account with Uploaded Bank/)
  ).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Remove from Portfolio" }));

  await waitFor(() => expect(useAppStore.getState().accounts).toEqual([]));
  expect(workspaceService.deleteWorkspaceAccount).toHaveBeenCalledWith("workspace-1", "account-1");
  expect(useReportAccountStore.getState().selectedAccountId).toBeNull();
  // Deleting the final account closes the modal and returns to the empty-portfolio page.
  expect(await screen.findByText("Upload a Portfolio")).toBeTruthy();
});

test("a failed delete from Manage Portfolio shows the error and keeps the account", async () => {
  const uploaded = account("Uploaded Bank - Savings", "excel_upload", "account-1");
  useAppStore.getState().replaceAccounts([uploaded]);
  useWorkspaceStore.setState({
    workspace: { id: "workspace-1", workspace_type: "upload_portfolio" },
  });
  jest.spyOn(workspaceService, "deleteWorkspaceAccount").mockRejectedValue(new Error("Try again."));
  renderAccounts();

  fireEvent.click(screen.getByRole("button", { name: "Manage Portfolio" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove from Portfolio" }));

  expect((await screen.findByRole("alert")).textContent).toBe("Try again.");
  expect(useAppStore.getState().accounts).toEqual([uploaded]);
});
