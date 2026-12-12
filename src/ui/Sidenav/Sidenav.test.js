import { act, fireEvent, render, screen } from "@testing-library/react";
import PropTypes from "prop-types";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import theme from "assets/theme";
import { CustomControllerProvider } from "context";
import { useAppStore } from "stores/store";
import { useSessionStore } from "stores/useSessionStore";
import Sidenav from "ui/Sidenav";
import DashboardLayout from "ui/LayoutContainers/DashboardLayout";
import DashboardNavbar from "ui/Navbars/DashboardNavbar";

jest.mock("services/workspaceService", () => ({ __esModule: true, default: {} }));
jest.mock("@mui/material/useMediaQuery");
jest.mock("ui/Navbars/DashboardNavbar/AccountControls", () => () => null);

beforeEach(() => {
  useMediaQuery.mockReturnValue(true);
});

const navigationRoutes = [
  { key: "dashboard", route: "/brokeragesAndAccounts", name: "Brokerages", icon: "account" },
  { key: "manual", route: "/manual", name: "The Owner's Manual", icon: "book" },
];

function Navigation({ children = null }) {
  return (
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <CustomControllerProvider>
        <ThemeProvider theme={theme}>
          <Sidenav routes={navigationRoutes} />
          {children}
        </ThemeProvider>
      </CustomControllerProvider>
    </MemoryRouter>
  );
}

Navigation.propTypes = { children: PropTypes.node };

test("offers Sign Out while signed in, not for accounts cached in a signed-out browser", () => {
  useAppStore.setState({ accounts: [{ Account: "Questrade - TFSA", holdings: [] }] });
  useSessionStore.setState({ isLoading: false, account: null });
  render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <CustomControllerProvider>
        <ThemeProvider theme={theme}>
          <Sidenav routes={[]} />
        </ThemeProvider>
      </CustomControllerProvider>
    </MemoryRouter>
  );
  expect(screen.queryByRole("button", { name: "Sign Out" })).toBeNull();

  act(() =>
    useSessionStore.setState({
      account: { name: "Jane Doe", email: "jane.doe@example.com", providerName: "Google" },
    })
  );
  expect(screen.getByRole("button", { name: "Sign Out" })).toBeTruthy();
});

test("signed-out report links lead to Brokerages and Accounts and restore when signed in", () => {
  useSessionStore.setState({ isLoading: false, account: null });
  const routes = [
    { key: "balanceSheet", route: "/balanceSheet", name: "Balance Sheet", icon: "account" },
    {
      key: "incomeStatement",
      route: "/incomeStatement",
      name: "Income Statement",
      icon: "receipt",
    },
  ];
  render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <CustomControllerProvider>
        <ThemeProvider theme={theme}>
          <Sidenav routes={routes} />
        </ThemeProvider>
      </CustomControllerProvider>
    </MemoryRouter>
  );
  expect(screen.getByRole("link", { name: /Balance Sheet/ }).getAttribute("href")).toBe(
    "/brokeragesAndAccounts"
  );
  expect(screen.getByRole("link", { name: /Income Statement/ }).getAttribute("href")).toBe(
    "/brokeragesAndAccounts"
  );
  act(() => useSessionStore.setState({ account: { email: "owner@example.com" } }));
  expect(screen.getByRole("link", { name: /Balance Sheet/ }).getAttribute("href")).toBe(
    "/balanceSheet"
  );
  expect(screen.getByRole("link", { name: /Income Statement/ }).getAttribute("href")).toBe(
    "/incomeStatement"
  );
});

