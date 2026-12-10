import workspaceService from "./workspaceService";
import { checkDataOwner, rememberDataOwner } from "./deletedAccountService";
import { useAppStore } from "../stores/store";
import { useAuthStore } from "../stores/useAuthStore";

jest.mock("./workspaceService", () => ({
  __esModule: true,
  default: { getAccountStatus: jest.fn(), signOut: jest.fn() },
}));

const OWNER = "11111111-1111-4111-8111-111111111111";
const account = { Account: "RRSP", bank: "TD", holdings: [{ symbol: "RY", quantity: 1 }] };
const originalLocation = window.location;

beforeAll(() => {
  delete window.location;
  window.location = { reload: jest.fn() };
});
afterAll(() => {
  window.location = originalLocation;
});

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  workspaceService.signOut.mockResolvedValue({ error: null });
  useAppStore.setState({ accounts: [account] });
  useAuthStore.setState({ snapTradeUserId: "snap-user", snapUserSecret: "snap-secret" });
  sessionStorage.setItem("sor_pending_workspace_action", "upload");
});

test("does nothing when no account owns this browser's data", async () => {
  await expect(checkDataOwner({ force: true })).resolves.toBe(false);
  expect(workspaceService.getAccountStatus).not.toHaveBeenCalled();
});

test("keeps the data while the owning account exists or cannot be checked", async () => {
  rememberDataOwner(OWNER);
  workspaceService.getAccountStatus.mockResolvedValueOnce({ deleted: false });
  await expect(checkDataOwner({ force: true })).resolves.toBe(false);
  expect(workspaceService.getAccountStatus).toHaveBeenCalledWith(OWNER);

  jest.spyOn(console, "error").mockImplementation(() => {});
  workspaceService.getAccountStatus.mockRejectedValueOnce(new Error("offline"));
  await expect(checkDataOwner({ force: true })).resolves.toBe(false);
  console.error.mockRestore();

  expect(workspaceService.signOut).not.toHaveBeenCalled();
  expect(window.location.reload).not.toHaveBeenCalled();
  expect(JSON.parse(localStorage.getItem("app-storage")).state.accounts).toEqual([account]);
  expect(localStorage.getItem("sor_data_owner")).toBe(OWNER);
});

test("wipes everything in the browser once the owning account has been deleted", async () => {
  rememberDataOwner(OWNER);
  workspaceService.getAccountStatus.mockResolvedValue({ deleted: true });

  await expect(checkDataOwner({ force: true })).resolves.toBe(true);

  expect(workspaceService.signOut).toHaveBeenCalledTimes(1);
  expect(localStorage.length).toBe(0);
  expect(sessionStorage.length).toBe(0);
  expect(useAppStore.getState().accounts).toEqual([]);
  expect(useAuthStore.getState().snapUserSecret).toBeNull();
  expect(window.location.reload).toHaveBeenCalledTimes(1);
});

test("does not wipe when another account took over the browser while the answer was pending", async () => {
  rememberDataOwner(OWNER);
  let answer;
  workspaceService.getAccountStatus.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  const check = checkDataOwner({ force: true });
  rememberDataOwner("22222222-2222-4222-8222-222222222222");
  answer({ deleted: true });

  await expect(check).resolves.toBe(false);
  expect(workspaceService.signOut).not.toHaveBeenCalled();
  expect(useAppStore.getState().accounts).toEqual([account]);
});
