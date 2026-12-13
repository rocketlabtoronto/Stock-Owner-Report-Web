import type { Context, State, Group, Contact, Copy } from "./types.ts";
import { applyContact, mirror, type Mirror } from "./hubspot.ts";
import { normalize, providerBackoff } from "./mail-http.ts";

export type Entry = {
  id: string;
  stage: number;
  group: Group;
  email: string;
  version: number;
  template: Copy;
  correlation: string;
  run: string;
  at: string;
  state: "submitting" | "accepted" | "ambiguous" | "failed" | "retry";
  attempt: number;
  after?: number;
  messageId?: string;
  conversation?: string;
  final: boolean;
};

export function ledger(s: State): Entry[] {
  return Object.values(s.mail.ledger || {});
}

export function event(c: Contact, at: string, label: string) {
  (c.timeline ??= []).push({ at, event: label });
}

function enqueue(s: State, r: Entry, status: string) {
  const key = r.correlation + ":" + status;
  (s.mail.outbox ??= {})[key] ??= {
    id: r.id,
    email: r.email,
    // A reply may reference an earlier introduction after a later follow-up.
    // Never increment beyond the accepted history when handing it off.
    count: status === "reply_received_handoff" ? s.contacts[r.id].history?.length || 0 : r.stage,
    status,
    attempt: 0,
    after: 0,
  };
}

export function accept(s: State, r: Entry, at: string) {
  if (r.state === "accepted") return;
  r.at = at;
  r.state = "accepted";
  const contact = s.contacts[r.id];
  if (!contact) return;
  if (contact.dispatchHold === r.correlation) delete contact.dispatchHold;
  if (!contact.history?.some((h: Entry) => h.correlation === r.correlation)) {
    (contact.history ??= []).push({
      group: r.group,
      stage: r.stage,
      at,
      version: r.version,
      correlation: r.correlation,
      accepted: true,
    });
    event(
      contact,
      at,
      "Outlook accepted stage " + r.stage + " (v" + r.version + ") for processing"
    );
  }
  if (r.final) contact.sequenceEnded = true;
  enqueue(s, r, "sent_awaiting_reply");
}

export function applySignal(
  s: State,
  r: Entry,
  at: string,
  signal: "hold" | "unsubscribe" | "reply" | "bounce",
  detail?: string
) {
  const contact = s.contacts[r.id];
  if (!contact) return;
  if (signal === "hold") {
    contact.mailboxHold = detail || "Uncertain reply. Review the mailbox.";
    event(contact, at, contact.mailboxHold);
  } else if (signal === "reply") {
    contact.replied = true;
    event(contact, at, "Reply received, hand off to a person");
    enqueue(s, r, "reply_received_handoff");
  } else {
    (s.mail.suppressions ??= {})[r.email] = at;
    for (const other of Object.values(s.contacts))
      if (normalize(other.email) === r.email) other.suppressed = true;
    event(contact, at, signal === "bounce" ? "Permanent bounce" : "Unsubscribe received");
    if (signal === "bounce") enqueue(s, r, "bounced");
  }
}

export async function processOutbox(ctx: Context) {
  if (!ctx.writes) return;
  for (let i = 0; i < 4; i++) {
    const now = ctx.now().getTime();
    const claim = await ctx.store.tx((s) => {
      if (s.paused || s.mail.crmBackoff > now) return;
      const entries: [string, Mirror][] = Object.entries(s.mail.outbox || {});
      const found = entries.find(
        ([_key, row]) =>
          row.after <= now &&
          (row.lease ?? 0) <= now &&
          row.attempt < 6 &&
          !entries.some(([, other]) => other.id === row.id && (other.lease ?? 0) > now)
      );
      if (!found) return;
      const [key, item] = found;
      item.lease = now + 45_000;
      item.attempt++;
      return { key, item: { ...item } };
    });
    if (!claim) return;
    const { key, item } = claim;
    try {
      const update = await mirror(ctx, item);
      await ctx.store.tx((s) => {
        if (s.mail.outbox[key]?.lease !== item.lease) return;
        const c = applyContact(s, update, ctx.now().toISOString());
        delete s.mail.outbox[key];
        if (c.mirrorHold === key) delete c.mirrorHold;
        event(c, ctx.now().toISOString(), "HubSpot synchronized");
      });
    } catch (error) {
      await ctx.store.tx((s) => {
        const pending = s.mail.outbox[key];
        if (pending?.lease !== item.lease) return;
        pending.after = now + providerBackoff(item.attempt, error);
        delete pending.lease;
        s.mail.crmBackoff = pending.after;
        const c = s.contacts[item.id];
        if (c) c.mirrorHold = key;
        (s.mail.health ??= {}).hubspot =
          item.attempt >= 6 ? "CRM update needs manual review" : "CRM update retry pending";
      });
      return;
    }
  }
}
