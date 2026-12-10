/* eslint-disable react/prop-types -- Component mocks only forward test content. */
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import useWorkspaceBootstrap from "stores/useWorkspaceBootstrap";
import App from "./App";

jest.mock("context", () => ({ useCustomController: () => [{ miniSidenav: false }] }));
jest.mock("stores/useWorkspaceBootstrap", () => ({ __esModule: true, default: jest.fn() }));
jest.mock("ui/Sidenav", () => () => <nav>user navigation</nav>);
jest.mock("ui/Footer", () => () => <footer>user footer</footer>);
jest.mock("layouts/admin", () => () => <div>admin page</div>);
jest.mock("routes", () => [
  { route: "/billing", key: "billing", component: require("react").createElement("div", null, "billing page") },
]);

const renderAt = (path) =>
  render(
    <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <App />
    </MemoryRouter>
  );

beforeEach(() => {
  jest.clearAllMocks();
  // jsdom has no scrollingElement, which the app shell scrolls to the top on navigation.
  Object.defineProperty(document, "scrollingElement", { value: document.documentElement, configurable: true });
});

test("/admin renders only the admin page, without user navigation or session bootstrap", async () => {
  renderAt("/admin");
  expect(await screen.findByText("admin page")).toBeTruthy();
  expect(screen.queryByText("user navigation")).toBeNull();
  expect(screen.queryByText("user footer")).toBeNull();
  expect(useWorkspaceBootstrap).not.toHaveBeenCalled();
});

test("other paths keep the regular app shell", async () => {
  renderAt("/billing");
  expect(await screen.findByText("billing page")).toBeTruthy();
  expect(screen.getByText("user navigation")).toBeTruthy();
  expect(screen.getByText("user footer")).toBeTruthy();
  expect(screen.queryByText("admin page")).toBeNull();
  expect(useWorkspaceBootstrap).toHaveBeenCalled();
});
