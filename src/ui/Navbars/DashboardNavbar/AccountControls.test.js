import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import workspaceService from "services/workspaceService";
import { useAuthStore } from "stores/useAuthStore";
import { useSessionStore } from "stores/useSessionStore";
import AccountControls from "./AccountControls";

jest.mock("services/workspaceService", () => ({
  __esModule: true,
  default: { signInWithProvider: jest.fn(), signOut: jest.fn() },
}));

const jane = { name: "Jane Doe", email: "jane.doe@example.com", providerName: "Google" };
const reportSession = (account) =>
  act(() => useSessionStore.setState({ isLoading: false, account }));

beforeEach(() => {
  sessionStorage.clear();
  useAuthStore.setState({ user: null });
  useSessionStore.setState({ isLoading: true, account: null });
  workspaceService.signInWithProvider.mockResolvedValue({ error: null });
  workspaceService.signOut.mockResolvedValue({ error: null });
});

test("while the session is being checked it shows a loading state, never the signed-out controls", () => {
  render(<AccountControls />);
  expect(screen.getByRole("status").textContent).toBe("Checking sign-in status…");
  expect(screen.queryByText("Signed out")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});

test("signed out: says so and Sign in opens the existing provider sign-in", async () => {
  sessionStorage.setItem("sor_pending_workspace_action", "upload");
  render(<AccountControls />);
  reportSession(null);

  expect(screen.getByText("Signed out")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  const dialog = within(screen.getByRole("dialog"));
  ["Google", "Microsoft", "LinkedIn"].forEach((provider) =>
    expect(dialog.getByRole("button", { name: `Sign in with ${provider}` })).toBeTruthy()
  );

  fireEvent.click(dialog.getByRole("button", { name: "Sign in with Google" }));
  await waitFor(() =>
    expect(workspaceService.signInWithProvider).toHaveBeenCalledWith(
      "google",
      `${window.location.origin}/auth/callback`
    )
  );
  // An action abandoned earlier must not start by itself after signing in from the header.
  expect(sessionStorage.getItem("sor_pending_workspace_action")).toBeNull();
});

test("signed in: names the user and provider, and the menu works from the keyboard", async () => {
  render(<AccountControls />);
  reportSession(jane);

  const menuButton = screen.getByRole("button", {
    name: "Signed in as Jane Doe Signed in with Google",
  });
  expect(menuButton.getAttribute("aria-expanded")).toBe("false");

  act(() => menuButton.focus());
  fireEvent.click(menuButton);
  const signOutItem = screen.getByRole("menuitem", { name: "Sign out" });
  expect(menuButton.getAttribute("aria-expanded")).toBe("true");
  expect(signOutItem.matches(":focus")).toBe(true);
  expect(screen.getByText("jane.doe@example.com")).toBeTruthy();

  fireEvent.keyDown(signOutItem, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  expect(menuButton.matches(":focus")).toBe(true);
});

test("Sign out ends the session and hands focus to Sign in", async () => {
  render(<AccountControls />);
  reportSession(jane);

  fireEvent.click(screen.getByRole("button", { name: /Signed in as Jane Doe/ }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
  await waitFor(() => expect(workspaceService.signOut).toHaveBeenCalledTimes(1));

  reportSession(null);
  expect(screen.getByText("Signed out")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Sign in" }).matches(":focus")).toBe(true);
});

test("a session that ends without the user asking leaves focus where it was", () => {
  render(<AccountControls />);
  reportSession(jane);
  reportSession(null);

  expect(screen.getByText("Signed out")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Sign in" }).matches(":focus")).toBe(false);
});

test("omits the provider when the session does not identify one", () => {
  render(<AccountControls />);
  reportSession({ ...jane, providerName: null });

  expect(screen.getByRole("button", { name: "Signed in as Jane Doe" })).toBeTruthy();
  expect(screen.queryByText(/Signed in with/)).toBeNull();
});

test("the subscription login shows as signed in, and a provider session takes precedence", () => {
  useAuthStore.setState({ user: { email: "owner@example.com" } });
  render(<AccountControls />);
  reportSession(null);
  expect(screen.getByRole("button", { name: "Signed in as owner@example.com" })).toBeTruthy();

  reportSession(jane);
  expect(
    screen.getByRole("button", { name: "Signed in as Jane Doe Signed in with Google" })
  ).toBeTruthy();
});
