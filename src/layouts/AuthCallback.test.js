/* eslint-disable react/prop-types -- Component mocks only forward test content. */
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import workspaceService from "services/workspaceService";
import AuthCallback from "./AuthCallback";

jest.mock("services/workspaceService", () => ({
  __esModule: true,
  default: { getSession: jest.fn(), resolveWorkspace: jest.fn(), getWorkspaceHoldings: jest.fn() },
  applyWorkspaceAccountsToStore: jest.fn(),
  getWorkspaceAccountsRevision: jest.fn(() => 0),
}));
jest.mock("./brokeragesAndAccounts/workspace/CreateWorkspaceModal", () => () => (
  <div>choose a workspace</div>
));

function Checkout() {
  const { state } = useLocation();
  return <div>{state?.resumeRedemption ? "resume redemption" : "checkout"}</div>;
}

const renderCallback = () =>
  render(
    <MemoryRouter
      initialEntries={["/auth/callback"]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <Routes>
        <Route path="/auth/callback" element={<AuthCallback />} />
        <Route path="/billing" element={<Checkout />} />
      </Routes>
    </MemoryRouter>
  );

beforeEach(() => {
  sessionStorage.clear();
  workspaceService.getSession.mockResolvedValue({ data: { session: { access_token: "token" } } });
  workspaceService.resolveWorkspace.mockResolvedValue({
    email: "new@example.com",
    provider: "google",
    workspace: null,
  });
});

test("sign-in started by Subscribe continues to checkout without the workspace step", async () => {
  sessionStorage.setItem("sor_pending_workspace_action", "subscribe");
  renderCallback();
  expect(await screen.findByText("checkout")).toBeTruthy();
  expect(screen.queryByText("choose a workspace")).toBeNull();
});

test("any other new account still chooses its workspace", async () => {
  renderCallback();
  expect(await screen.findByText("choose a workspace")).toBeTruthy();
});

test("code redemption returns to billing without requiring a workspace first", async () => {
  sessionStorage.setItem("sor_pending_workspace_action", "redeem");
  renderCallback();
  expect(await screen.findByText("resume redemption")).toBeTruthy();
  expect(screen.queryByText("choose a workspace")).toBeNull();
});
