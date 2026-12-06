import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import workspaceService from "services/workspaceService";
import ReviewUploadIssuesModal from "./ReviewUploadIssuesModal";

jest.mock("services/workspaceService", () => ({
  __esModule: true,
  default: {
    getReferenceData: jest.fn(),
    validatePortfolioUpload: jest.fn(),
    importPortfolio: jest.fn(),
  },
}));

const row = (rowNumber, ticker, exchange, issues = []) => ({
  rowNumber, ticker, quantity: 10, accountName: "Personal RRSP",
  financialInstitution: { code: "td", displayName: "TD Direct Investing", raw: "TD Direct Investing" },
  exchange: { code: exchange, displayName: exchange, raw: exchange },
  issues,
});

const renderReview = (rows) => render(
  <ReviewUploadIssuesModal
    open
    workspace={{ id: "workspace-1" }}
    validation={{ rows }}
    onClose={jest.fn()}
    onImported={jest.fn()}
  />
);

beforeEach(() => {
  jest.clearAllMocks();
  workspaceService.getReferenceData.mockResolvedValue({
    institutions: [{ code: "td", display_name: "TD Direct Investing" }, { code: "q", display_name: "Questrade" }],
    exchanges: [{ code: "NYSE", display_name: "NYSE" }, { code: "TSX", display_name: "TSX" }],
  });
});

test("editing keeps account name read-only and exposes usable institution and exchange dropdowns", async () => {
  renderReview([row(46, "SO", "NYSE", ["ticker_invalid"])]);
  await act(async () => { await Promise.resolve(); });
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  expect(screen.getByText("Personal RRSP").tagName).toBe("TD");
  expect(screen.queryByDisplayValue("Personal RRSP")).toBeNull();
  const institution = await screen.findByRole("combobox", { name: "Financial Institution" });
  expect(screen.getByRole("combobox", { name: "Exchange" })).toBeTruthy();
  fireEvent.mouseDown(institution);
  fireEvent.click(await screen.findByRole("option", { name: "Questrade" }));
  workspaceService.validatePortfolioUpload.mockResolvedValue({ rows: [row(46, "SO", "NYSE")] });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(workspaceService.validatePortfolioUpload).toHaveBeenCalledWith(
    "workspace-1",
    [expect.objectContaining({ rowNumber: 46, accountName: "Personal RRSP", financialInstitution: "Questrade" })]
  ));
});

test("deleting an issue row imports only remaining rows and prevents importing an empty list", async () => {
  workspaceService.importPortfolio.mockResolvedValue({ accounts: [] });
  renderReview([row(2, "AXP", "NYSE"), row(46, "SO", "NYSE", ["ticker_invalid"])]);
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByRole("button", { name: "Import Portfolio" }).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Delete row 46" }));
  expect(screen.queryByText("SO")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Import Portfolio" }));
  await waitFor(() => expect(workspaceService.importPortfolio).toHaveBeenCalledWith(
    "workspace-1",
    [expect.objectContaining({ ticker: "AXP" })]
  ));
  await waitFor(() => expect(screen.getByRole("button", { name: "Delete row 2" }).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Delete row 2" }));
  expect(screen.getByRole("button", { name: "Import Portfolio" }).disabled).toBe(true);
  expect(screen.getByText(/No rows remain/)).toBeTruthy();
});

test("deleting a different exchange clears stale exchange mismatch issues", async () => {
  renderReview([row(2, "AXP", "NYSE"), row(3, "RY", "TSX", ["exchange_mismatch"])]);
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByText(/This row's exchange differs/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Delete row 2" }));
  expect(screen.queryByText(/This row's exchange differs/)).toBeNull();
  expect(within(screen.getByRole("row", { name: /RY/ })).getByText("TSX")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Import Portfolio" }).disabled).toBe(false);
});
