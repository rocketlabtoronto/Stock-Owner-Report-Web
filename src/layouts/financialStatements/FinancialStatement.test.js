/* eslint-disable react/prop-types -- Component mocks only forward test content. */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import {
  exportFinancialReportToHtml,
  exportFinancialReportToPdf,
  exportFinancialReportToWord,
} from "services/pdfExportService";
import FinancialStatement from "./FinancialStatement";
import ProRataTable from "./ProRataTable";
import { balanceSheet, incomeStatement } from "./reports";

let mockAccount;
let mockSubscription;
let mockStatement;
const mockNavigate = jest.fn();
jest.mock("./useFinancialStatement", () => () => mockStatement);
jest.mock("react-router-dom", () => ({ useNavigate: () => mockNavigate }));
jest.mock("stores/useSessionStore", () => ({
  useAccount: () => mockAccount,
  useSubscription: () => mockSubscription,
}));
jest.mock("layouts/brokeragesAndAccounts/workspace/SignInModal", () => ({ pendingAction }) => (
  <div role="dialog">sign in, then {pendingAction || "stay"}</div>
));
jest.mock("services/pdfExportService", () => ({
  exportFinancialReportToHtml: jest.fn(),
  exportFinancialReportToPdf: jest.fn(),
  exportFinancialReportToWord: jest.fn(),
}));
jest.mock("./ProRataTable", () => jest.fn(() => null));
jest.mock("ui/LayoutContainers/DashboardLayout", () => ({ children }) => <div>{children}</div>);
jest.mock("ui/Navbars/DashboardNavbar", () => () => null);
jest.mock("components/CustomBox", () => ({ children }) => <div>{children}</div>);
jest.mock("components/CustomTypography", () => ({ children }) => <span>{children}</span>);
jest.mock("@mui/material", () => ({
  ...jest.requireActual("@mui/material"),
  Menu: ({ open, children }) => (open ? <div role="menu">{children}</div> : null),
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockAccount = { status: "signedOut" };
  mockSubscription = { status: "none" };
  const selectedAccount = {
    id: "Broker - 123",
    brokerageName: "Broker",
    accountNumber: "123",
    logo: "/logo.png",
    isAvailable: true,
    holdings: Array.from({ length: 6 }, (_, index) => ({ Symbol: `TEST${index}`, Quantity: "1" })),
  };
  mockStatement = {
    loading: false,
    aggregatedData: {
      columns: balanceSheet.columns,
      rows: [{ Company: "TEST (TEST)", Assets: "$20" }],
    },
    allAccountsWithLogos: [selectedAccount],
    selectedAccount,
    selectAccount: jest.fn(),
  };
});

test("keeps the report explanation collapsed until requested and lets the reader hide it again", () => {
  render(<FinancialStatement report={balanceSheet} />);
  const toggle = screen.getByRole("button", { name: "About this report", expanded: false });
  expect(screen.queryByRole("region", { name: "About this report" })).toBeNull();
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  const panel = screen.getByRole("region", { name: "About this report" });
  expect(panel.id).toBe(toggle.getAttribute("aria-controls"));
  expect(panel.textContent).toBe(balanceSheet.explanation);
  fireEvent.click(toggle);
  expect(screen.queryByRole("region", { name: "About this report" })).toBeNull();
});

test.each([
  [balanceSheet, "Word", exportFinancialReportToWord],
  [balanceSheet, "HTML", exportFinancialReportToHtml],
  [balanceSheet, "PDF", exportFinancialReportToPdf],
  [incomeStatement, "Word", exportFinancialReportToWord],
  [incomeStatement, "HTML", exportFinancialReportToHtml],
  [incomeStatement, "PDF", exportFinancialReportToPdf],
])("exports the report payload through the selected format", (report, format, exporter) => {
  mockStatement.aggregatedData.columns = report.columns;
  render(<FinancialStatement report={report} />);
  fireEvent.click(screen.getByRole("button", { name: "Export" }));
  fireEvent.click(screen.getByText(`Export to ${format}`));
  expect(exporter).toHaveBeenCalledWith({
    title: report.title,
    subtitle: report.subtitle,
    accountLabel: "Broker #123",
    ...mockStatement.aggregatedData,
  });
  expect(screen.queryByRole("menu")).toBeNull();
});

test("the preview banner follows the selected account's holding count, not the share quantities", () => {
  const first = mockStatement.selectedAccount;
  const second = { ...first, id: "Broker - 456", holdings: Array(5).fill({ Quantity: "100000" }) };
  const { rerender } = render(<FinancialStatement report={balanceSheet} />);
  expect(ProRataTable.mock.lastCall[0].paywall.enabled).toBe(true);
  mockStatement.selectedAccount = second;
  rerender(<FinancialStatement report={balanceSheet} />);
  expect(ProRataTable.mock.lastCall[0].paywall.enabled).toBe(false);
  mockStatement.selectedAccount = first;
  rerender(<FinancialStatement report={balanceSheet} />);
  expect(ProRataTable.mock.lastCall[0].paywall.enabled).toBe(true);
});

test.each([0, 4, 5, 6])("shows the preview banner only above five holdings (%i)", (count) => {
  mockStatement.selectedAccount.holdings = Array(count).fill({ Quantity: "100000" });
  render(<FinancialStatement report={balanceSheet} />);
  expect(ProRataTable.mock.lastCall[0].paywall.enabled).toBe(count > 5);
});

test.each([
  ["none", true],
  ["subscribed", false],
  ["loading", false],
])("a %s subscription sets the paywall to %s", (status, enabled) => {
  mockAccount = { status: "signedIn", email: "owner@example.com" };
  mockSubscription = { status };
  render(<FinancialStatement report={balanceSheet} />);
  const tableProps = ProRataTable.mock.calls[0][0];
  expect(tableProps.data).toBe(mockStatement.aggregatedData);
  expect(tableProps.paywall).toMatchObject({ enabled, signedIn: true });
});

test("Subscribe shows the billing options before requiring sign-in", () => {
  mockAccount = { status: "signedIn", email: "owner@example.com" };
  const { unmount } = render(<FinancialStatement report={balanceSheet} />);
  act(() => ProRataTable.mock.calls[0][0].paywall.onSubscribe());
  expect(mockNavigate).toHaveBeenCalledWith("/billing");
  expect(screen.queryByRole("dialog")).toBeNull();
  unmount();
  mockNavigate.mockClear();
  ProRataTable.mockClear();

  mockAccount = { status: "signedOut" };
  render(<FinancialStatement report={balanceSheet} />);
  act(() => ProRataTable.mock.calls[0][0].paywall.onSubscribe());
  expect(mockNavigate).toHaveBeenCalledWith("/billing");
  expect(screen.queryByRole("dialog")).toBeNull();
});

test.each([true, false])("disables exports while loading or when no rows exist", (loading) => {
  mockStatement.loading = loading;
  if (!loading) mockStatement.aggregatedData.rows = [];
  render(<FinancialStatement report={balanceSheet} />);
  expect(screen.getByRole("button", { name: "Export" }).disabled).toBe(true);
});

test("account selection enables supported accounts and disables unsupported accounts", () => {
  mockStatement.allAccountsWithLogos.push({
    id: "Unsupported - 456",
    brokerageName: "Unsupported",
    accountNumber: "456",
    logo: "/logo.png",
    isAvailable: false,
    disallowedMarkets: ["LSE"],
  });
  render(<FinancialStatement report={balanceSheet} />);
  fireEvent.click(screen.getByTitle("Broker #123"));
  expect(mockStatement.selectAccount).toHaveBeenCalledWith("Broker - 123");
  const unsupported = screen.getByTitle("Unsupported #456");
  expect(unsupported.disabled).toBe(true);
  fireEvent.click(unsupported);
  expect(mockStatement.selectAccount).toHaveBeenCalledTimes(1);
});

test("the reporting period follows the figures shown, with each company's date when they differ", () => {
  mockSubscription = { status: "subscribed" };
  mockStatement.aggregatedData.rows = [
    { Company: "ALPHA (A)", __periods: { Assets: "2024-12-31", "Cash & Equivalents": "2023-12-31" } },
    { Company: "BETA (B)", __periods: { Assets: "2026-05-31" } },
    { Company: "FUND (F)" },
  ];
  const { rerender } = render(<FinancialStatement report={balanceSheet} />);
  expect(screen.getByTestId("reporting-period").textContent).toBe(
    "As of fiscal year-ends between December 31, 2023 and May 31, 2026"
  );
  fireEvent.click(screen.getByRole("button", { name: "Dates by company" }));
  const dates = within(screen.getByRole("dialog", { name: "Balance sheet date by company" }));
  expect(dates.getAllByRole("term").map((term) => term.textContent)).toEqual([
    "May 31, 2026",
    "December 31, 2024",
    "December 31, 2023",
  ]);
  expect(dates.getAllByRole("definition").map((list) => list.textContent)).toEqual([
    "BETA (B)",
    "ALPHA (A)Assets only",
    "ALPHA (A)Cash & Equivalents only",
  ]);
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

  // New figures (another account, a reload, an edited share count) restate the period.
  mockStatement.aggregatedData.rows = [{ Company: "BETA (B)", __periods: { Revenue: "2026-05-31" } }];
  rerender(<FinancialStatement report={incomeStatement} />);
  expect(screen.getByTestId("reporting-period").textContent).toBe("For the year ended May 31, 2026");
  expect(screen.queryByRole("button", { name: "Dates by company" })).toBeNull();

  mockStatement.aggregatedData.rows = [];
  rerender(<FinancialStatement report={incomeStatement} />);
  expect(screen.queryByTestId("reporting-period")).toBeNull();
});

test("the preview states the period but does not name the blurred holdings", () => {
  mockStatement.aggregatedData.rows = [
    { Company: "ALPHA (A)", __periods: { Revenue: "2024-12-31" } },
    { Company: "BETA (B)", __periods: { Revenue: "2026-05-31" } },
  ];
  render(<FinancialStatement report={incomeStatement} />);
  expect(ProRataTable.mock.lastCall[0].paywall.enabled).toBe(true);
  expect(screen.getByTestId("reporting-period").textContent).toBe(
    "For fiscal years ended between December 31, 2024 and May 31, 2026"
  );
  expect(screen.queryByRole("button", { name: "Dates by company" })).toBeNull();
});
