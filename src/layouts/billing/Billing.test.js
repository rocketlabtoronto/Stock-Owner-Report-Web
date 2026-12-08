/* eslint-disable react/prop-types -- Component mocks only forward test content. */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { redeemAccessCode, refreshSubscription } from "stores/useSessionStore";
import Billing from "./index";

let mockAccount;
let mockSubscription;
jest.mock("stores/useSessionStore", () => ({
  refreshSubscription: jest.fn(),
  redeemAccessCode: jest.fn(),
  useAccount: () => mockAccount,
  useSubscription: () => mockSubscription,
}));
jest.mock("ui/LayoutContainers/DashboardLayout", () => ({ children }) => <div>{children}</div>);
jest.mock("ui/Navbars/DashboardNavbar", () => () => null);
jest.mock("components/CustomBox", () => ({ children, role }) => <div role={role}>{children}</div>);
jest.mock("components/CustomTypography", () => ({ children }) => <span>{children}</span>);
jest.mock("layouts/brokeragesAndAccounts/workspace/SignInModal", () => ({ pendingAction }) => (
  <div role="dialog">sign in, then {pendingAction}</div>
));

const jane = { status: "signedIn", name: "Jane Doe", email: "jane.doe@example.com" };
const pricingTable = () => screen.queryByTestId("pricing-table");
const renderBilling = (path = "/billing") =>
  render(
    <MemoryRouter
      initialEntries={[path]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <Billing />
    </MemoryRouter>
  );

beforeEach(() => {
  sessionStorage.clear();
  process.env.REACT_APP_STRIPE_PRICING_TABLE_ID = "prctbl_test";
  process.env.REACT_APP_STRIPE_PUBLISHABLE_KEY = "pk_test";
  mockAccount = jane;
  mockSubscription = { status: "none" };
});

test("a signed-out visitor signs in first and is returned to checkout", () => {
  mockAccount = { status: "signedOut" };
  renderBilling();
  expect(pricingTable()).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Pay with Stripe" }));
  expect(screen.getByRole("dialog").textContent).toBe("sign in, then subscribe");
});

test("a signed-in account without a subscription checks out with its email fixed", () => {
  renderBilling();
  fireEvent.click(screen.getByRole("button", { name: "Pay with Stripe" }));
  expect(pricingTable().getAttribute("customer-email")).toBe("jane.doe@example.com");
  expect(pricingTable().getAttribute("pricing-table-id")).toBe("prctbl_test");
});

test("a visitor can correct an invalid code and resubmit without checkout", async () => {
  redeemAccessCode.mockRejectedValueOnce(new Error("That access code is not valid. Please try again."))
    .mockResolvedValueOnce({ subscribed: true });
  renderBilling();
  const input = screen.getByRole("textbox", { name: "Access code" });
  fireEvent.change(input, { target: { value: "bad" } });
  fireEvent.click(screen.getByRole("button", { name: "Redeem code" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/not valid/);
  expect(input.disabled).toBe(false);
  fireEvent.change(input, { target: { value: "sample" } });
  fireEvent.click(screen.getByRole("button", { name: "Redeem code" }));
  expect(redeemAccessCode).toHaveBeenLastCalledWith("sample");
  await screen.findByRole("button", { name: "Redeem code" });
  expect(pricingTable()).toBeNull();
});

test("signed-out redemption resumes once on return and discards the tab's pending input", async () => {
  mockAccount = { status: "signedOut" };
  const { unmount } = renderBilling();
  fireEvent.change(screen.getByLabelText("Access code"), { target: { value: "sample" } });
  fireEvent.click(screen.getByRole("button", { name: "Redeem code" }));
  expect((await screen.findByRole("dialog")).textContent).toBe("sign in, then redeem");
  expect(redeemAccessCode).not.toHaveBeenCalled();
  unmount();
  mockAccount = jane;
  redeemAccessCode.mockResolvedValue({ subscribed: true });
  renderBilling({ pathname: "/billing", state: { resumeRedemption: true } });
  expect(redeemAccessCode).toHaveBeenCalledTimes(1);
  expect(redeemAccessCode).toHaveBeenCalledWith("sample");
  expect(sessionStorage.getItem("sor_pending_access_code")).toBeNull();
  await screen.findByRole("button", { name: "Redeem code" });
});

test("a code grant shows the Toronto inclusive end date without claiming payment", () => {
  mockSubscription = { status: "subscribed", expiresAt: "2028-01-01T05:00:00Z", accessCodeExpiresAt: "2028-01-01T05:00:00Z" };
  renderBilling();
  expect(screen.getByRole("status").textContent).toBe("Free access activated through December 31, 2027");
  expect(pricingTable()).toBeNull();
});

test("a subscribed account sees its subscription instead of a second checkout", () => {
  mockSubscription = { status: "subscribed", expiresAt: "2027-01-15T12:00:00.000Z" };
  renderBilling();
  expect(screen.getByText("Your subscription is active.")).toBeTruthy();
  expect(screen.getByText(/linked to jane\.doe@example\.com/)).toBeTruthy();
  expect(pricingTable()).toBeNull();
});

test("after paying, it waits for the subscription instead of offering checkout again", () => {
  jest.useFakeTimers();
  renderBilling("/billing?session_id=cs_test");
  expect(screen.getByRole("status").textContent).toContain("Activating your subscription");
  expect(pricingTable()).toBeNull();

  act(() => jest.advanceTimersByTime(3000));
  expect(refreshSubscription).toHaveBeenCalledTimes(1);
  jest.useRealTimers();
});