test("the floating launcher toggles the existing navigation and Escape restores focus", async () => {
  useMediaQuery.mockReturnValue(false);
  render(<Navigation />);

  const launcher = screen.getByRole("button", { name: "Open Menu" });
  const navigation = screen.getByRole("navigation", { hidden: true });
  expect(navigation.id).toBe(launcher.getAttribute("aria-controls"));
  expect(launcher.getAttribute("aria-expanded")).toBe("false");
  expect(launcher.textContent).toBe("\u203a");
  expect(navigation.hasAttribute("inert")).toBe(true);
  expect(screen.queryByRole("navigation")).toBeNull();

  fireEvent.mouseOver(launcher);
  expect((await screen.findByRole("tooltip")).textContent).toBe("Open Menu");
  fireEvent.click(launcher);
  expect(screen.getByRole("navigation", { name: "Main navigation" })).toBe(navigation);
  expect(navigation.hasAttribute("inert")).toBe(false);
  expect(launcher.getAttribute("aria-expanded")).toBe("true");
  expect(launcher.getAttribute("aria-label")).toBe("Close Menu");
  expect(launcher.textContent).toBe("\u2039");
  expect(screen.getAllByRole("link")).toHaveLength(navigationRoutes.length);
  expect(screen.getByRole("tooltip").textContent).toBe("Close Menu");

  fireEvent.click(launcher);
  expect(navigation.getAttribute("aria-hidden")).toBe("true");
  fireEvent.click(launcher);
  const focusLauncher = jest.spyOn(launcher, "focus");
  const link = screen.getByRole("link", { name: "Brokerages" });
  link.focus();
  fireEvent.keyDown(link, { key: "Escape" });
  expect(navigation.hasAttribute("inert")).toBe(true);
  expect(focusLauncher).toHaveBeenCalled();
});

test("reopening the floating menu restores its first navigation item", () => {
  useMediaQuery.mockReturnValue(false);
  render(<Navigation />);

  const launcher = screen.getByRole("button", { name: "Open Menu" });
  fireEvent.click(launcher);
  const navigation = screen.getByRole("navigation", { name: "Main navigation" });
  navigation.scrollTop = 120;
  fireEvent.click(screen.getByRole("button", { name: "Close Menu" }));
  expect(navigation.scrollTop).toBe(120);

  fireEvent.click(screen.getByRole("button", { name: "Open Menu" }));
  expect(navigation.scrollTop).toBe(0);
  expect(screen.getByRole("link", { name: "Brokerages" })).toBeTruthy();
});

test("the open floating menu stacks above the report header", () => {
  useMediaQuery.mockReturnValue(false);
  render(
    <Navigation>
      <DashboardLayout fillPage>
        <DashboardNavbar />
      </DashboardLayout>
    </Navigation>
  );
  fireEvent.click(screen.getByRole("button", { name: "Open Menu" }));

  const zIndex = (element) => Number(getComputedStyle(element).zIndex);
  const navigation = screen.getByRole("navigation", { name: "Main navigation" });
  expect(zIndex(screen.getByRole("banner"))).toBeLessThan(zIndex(navigation));
});

test("following an existing navigation link closes the floating menu", () => {
  useMediaQuery.mockReturnValue(false);
  render(<Navigation />);
  fireEvent.click(screen.getByRole("button", { name: "Open Menu" }));
  fireEvent.click(screen.getByRole("link", { name: "The Owner's Manual" }));
  expect(screen.getByRole("button", { name: "Open Menu" }).getAttribute("aria-expanded")).toBe(
    "false"
  );
  expect(screen.queryByRole("navigation")).toBeNull();
});

test("desktop keeps permanent navigation without a launcher and resets on breakpoint changes", () => {
  const { rerender } = render(<Navigation />);
  expect(screen.getByRole("navigation", { name: "Main navigation" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Menu/ })).toBeNull();

  useMediaQuery.mockReturnValue(false);
  rerender(<Navigation />);
  expect(screen.getByRole("button", { name: "Open Menu" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Open Menu" }));

  useMediaQuery.mockReturnValue(true);
  rerender(<Navigation />);
  expect(screen.queryByRole("button", { name: /Menu/ })).toBeNull();
  expect(screen.getByRole("navigation", { name: "Main navigation" }).hasAttribute("inert")).toBe(
    false
  );
});
