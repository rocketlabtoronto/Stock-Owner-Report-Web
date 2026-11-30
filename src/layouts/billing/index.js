import { createElement, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CircularProgress from "@mui/material/CircularProgress";
import Typography from "@mui/material/Typography";
import DashboardLayout from "ui/LayoutContainers/DashboardLayout";
import DashboardNavbar from "ui/Navbars/DashboardNavbar";

import CustomBox from "components/CustomBox";
import CustomTypography from "components/CustomTypography";
import SignInModal from "layouts/brokeragesAndAccounts/workspace/SignInModal";
import { SUBSCRIBE_ACTION } from "layouts/brokeragesAndAccounts/workspace/workspaceActions";
import { refreshSubscription, useAccount, useSubscription } from "stores/useSessionStore";

// Stripe confirms a payment to our webhook separately from sending the customer back here, so
// the subscription can take a few seconds to appear.
const ACTIVATION_POLL_MS = 3000;
const ACTIVATION_POLLS = 20;

const bodyText = { fontSize: 14, lineHeight: 1.65, color: "#374151" };
const primaryButton = { mt: 2.5, textTransform: "none", fontWeight: 600 };

// Checkout. A subscription belongs to the account the user signs in with, so signed-out
// visitors sign in first and are returned here (see AuthCallback).
function Billing() {
  const pricingTableId = process.env.REACT_APP_STRIPE_PRICING_TABLE_ID;
  const publishableKey = process.env.REACT_APP_STRIPE_PUBLISHABLE_KEY;
  const location = useLocation();
  const navigate = useNavigate();
  const account = useAccount();
  const subscription = useSubscription();
  const [signInOpen, setSignInOpen] = useState(false);
  const [activationTimedOut, setActivationTimedOut] = useState(false);

  // Stripe's Pricing Table redirects back here with ?session_id={CHECKOUT_SESSION_ID}
  // once "Confirmation page" is set to redirect to this page (see docs/architecture.md).
  const returnedFromCheckout = new URLSearchParams(location.search).get("session_id") !== null;
  const signedIn = account.status === "signedIn";
  const checking = account.status === "loading" || (signedIn && subscription.status === "loading");
  const subscribed = signedIn && subscription.status === "subscribed";
  const awaitingActivation = returnedFromCheckout && signedIn && subscription.status === "none";
  const showCheckout = signedIn && subscription.status === "none" && !returnedFromCheckout;

  useEffect(() => {
    if (!awaitingActivation || activationTimedOut) return undefined;
    let polls = 0;
    const timer = setInterval(() => {
      polls += 1;
      if (polls > ACTIVATION_POLLS) setActivationTimedOut(true);
      else refreshSubscription();
    }, ACTIVATION_POLL_MS);
    return () => clearInterval(timer);
  }, [awaitingActivation, activationTimedOut]);

  useEffect(() => {
    if (!showCheckout) return undefined;
    const script = document.createElement("script");
    script.src = "https://js.stripe.com/v3/pricing-table.js";
    script.async = true;
    document.body.appendChild(script);

    const style = document.createElement("style");
    style.innerHTML = `
      stripe-pricing-table .PricingTableSelector__Select,
      stripe-pricing-table .PricingTableSelector__Button {
        width: 100% !important;
        min-width: 0 !important;
        max-width: 100% !important;
        box-sizing: border-box;
      }
    `;
    document.head.appendChild(style);

    return () => {
      document.body.removeChild(script);
      document.head.removeChild(style);
    };
  }, [showCheckout]);

  const paidThrough = subscription.expiresAt
    ? new Date(subscription.expiresAt).toLocaleDateString(undefined, {
        year: "numeric",
        month: "long",
        day: "numeric",
      })
    : null;

  let content;
  if (checking) {
    content = (
      <CustomBox role="status" display="flex" alignItems="center" gap={1.5}>
        <CircularProgress size={18} sx={{ color: "#0d1b2a" }} />
        <Typography sx={bodyText}>Checking your account…</Typography>
      </CustomBox>
    );
  } else if (!signedIn) {
    content = (
      <>
        <Typography sx={bodyText}>
          Sign in or create your account with Google, Microsoft, or LinkedIn to subscribe. Your
          subscription is linked to the account you sign in with.
        </Typography>
        <Button variant="contained" onClick={() => setSignInOpen(true)} sx={primaryButton}>
          Sign in to subscribe
        </Button>
      </>
    );
  } else if (subscribed) {
    content = (
      <>
        <Typography sx={{ ...bodyText, fontWeight: 700, color: "#0d1b2a" }}>
          {returnedFromCheckout
            ? "Payment successful. Your subscription is active."
            : "Your subscription is active."}
        </Typography>
        <Typography sx={bodyText}>
          It is linked to {account.email}
          {paidThrough ? `, and the current period runs through ${paidThrough}` : ""}.
        </Typography>
        <Button variant="contained" onClick={() => navigate("/balanceSheet")} sx={primaryButton}>
          View your reports
        </Button>
      </>
    );
  } else if (awaitingActivation) {
    content = activationTimedOut ? (
      <>
        <Typography role="status" sx={bodyText}>
          We received your payment, but activating your subscription is taking longer than usual.
          You do not need to pay again.
        </Typography>
        <Button
          variant="contained"
          onClick={() => {
            setActivationTimedOut(false);
            refreshSubscription();
          }}
          sx={primaryButton}
        >
          Check again
        </Button>
      </>
    ) : (
      <CustomBox role="status" display="flex" alignItems="center" gap={1.5}>
        <CircularProgress size={18} sx={{ color: "#0d1b2a" }} />
        <Typography sx={bodyText}>Payment successful. Activating your subscription…</Typography>
      </CustomBox>
    );
  } else if (!pricingTableId || !publishableKey) {
    content = <Typography sx={bodyText}>Checkout is not available right now.</Typography>;
  } else {
    // The email is fixed in checkout, which is what links the payment to this account.
    content = createElement("stripe-pricing-table", {
      "data-testid": "pricing-table",
      "pricing-table-id": pricingTableId,
      "publishable-key": publishableKey,
      "customer-email": account.email,
    });
  }

  return (
    <DashboardLayout>
      <DashboardNavbar />
      <CustomBox py={1}>
        <CustomBox display="flex" justifyContent="center">
          <Card
            sx={{
              p: 3,
              backgroundColor: "#ffffff",
              overflow: "visible",
              borderRadius: 0,
              boxShadow: "none",
              border: "1px solid #d6d9de",
              borderTop: "2px solid #0d1b2a",
              maxWidth: 480,
              width: "100%",
              position: "relative",
            }}
          >
            <CustomTypography
              sx={{
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: 3,
                color: "#6b7280",
                textTransform: "uppercase",
                mb: 2,
                fontFamily: '"Inter", "Helvetica Neue", Arial, sans-serif',
              }}
            >
              Billing
            </CustomTypography>
            {content}
          </Card>
        </CustomBox>
      </CustomBox>
      {signInOpen && (
        <SignInModal open onClose={() => setSignInOpen(false)} pendingAction={SUBSCRIBE_ACTION} />
      )}
    </DashboardLayout>
  );
}

export default Billing;
