import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material/styles";
import theme from "assets/theme";
import { CustomControllerProvider } from "context";
import { useAppStore } from "stores/store";
import { useSessionStore } from "stores/useSessionStore";
import Sidenav from "ui/Sidenav";

jest.mock("services/workspaceService", () => ({ __esModule: true, default: {} }));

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
