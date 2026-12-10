/* eslint-disable react/prop-types -- The grid mock exposes the column definitions. */
import { act, render, screen } from "@testing-library/react";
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
