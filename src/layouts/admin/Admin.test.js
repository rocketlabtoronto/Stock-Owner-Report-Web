import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import adminService from "services/adminService";
import AdminPage from "./index";

jest.mock("services/adminService", () => ({
  __esModule: true,
  default: { login: jest.fn(), listUsers: jest.fn(), deleteUser: jest.fn(), getAvailability: jest.fn(), setAvailability: jest.fn() },
}));

const apiError = (status, message, body = null) => Object.assign(new Error(message), { status, body });

const jane = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "jane.doe@example.com",
  name: "Jane Doe",
  provider: "google",
  createdAt: "2026-11-02T10:00:00.000Z",
  lastSignInAt: "2026-12-01T09:30:00.000Z",
  protected: false,
  subscription: {
    status: "paid",
    interval: "monthly",
    lastPaymentAt: "2026-12-01T00:00:00.000Z",
    expiresAt: "2027-01-01T00:00:00.000Z",
    stripeCustomerId: "cus_jane",
  },
  workspace: { id: "w1", type: "upload_portfolio", accounts: 2, holdings: 14 },
};
const bob = {
  id: "22222222-2222-4222-8222-222222222222",
  email: "bob@example.com",
  name: "Bob",
  provider: "email",
  createdAt: "2026-10-01T10:00:00.000Z",
  lastSignInAt: null,
  protected: false,
  subscription: { status: "none" },
  workspace: null,
};
const owner = { ...bob, id: "33333333-3333-4333-8333-333333333333", email: "owner@example.com", protected: true };

const listOf = (users, extra = {}) => ({ users, total: 3, matched: users.length, truncated: false, ...extra });

