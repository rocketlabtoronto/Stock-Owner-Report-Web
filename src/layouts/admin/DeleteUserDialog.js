import { useState } from "react";
import PropTypes from "prop-types";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Typography from "@mui/material/Typography";
import Field from "./Field";
import { EMPTY, describeSubscription, describeWorkspace, formatDate, pluralize } from "./format";

const sameEmail = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

function Detail({ label, value }) {
  return (
    <Box sx={{ display: "flex", gap: 1, py: 0.25 }}>
      <Typography variant="body2" color="text.secondary" sx={{ minWidth: 110 }}>
        {label}
      </Typography>
      <Typography variant="body2" sx={{ wordBreak: "break-all" }}>
        {value || EMPTY}
      </Typography>
    </Box>
  );
}

Detail.propTypes = { label: PropTypes.string.isRequired, value: PropTypes.node };

export default function DeleteUserDialog({ user, onCancel, onConfirm }) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const subscription = describeSubscription(user.subscription);
  const workspace = describeWorkspace(user.workspace);
  const isPaid = user.subscription?.status === "paid";
  const hasStripeRecord = Boolean(user.subscription?.stripeCustomerId);
  const confirmed = sameEmail(typed, user.email);

  const confirm = async () => {
    setBusy(true);
    setError("");
    try {
      await onConfirm(user, typed.trim());
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={busy ? undefined : onCancel} fullWidth maxWidth="sm" aria-labelledby="delete-user-title">
      <DialogTitle id="delete-user-title">Delete this user permanently?</DialogTitle>
      <DialogContent dividers>
        <Box sx={{ mb: 2 }}>
          <Detail label="Email" value={<strong>{user.email}</strong>} />
          <Detail label="Name" value={user.name} />
          <Detail label="User ID" value={user.id} />
          <Detail label="Sign-in" value={user.provider} />
          <Detail label="Registered" value={formatDate(user.createdAt)} />
          <Detail label="Workspace" value={user.workspace ? `${workspace.label} (${workspace.detail})` : workspace.label} />
          <Detail label="Subscription" value={subscription.detail ? `${subscription.label}, ${subscription.detail}` : subscription.label} />
        </Box>

        {isPaid && (
          <Alert severity="error" sx={{ mb: 2 }}>
            <strong>This user has an active paid subscription.</strong> Deleting the account does not cancel or refund
            it in Stripe, so they will keep being charged until you cancel it there.
          </Alert>
        )}
        {!isPaid && hasStripeRecord && (
          <Alert severity="info" sx={{ mb: 2 }}>
            This user has a Stripe customer record. It is not removed by this action.
          </Alert>
        )}

        <Typography variant="subtitle2">Will be permanently deleted</Typography>
        <Box component="ul" sx={{ mt: 0.5, mb: 2, pl: 3 }} aria-label="Data that will be deleted">
          <li>The sign-in account, so they can no longer sign in with it</li>
          <li>Their profile, including subscription and access-code records</li>
          <li>
            {user.workspace
              ? `Their workspace with ${pluralize(user.workspace.accounts, "portfolio account")} and ${pluralize(
                  user.workspace.holdings,
                  "holding"
                )}`
              : "No workspace or portfolio data exists for this user"}
          </li>
          <li>Any pending password-reset tokens</li>
          <li>
            Data cached in the browsers they signed in on, the next time the site is open there
          </li>
        </Box>

        <Typography variant="subtitle2">Will not be deleted</Typography>
        <Box component="ul" sx={{ mt: 0.5, mb: 2, pl: 3 }} aria-label="Data that will be kept">
          <li>Their Stripe customer, subscription and payment history</li>
          <li>Brokerage connections held by SnapTrade</li>
        </Box>

        <Typography variant="body2" sx={{ mb: 1 }}>
          This cannot be undone. Type <strong>{user.email}</strong> to confirm.
        </Typography>
        <Field
          id="admin-confirm-email"
          label="Type the user's email to confirm"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          disabled={busy}
          autoComplete="off"
          autoFocus
        />
        {error && (
          <Alert severity="error" sx={{ mt: 2 }}>
            {error}
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={confirm}
          disabled={!confirmed || busy}
          sx={{
            backgroundColor: "#b91c1c",
            borderColor: "#b91c1c",
            color: "#fff",
            "&:hover": { backgroundColor: "#991b1b", borderColor: "#991b1b" },
          }}
        >
          {busy ? "Deleting…" : "Delete user permanently"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

DeleteUserDialog.propTypes = {
  user: PropTypes.shape({
    id: PropTypes.string.isRequired,
    email: PropTypes.string.isRequired,
    name: PropTypes.string,
    provider: PropTypes.string,
    createdAt: PropTypes.string,
    subscription: PropTypes.shape({ status: PropTypes.string, stripeCustomerId: PropTypes.string }),
    workspace: PropTypes.shape({
      type: PropTypes.string,
      accounts: PropTypes.number,
      holdings: PropTypes.number,
    }),
  }).isRequired,
  onCancel: PropTypes.func.isRequired,
  onConfirm: PropTypes.func.isRequired,
};
