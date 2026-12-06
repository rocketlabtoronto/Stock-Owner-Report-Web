/* eslint-disable react/prop-types -- The grid mock exposes the column definitions. */
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import ProRataTable from "./ProRataTable";

let mockGridProps;
jest.mock("ag-grid-react", () => ({
  AgGridReact: (props) => {
    mockGridProps = props;
    return null;
  },
}));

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
  expect(equity.minWidth).toBeGreaterThanOrEqual(total.length * 12 + 30);
  expect(mockGridProps.columnDefs.find((column) => column.colId === "actions").pinned).toBe("right");
});
