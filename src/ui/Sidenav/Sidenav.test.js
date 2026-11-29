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
