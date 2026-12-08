import { createElement, useCallback, useEffect, useState } from "react";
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
import { PENDING_CODE_KEY, REDEEM_ACTION, SUBSCRIBE_ACTION } from "layouts/brokeragesAndAccounts/workspace/workspaceActions";
import { refreshSubscription, useAccount, useSubscription } from "stores/useSessionStore";
import AccessCodeForm from "./AccessCodeForm";

// Stripe confirms a payment to our webhook separately from sending the customer back here, so
// the subscription can take a few seconds to appear.
const ACTIVATION_POLL_MS = 3000;
const ACTIVATION_POLLS = 20;

const bodyText = { fontSize: 14, lineHeight: 1.65, color: "#374151" };
const primaryButton = { mt: 2.5, textTransform: "none", fontWeight: 600 };
const optionButton = {
  height: 44,
  borderRadius: 0,
  fontSize: 14,
  fontWeight: 600,
  letterSpacing: 0,
  textTransform: "none",
  "&:hover": { transform: "none" },
  "&:focus-visible": { outline: "2px solid #0d1b2a", outlineOffset: 2 },
};
const payButton = {
  ...optionButton,
  backgroundColor: "#0d1b2a",
  border: "1px solid #0d1b2a",
  color: "#ffffff",
  "&:hover": { backgroundColor: "#1f3247", borderColor: "#1f3247", transform: "none" },
};
const referButton = {
  ...optionButton,
  border: "1px solid #d6d9de",
  color: "#0d1b2a",
  "&:hover": { borderColor: "#0d1b2a", backgroundColor: "#f7f7f5", transform: "none" },
};

// Payment and code redemption both return here after sign-in.
function Billing() {
  const pricingTableId = process.env.REACT_APP_STRIPE_PRICING_TABLE_ID;
  const publishableKey = process.env.REACT_APP_STRIPE_PUBLISHABLE_KEY;
  const location = useLocation();
  const navigate = useNavigate();
  const account = useAccount();
  const subscription = useSubscription();
  const [signInAction, setSignInAction] = useState(null);
  const [paySelected, setPaySelected] = useState(location.state?.showCheckout === true);
  const referralUrl = process.env.REACT_APP_REFERRAL_URL;
  const [activationTimedOut, setActivationTimedOut] = useState(false);

  // Stripe's Pricing Table redirects back here with ?session_id={CHECKOUT_SESSION_ID}
  // once "Confirmation page" is set to redirect to this page (see docs/architecture.md).
  const returnedFromCheckout = new URLSearchParams(location.search).get("session_id") !== null;
  const signedIn = account.status === "signedIn";
  const checking = account.status === "loading" || (signedIn && subscription.status === "loading");
  const subscribed = signedIn && subscription.status === "subscribed";
  const awaitingActivation = returnedFromCheckout && signedIn && subscription.status === "none";
  const showCheckout = paySelected && signedIn && subscription.status === "none" && !returnedFromCheckout;
  const hasGrant = subscribed && Boolean(subscription.accessCodeExpiresAt);
  const finishResume = useCallback(() => navigate("/billing", { replace: true }), [navigate]);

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
  } else if (subscribed) {
    content = (
      <>
        <Typography role="status" sx={{ ...bodyText, fontWeight: 700, color: "#0d1b2a" }}>
          {hasGrant ? "Free access activated through December 31, 2027" : returnedFromCheckout
            ? "Payment successful. Your subscription is active."
            : "Your subscription is active."}
        </Typography>
        <Typography sx={bodyText}>
          It is linked to {account.email}
          {!hasGrant && paidThrough ? `, and the current period runs through ${paidThrough}` : ""}.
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
  } else if (showCheckout && pricingTableId && publishableKey) {
    // The email is fixed in checkout, which is what links the payment to this account.
    content = createElement("stripe-pricing-table", {
      "data-testid": "pricing-table",
      "pricing-table-id": pricingTableId,
      "publishable-key": publishableKey,
      "customer-email": account.email,
    });
  } else {
    content = (
      <CustomBox display="flex" flexDirection="column" gap={1}>
        <Button variant="contained" fullWidth sx={payButton}
          onClick={() => signedIn ? setPaySelected(true) : setSignInAction(SUBSCRIBE_ACTION)}>
          Pay with Stripe
        </Button>
        {showCheckout && <Typography role="status" sx={bodyText}>Checkout is not available right now.</Typography>}
        {referralUrl ? (
          <Button variant="outlined" fullWidth href={referralUrl} sx={referButton}>Refer three friends</Button>
        ) : (
          <CustomBox display="flex" alignItems="center" justifyContent="space-between" flexWrap="wrap"
            sx={{ minHeight: 44, px: 2, py: 1, columnGap: 2, rowGap: 0.25, border: "1px solid #e5e7eb", backgroundColor: "#f7f7f5" }}>
            <Typography sx={{ fontSize: 14, fontWeight: 600, color: "#4b5563", whiteSpace: "nowrap" }}>Refer three friends</Typography>
            <Typography sx={{ fontSize: 12, color: "#4b5563", whiteSpace: "nowrap" }}>Currently unavailable</Typography>
          </CustomBox>
        )}
      </CustomBox>
    );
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
              component="h1"
              sx={{
                fontSize: 20,
                fontWeight: 700,
                lineHeight: 1.3,
                letterSpacing: "-0.01em",
                color: "#0d1b2a",
                mb: 2.5,
                fontFamily: '"Inter", "Helvetica Neue", Arial, sans-serif',
              }}
            >
              Subscribe
            </CustomTypography>
            {content}
            {!checking && !awaitingActivation && !showCheckout && (
              <>
                {subscribed ? (
                  <CustomBox sx={{ my: 3, borderTop: "1px solid #e5e7eb" }} />
                ) : (
                  <CustomBox display="flex" alignItems="center" gap={1.5} sx={{ my: 2.5 }} aria-hidden="true">
                    <CustomBox flex={1} sx={{ borderTop: "1px solid #e5e7eb" }} />
                    <Typography sx={{ fontSize: 12, color: "#6b7280" }}>or</Typography>
                    <CustomBox flex={1} sx={{ borderTop: "1px solid #e5e7eb" }} />
                  </CustomBox>
                )}
                <AccessCodeForm key={account.email || "guest"} signedIn={signedIn}
                  resume={location.state?.resumeRedemption === true}
                  onResume={finishResume}
                  onSignIn={() => setSignInAction(REDEEM_ACTION)} />
              </>
            )}
            {showCheckout && <Button onClick={() => setPaySelected(false)} sx={{ mt: 2, textTransform: "none" }}>Other access options</Button>}
          </Card>
        </CustomBox>
      </CustomBox>
      {signInAction && (
        <SignInModal open onClose={() => {
          setSignInAction(null);
          if (signInAction === REDEEM_ACTION) {
            try {
              sessionStorage.removeItem(PENDING_CODE_KEY);
            } catch (error) {
              console.warn("Could not clear the pending redemption from this tab:", error);
            }
          }
        }} pendingAction={signInAction} />
      )}
    </DashboardLayout>
  );
}

export default Billing;
