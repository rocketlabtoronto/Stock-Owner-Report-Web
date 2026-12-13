import { parseAllowedOrigins } from "../http.ts";
import { repliesCurrent } from "./graph.ts";
import { previewRun } from "./mail.ts";
import { identity, unsubscribeBase, unsubscribeOrigin, validateCopy } from "./message.ts";
import { InputError, type Context, type Group, type State } from "./types.ts";

// Keep the admin checklist and the worker's live switch on the same requirements.
// Return instructions only, never a credential or a provider response.
export function deliveryBlockers(env: Context["env"]) {
  const issues: string[] = [];
  const missing = (...names: string[]) => names.some((k) => !env("OUTREACH_" + k).trim());
  if (missing("HUBSPOT_TOKEN", "HUBSPOT_PORTAL_ID") || env("OUTREACH_CRM_WRITES") !== "true")
    issues.push("Connect HubSpot and enable CRM writes.");
  if (missing("GRAPH_TENANT_ID", "GRAPH_CLIENT_ID", "GRAPH_CLIENT_SECRET"))
    issues.push("Connect Outlook with the Microsoft Graph tenant ID, client ID and client secret.");
  if (!identity(env).ready)
    issues.push(
      missing("POSTAL_ADDRESS")
        ? "Add your business mailing address to OUTREACH_POSTAL_ADDRESS."
        : "Check the sender name, mailbox and mailing address."
    );
  const origin = unsubscribeOrigin(env);
  if (!unsubscribeBase(env) || !parseAllowedOrigins(env("ALLOWED_ORIGINS")).has(origin))
    issues.push("Configure the unsubscribe key and allow the public site origin.");
  if (env("OUTREACH_LIVE") !== "true")
    issues.push("After testing the public unsubscribe page, enable OUTREACH_LIVE on the server.");
  return issues;
}

export function launchPlan(ctx: Context, s: State, group: Group, now: Date) {
  const sch = s.schedules[group];
  const slots = s.templates[group].slice(0, sch.stages);
  const blockers = deliveryBlockers(ctx.env);
  if (!ctx.live && !blockers.length) blockers.push("Server delivery is disabled.");
  if (s.paused) blockers.push("Release Pause all when you are ready.");
  const t = now.getTime();
  if (ctx.live && !repliesCurrent(s, t))
    blockers.push("Wait for Outlook to check replies and Sent Items, then refresh.");
  if (
    s.mail.schemaErrors?.length ||
    !(s.mail.propertiesCheckedAt > t - 25 * 3600000) ||
    !s.mail.health?.syncedAt ||
    s.mail.crmBackoff > t
  )
    blockers.push("Check HubSpot properties and complete a contact sync.");
  if (!s.dailyCap) blockers.push("Set a daily mailbox cap above zero in Scheduling.");

  // Simulate only the selected group. Publication, schedule and contact records stay untouched.
  const templates = slots.map((slot) => {
    if (slot.published) return slot;
    if (slot.draft) {
      try {
        return { ...slot, published: validateCopy(slot.draft) };
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
      }
    }
    return slot;
  });
  if (templates.length !== sch.stages || templates.some((slot) => !slot.published))
    blockers.push("Complete and save every active email.");
  if (!sch.enabled && slots.some((slot) => slot.draft && slot.published))
    blockers.push("Review and publish pending edits before starting this sequence.");
  const projected = {
    ...s,
    paused: false,
    templates: { ...s.templates, [group]: templates },
    schedules: {
      ...s.schedules,
      [group]: { ...sch, enabled: true, anchor: sch.enabled ? sch.anchor : now.toISOString() },
    },
  };
  const preview = previewRun(projected, group, now);
  const contacts = Object.values(s.contacts).filter((c) => !c.archived && c.group === group);
  const selected = preview.recipients.filter((r) => !r.reason);
  const expected = selected.length;
  if (!expected) {
    if (!contacts.length) blockers.push("Add a contact to this group in HubSpot and sync.");
    else if (preview.introductions || preview.followups)
      blockers.push("Review the introduction limit and available daily capacity in Scheduling.");
    else
      blockers.push(
        "Review Contacts for verified email, matching send history and a documented outreach basis."
      );
  }
  // Compare reviewed values inside the transaction. A background sync can change the
  // database revision without changing any of the settings being approved.
  const review = JSON.stringify([
    group,
    sch.time,
    sch.hours,
    sch.timezone,
    sch.limit,
    sch.wait1,
    sch.wait2,
    sch.stages,
    s.dailyCap,
    s.fallback,
    identity(ctx.env).footer,
    slots.map((slot) => slot.version),
    preview.runs[0],
    selected.map((r) => [r.id, r.stage]),
  ]);
  return {
    review,
    blockers,
    expected,
    next: preview.runs[0],
    total: contacts.length,
    verified: contacts.filter((c) => c.verification === "verified").length,
    first: contacts.filter((c) => c.sendcount === 0).length,
    documented: contacts.filter((c) => !!c.basis && !!c.evidence?.trim()).length,
  };
}
