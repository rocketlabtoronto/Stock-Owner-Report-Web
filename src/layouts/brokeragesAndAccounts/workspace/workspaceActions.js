const PENDING_ACTION_KEY = "sor_pending_workspace_action";

export const ACTION_TO_WORKSPACE_TYPE = {
  upload: "upload_portfolio",
  brokerage: "connect_brokerage",
};

// Subscribing starts with the same sign-in; afterwards the user continues to checkout.
export const SUBSCRIBE_ACTION = "subscribe";
export const REDEEM_ACTION = "redeem";
export const PENDING_CODE_KEY = "sor_pending_access_code";
export const CHECKOUT_PATH = "/billing";

export function setPendingWorkspaceAction(action) {
  try {
    // Sign-in started from the header has no action to resume, and must not resume an older one.
    if (action) sessionStorage.setItem(PENDING_ACTION_KEY, action);
    else sessionStorage.removeItem(PENDING_ACTION_KEY);
  } catch {
    // sessionStorage unavailable — the user simply lands on the dashboard after sign-in.
  }
}

export function takePendingWorkspaceAction() {
  try {
    const value = sessionStorage.getItem(PENDING_ACTION_KEY);
    sessionStorage.removeItem(PENDING_ACTION_KEY);
    return value;
  } catch {
    return null;
  }
}
