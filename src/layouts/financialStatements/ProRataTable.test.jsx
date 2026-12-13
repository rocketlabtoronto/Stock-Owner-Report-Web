/* eslint-disable react/prop-types -- The grid mock exposes the column definitions. */
import { act, fireEvent, render, screen } from "@testing-library/react";
import supabaseService from "services/supabaseService";
import { MemoryRouter } from "react-router-dom";
import ProRataTable from "./ProRataTable";
import { balanceSheet, incomeStatement } from "./reports";

let mockGridProps;
jest.mock("ag-grid-react", () => ({
  AgGridReact: (props) => {
    mockGridProps = props;
    return null;
  },
}));

beforeEach(() => {
  jest.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    measureText: (text) => ({ width: text.length * 6 }),
  });
});

afterEach(() => jest.restoreAllMocks());

test.each([
  [incomeStatement, "Net Income", "NetIncome", "Net Income", "brokerage_connection"],
  [balanceSheet, "Ownership Share", "SharesOutstanding", "Total Shares Outstanding", "excel_upload"],
  [balanceSheet, "Cash & Equivalents", "CashAndEquivalents", "Cash & Equivalents", "excel_upload"],
])("loads company history on eligible $title cell activation only", async (report, field, tag, title, source) => {
  const read = jest.spyOn(supabaseService, "getFinancialHistory")
    .mockRejectedValueOnce(new Error("offline")).mockResolvedValue([]);
  const row = { Company: "NVIDIA (NVDA)", Currency: "USD", Assets: "$1", [field]: field === "Ownership Share" ? "~ 1 in 100 shares" : "$0",
    __holding: { ticker: "NVDA", dataExchange: "US", id: "1", source } };
  const rows = Array(6).fill(row);
  render(<ProRataTable loading={false} data={{ columns: report.columns, rows }} editable paywall={{ enabled: true }} />);
  const column = mockGridProps.columnDefs.find((col) => col.field === field);
  const params = { node: { rowIndex: 0 }, data: row, value: row[field] };
  for (const blocked of [{ node: { rowPinned: "bottom" } }, { node: { rowIndex: 5 } }, { value: "N/A" }]) {
    act(() => column.onCellClicked({ ...params, ...blocked }));
  }
  expect(read).not.toHaveBeenCalled();
  expect(mockGridProps.columnDefs.find((col) => col.field === "Shares Owned").onCellClicked).toBeUndefined();
  expect(column.cellClassRules["sor-history-cell"](params)).toBe(true);
  act(() => column.onCellClicked(params));
  const dialog = screen.getByRole("dialog", { name: title });
  expect(dialog.textContent).toContain("NVIDIA (NVDA)");
  expect(read.mock.calls[0][0]).toEqual({ ticker: "NVDA", exchange: "US", tag,
    periodType: ["Assets", "Liabilities", "Equity", "CashAndEquivalents"].includes(tag) ? "all" : "annual" });
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
  await screen.findByText(`No ${tag === "CashAndEquivalents" ? "snapshot" : "annual"} values are available for this metric.`);
  fireEvent.keyDown(dialog, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("source warnings are visible beside the company and in the affected amount tooltip", () => {
  const warning = "SimFin reported a failed value check. These figures may be inconsistent.";
  const rows = [{ Company: "Procter & Gamble (PG)", Currency: "USD", Assets: "$1",
    __qualityWarnings: { Assets: [warning] }, __holding: { ticker: "PG", dataExchange: "US" } }];
  render(<ProRataTable loading={false} data={{ columns: balanceSheet.columns, rows }} />);
  const company = mockGridProps.columnDefs.find(({ field }) => field === "Company");
  const { cellRenderer: CompanyCell } = company;
  render(<CompanyCell value={rows[0].Company} data={rows[0]} node={{}} />);
  expect(screen.getByText("Source warning")).toBeTruthy();
  const assets = mockGridProps.columnDefs.find(({ field }) => field === "Assets");
  expect(assets.tooltipValueGetter({ value: "$1", data: rows[0], node: {} })).toContain(warning);
});

test("history period selection refetches quarterly flow values separately from annual values", async () => {
  const read = jest.spyOn(supabaseService, "getFinancialHistory").mockResolvedValue([]);
  const row = { Company: "PG", Currency: "USD", Revenue: "$1",
    __holding: { ticker: "PG", dataExchange: "US" } };
  render(<ProRataTable loading={false} data={{ columns: incomeStatement.columns, rows: [row] }} />);
  const revenue = mockGridProps.columnDefs.find(({ field }) => field === "Revenue");
  act(() => revenue.onCellClicked({ data: row, value: row.Revenue, node: { rowIndex: 0 } }));
  await screen.findByText("No annual values are available for this metric.");
  fireEvent.mouseDown(screen.getByLabelText("Reporting period"));
  fireEvent.click(screen.getByRole("option", { name: "Quarterly" }));
  await screen.findByText("No quarterly values are available for this metric.");
  expect(read.mock.calls.map(([filter]) => filter.periodType)).toEqual(["annual", "quarterly"]);
});

test("money columns reserve space for holdings and currency totals beside pinned actions", () => {
  const columns = [{ name: "Company" }, { name: "Currency" }, { name: "Equity" }];
  const rows = [
    { Company: "First", Currency: "CAD", Equity: "CA$999,999,999", __holding: { id: "1", source: "excel_upload" } },
    { Company: "Second", Currency: "CAD", Equity: "CA$999,999,999", __holding: { id: "2", source: "excel_upload" } },
  ];
  render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><ProRataTable loading={false} data={{ columns, rows }} editable onSaveQuantity={jest.fn()} /></MemoryRouter>);
  const equity = mockGridProps.columnDefs.find((column) => column.field === "Equity");
  const total = mockGridProps.pinnedBottomRowData[0].Equity;
  expect(total).toBe("CA$1,999,999,998");
  expect(equity.minWidth).toBeGreaterThanOrEqual(total.length * 6 + 16);
  expect(mockGridProps.columnDefs.find((column) => column.colId === "actions").pinned).toBe("right");
});

test.each([
  [6, true, true],
  [5, true, false],
  [6, false, false],
])("blurs pinned totals only when holdings are blurred (%i holdings, paywall %s)", (count, enabled, blurred) => {
  const columns = [{ name: "Company" }, { name: "Currency" }, { name: "Equity" }];
  const rows = Array.from({ length: count }, (_, index) => ({
    Company: `Company ${index + 1}`,
    Currency: index % 2 ? "CAD" : "USD",
    Equity: index % 2 ? "CA$10" : "$10",
  }));
  render(<ProRataTable loading={false} data={{ columns, rows }} paywall={{ enabled, signedIn: true }} />);

  const isBlurred = mockGridProps.rowClassRules["sor-row-preview-blurred"];
  expect(isBlurred({ node: { rowIndex: 4 } })).toBe(false);
  expect(isBlurred({ node: { rowIndex: count - 1 } })).toBe(blurred);

  const equity = mockGridProps.columnDefs.find((column) => column.field === "Equity");
  expect(mockGridProps.pinnedBottomRowData).toHaveLength(2);
  mockGridProps.pinnedBottomRowData.forEach((total, rowIndex) => {
    const node = { rowPinned: "bottom", rowIndex };
    expect(isBlurred({ node })).toBe(blurred);
    expect(equity.tooltipValueGetter({ node, value: total.Equity })).toBe(blurred ? "" : total.Equity);
  });
});

test("remeasures the wider font weight after fonts load", () => {
  const descriptor = Object.getOwnPropertyDescriptor(document, "fonts");
  const fonts = new EventTarget();
  fonts.ready = new Promise(() => {});
  Object.defineProperty(document, "fonts", { configurable: true, value: fonts });
  let characterWidth = 6;
  HTMLCanvasElement.prototype.getContext.mockReturnValue({
    measureText(text) {
      return { width: text.length * (this.font.startsWith("400") ? characterWidth : 1) };
    },
  });
  const columns = [{ name: "Company" }, { name: "Currency" }, { name: "Equity" }];
  const rows = [{ Company: "Company (TEST)", Currency: "CAD", Equity: "CA$999,999,999" }];
  const view = render(<MemoryRouter><ProRataTable loading={false} data={{ columns, rows }} /></MemoryRouter>);
  const firstWidth = mockGridProps.columnDefs.find((column) => column.field === "Equity").minWidth;
  characterWidth = 10;
  act(() => fonts.dispatchEvent(new Event("loadingdone")));
  expect(mockGridProps.columnDefs.find((column) => column.field === "Equity").minWidth).toBeGreaterThan(firstWidth);
  view.unmount();
  if (descriptor) Object.defineProperty(document, "fonts", descriptor);
  else delete document.fonts;
});

test.each([balanceSheet, incomeStatement])("keeps ordinary $title columns compact while reserving total widths", (report) => {
  const amounts = Object.fromEntries(report.columns.slice(4).map(({ name }) => [name, "$200,000,000"]));
  const rows = [
    { Company: "Company (TEST)", "Shares Owned": "10", "Ownership Share": "~ 1 in 71,200,000 shares", Currency: "USD", ...amounts, __holding: { id: "1", source: "excel_upload" } },
    { Company: "Another (TEST)", "Shares Owned": "10", "Ownership Share": "~ 1 in 71,200,000 shares", Currency: "USD", ...amounts, __holding: { id: "2", source: "excel_upload" } },
  ];
  render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><ProRataTable loading={false} data={{ columns: report.columns, rows }} editable onSaveQuantity={jest.fn()} /></MemoryRouter>);
  const minimumTotal = mockGridProps.columnDefs.reduce((sum, column) => sum + column.minWidth, 0);
  expect(minimumTotal).toBeLessThanOrEqual(960);
  expect(mockGridProps.defaultColDef.wrapHeaderText).toBe(true);
});

test("keeps the ticker separate from a potentially ellipsized company name", () => {
  const columns = [{ name: "Company" }, { name: "Currency" }, { name: "Equity" }];
  const rows = [{ Company: "A Very Long Company Name (AXP)", Currency: "USD", Equity: "$1" }];
  render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><ProRataTable loading={false} data={{ columns, rows }} /></MemoryRouter>);
  const { cellRenderer: CompanyCell } = mockGridProps.columnDefs.find((column) => column.field === "Company");
  render(<CompanyCell value={rows[0].Company} node={{ rowPinned: false }} data={rows[0]} />);
  expect(screen.getByText("(AXP)")).toBeTruthy();
  expect(screen.getByText("A Very Long Company Name")).toBeTruthy();
});