async function signIn() {
  render(<AdminPage />);
  fireEvent.change(screen.getByLabelText("Username"), { target: { value: "admin" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await screen.findByText("bob@example.com");
}

beforeEach(() => {
  jest.resetAllMocks();
  adminService.login.mockResolvedValue({ token: "tok" });
  adminService.listUsers.mockResolvedValue(listOf([jane, bob, owner]));
  adminService.getAvailability.mockResolvedValue({ enterAppEnabled: false, brokerageConnectionEnabled: true });
});

test("an administrator can save both availability settings and retry a failed save", async () => {
  const update = { enterAppEnabled: true, brokerageConnectionEnabled: false };
  adminService.setAvailability.mockRejectedValueOnce(apiError(500, "Could not save availability."))
    .mockResolvedValueOnce(update);
  await signIn();
  expect(adminService.getAvailability).toHaveBeenCalledWith("tok");
  const section = within(screen.getByRole("region", { name: "App availability" }));
  const enter = section.getByRole("checkbox", { name: "Enable Enter the App" });
  const connect = section.getByRole("checkbox", { name: "Enable Connect a Brokerage" });
  const save = section.getByRole("button", { name: "Save availability" });
  expect(enter.checked).toBe(false);
  expect(connect.checked).toBe(true);
  expect(save.disabled).toBe(true);
  fireEvent.click(enter);
  fireEvent.click(connect);
  fireEvent.click(save);
  expect((await section.findByRole("alert")).textContent).toBe("Could not save availability.");
  fireEvent.click(save);
  expect((await section.findByRole("status")).textContent).toBe("Availability settings saved.");
  expect(adminService.setAvailability).toHaveBeenLastCalledWith("tok", update);
  expect(save.disabled).toBe(true);
});

test("a wrong password shows an error and stays on the sign-in form", async () => {
  adminService.login.mockRejectedValueOnce(apiError(401, "Invalid username or password."));
  render(<AdminPage />);
  fireEvent.change(screen.getByLabelText("Username"), { target: { value: "admin" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "nope" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

  expect((await screen.findByRole("alert")).textContent).toBe("Invalid username or password.");
  expect(adminService.listUsers).not.toHaveBeenCalled();
  expect(screen.queryByRole("table")).toBeNull();
});

test("signing in lists users with their account and workspace status", async () => {
  await signIn();
  expect(adminService.login).toHaveBeenCalledWith("admin", "secret");
  expect(adminService.listUsers).toHaveBeenCalledWith("tok", { q: "" });

  const rows = screen.getAllByRole("row");
  const janeRow = within(rows.find((row) => row.textContent.includes("jane.doe@example.com")));
  expect(janeRow.getByText("Jane Doe")).toBeTruthy();
  expect(janeRow.getByText("upload portfolio")).toBeTruthy();
  expect(janeRow.getByText("2 accounts, 14 holdings")).toBeTruthy();
  expect(janeRow.getByText("Paid (monthly)")).toBeTruthy();
  expect(screen.getAllByText("No workspace")).toHaveLength(2);
  expect(screen.getByRole("status").textContent).toBe("Showing 3 of 3 matching (3 registered)");
});

test("searching asks the server for the matching users", async () => {
  await signIn();
  adminService.listUsers.mockResolvedValueOnce(listOf([bob], { matched: 1 }));
  fireEvent.change(screen.getByRole("searchbox", { name: "Search users" }), { target: { value: " bob " } });

  await waitFor(() => expect(adminService.listUsers).toHaveBeenLastCalledWith("tok", { q: "bob" }));
  await waitFor(() => expect(screen.queryByText("jane.doe@example.com")).toBeNull());
  expect(screen.getByText("bob@example.com")).toBeTruthy();
});

test("a protected user cannot be deleted", async () => {
  await signIn();
  expect(screen.getByText("Protected")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Delete owner@example.com" })).toBeNull();
});

test("deleting needs the typed email, warns about a paid subscription, then reports success", async () => {
  adminService.deleteUser.mockResolvedValue({
    success: true,
    email: jane.email,
    deleted: { accounts: 2, holdings: 14, workspace: true, profile: true, resetTokens: true, authUser: true },
  });
  await signIn();
  adminService.listUsers.mockResolvedValueOnce(listOf([bob, owner], { total: 2 }));

  fireEvent.click(screen.getByRole("button", { name: "Delete jane.doe@example.com" }));
  const dialog = await screen.findByRole("dialog", { name: "Delete this user permanently?" });
  const inDialog = within(dialog);

  expect(inDialog.getByText(jane.id)).toBeTruthy();
  expect(inDialog.getByRole("alert").textContent).toMatch(/active paid subscription.*does not cancel or refund/);
  expect(inDialog.getByText(/2 portfolio accounts and 14 holdings/)).toBeTruthy();
  expect(inDialog.getByText(/Stripe customer, subscription and payment history/)).toBeTruthy();

  const confirm = inDialog.getByRole("button", { name: "Delete user permanently" });
  expect(confirm.disabled).toBe(true);
  fireEvent.change(inDialog.getByLabelText("Type the user's email to confirm"), { target: { value: "bob@example.com" } });
  expect(confirm.disabled).toBe(true);
  fireEvent.change(inDialog.getByLabelText("Type the user's email to confirm"), { target: { value: " Jane.Doe@example.com " } });
  expect(confirm.disabled).toBe(false);
  fireEvent.click(confirm);

  await waitFor(() =>
    expect(adminService.deleteUser).toHaveBeenCalledWith("tok", { userId: jane.id, confirmEmail: "Jane.Doe@example.com" })
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Deleted jane.doe@example.com: removed their workspace with 2 accounts and 14 holdings, profile, sign-in account."
  );
  await waitFor(() => expect(screen.queryByText("jane.doe@example.com")).toBeNull());
});

test("a failed deletion keeps the dialog open with the error so it can be retried", async () => {
  adminService.deleteUser
    .mockRejectedValueOnce(apiError(500, "Deletion stopped while removing profile. Already removed: portfolio holdings. The user is still listed; you can try again."))
    .mockResolvedValueOnce({ success: true, email: bob.email, deleted: { accounts: 0, holdings: 0, workspace: false } });
  await signIn();

  fireEvent.click(screen.getByRole("button", { name: "Delete bob@example.com" }));
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).queryByText(/active paid subscription/)).toBeNull();
  expect(within(dialog).getByText(/No workspace or portfolio data/)).toBeTruthy();
  fireEvent.change(within(dialog).getByLabelText("Type the user's email to confirm"), { target: { value: "bob@example.com" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete user permanently" }));

  expect((await within(dialog).findByRole("alert")).textContent).toMatch(/Deletion stopped while removing profile/);
  expect(screen.getByRole("dialog")).toBe(dialog);

  fireEvent.click(within(dialog).getByRole("button", { name: "Delete user permanently" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByRole("alert").textContent).toBe("Deleted bob@example.com: removed their profile, sign-in account.");
});

test("cancelling the dialog deletes nothing", async () => {
  await signIn();
  fireEvent.click(screen.getByRole("button", { name: "Delete bob@example.com" }));
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(adminService.deleteUser).not.toHaveBeenCalled();
});

test("an expired admin session returns to sign-in with a message", async () => {
  await signIn();
  adminService.listUsers.mockRejectedValueOnce(apiError(401, "Admin session expired or invalid. Sign in again."));
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

  expect((await screen.findByRole("alert")).textContent).toBe("Admin session expired or invalid. Sign in again.");
  expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
  expect(screen.queryByRole("table")).toBeNull();
});

test("a list failure is reported and can be retried", async () => {
  adminService.listUsers.mockRejectedValueOnce(apiError(500, "Could not load users. Please try again."));
  render(<AdminPage />);
  fireEvent.change(screen.getByLabelText("Username"), { target: { value: "admin" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

  expect((await screen.findByRole("alert")).textContent).toMatch(/Could not load users/);
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await screen.findByText("jane.doe@example.com");
  expect(screen.queryByText(/Could not load users/)).toBeNull();
});
