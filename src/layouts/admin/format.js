export const EMPTY = "—";

// Dates are shown as UTC calendar days so the panel reads the same wherever the admin is.
export function formatDate(value) {
  const time = Date.parse(value ?? "");
  return Number.isNaN(time) ? EMPTY : new Date(time).toISOString().slice(0, 10);
}

export function pluralize(count, noun) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

export function describeSubscription(subscription) {
  const { status, interval, lastPaymentAt, expiresAt, accessCodeExpiresAt } = subscription || {};
  switch (status) {
    case "paid":
      return {
        label: interval ? `Paid (${interval})` : "Paid",
        detail: expiresAt ? `Paid through ${formatDate(expiresAt)}` : `Last payment ${formatDate(lastPaymentAt)}`,
        color: "success",
      };
    case "free_code":
      return { label: "Free code", detail: `Until ${formatDate(accessCodeExpiresAt)}`, color: "info" };
    case "expired":
      return { label: "Expired", detail: `Last payment ${formatDate(lastPaymentAt)}`, color: "warning" };
    default:
      return { label: "None", detail: "", color: "default" };
  }
}

export function describeWorkspace(workspace) {
  if (!workspace) return { label: "No workspace", detail: "" };
  return {
    label: String(workspace.type || "workspace").replace(/_/g, " "),
    detail: `${pluralize(workspace.accounts, "account")}, ${pluralize(workspace.holdings, "holding")}`,
  };
}
