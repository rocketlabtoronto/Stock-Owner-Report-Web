import type { Context, Copy, State } from "./types.ts";
import { accept, applySignal, ledger, type Entry } from "./mail-ledger.ts";
import {
  normalize,
  providerBackoff,
  ProviderError,
  request,
  responseJSON,
  validEmail,
} from "./mail-http.ts";

const graph = "https://graph.microsoft.com";
const select =
  "id,internetMessageHeaders,internetMessageId,conversationId,sentDateTime,receivedDateTime,from,toRecipients,subject,bodyPreview";
type Message = {
  id: string;
  internetMessageHeaders?: { name: string; value: string }[];
  internetMessageId?: string;
  conversationId?: string;
  sentDateTime: string;
  receivedDateTime: string;
  from?: { emailAddress: { address: string } };
  toRecipients?: { emailAddress: { address: string } }[];
  subject?: string;
  bodyPreview?: string;
};

function mailbox(ctx: Context) {
  const address = normalize(ctx.env("OUTREACH_MAILBOX"));
  if (!validEmail(address)) throw new Error("Set Outlook mailbox.");
  return graph + "/v1.0/users/" + encodeURIComponent(address);
}

export async function credentials(ctx: Context) {
  const tenant = ctx.env("OUTREACH_GRAPH_TENANT_ID");
  const client_id = ctx.env("OUTREACH_GRAPH_CLIENT_ID");
  const client_secret = ctx.env("OUTREACH_GRAPH_CLIENT_SECRET");
  if (!/^[a-z0-9.-]+$/i.test(tenant) || !client_id || !client_secret)
    throw new Error("Set Outlook credentials.");
  mailbox(ctx);
  const response = await request(
    ctx,
    "Microsoft identity",
    "https://login.microsoftonline.com/" + tenant + "/oauth2/v2.0/token",
    {
      method: "POST",
      body: new URLSearchParams({
        client_id,
        client_secret,
        scope: graph + "/.default",
        grant_type: "client_credentials",
      }),
    }
  );
  const token = (await responseJSON(response)).access_token;
  if (!token) throw new Error("Outlook authentication failed.");
  return "Bearer " + token;
}

export async function submit(ctx: Context, authorization: string, r: Entry, copy: Copy) {
  if (!ctx.live || !ctx.writes) throw new Error("Live mail disabled.");
  const response = await request(ctx, "Graph", mailbox(ctx) + "/sendMail", {
    method: "POST",
    headers: {
      authorization,
      "content-type": "application/json",
      "client-request-id": r.correlation,
    },
    body: JSON.stringify({
      message: {
        subject: copy.subject,
        body: { contentType: "Text", content: copy.body },
        toRecipients: [{ emailAddress: { address: r.email } }],
        internetMessageHeaders: [{ name: "x-sor-correlation", value: r.correlation }],
      },
    }),
  });
  if (response.status !== 202) throw new ProviderError("Graph", response);
}

function header(m: Message, key: string) {
  return m.internetMessageHeaders?.find((h) => h.name.toLowerCase() === key)?.value || "";
}

function sent(s: State, msg: Message) {
  const id = header(msg, "x-sor-correlation");
  if (!id) return;
  const r = ledger(s).find((row) => row.correlation === id);
  if (!r || normalize(msg.toRecipients?.[0]?.emailAddress?.address || "") !== r.email) return;
  if (!Number.isFinite(Date.parse(msg.sentDateTime))) return;
  r.messageId = msg.internetMessageId;
  r.conversation = msg.conversationId;
  accept(s, r, msg.sentDateTime);
}

function received(s: State, m: Message) {
  const sender = normalize(m.from?.emailAddress?.address || "");
  const history = ledger(s).filter(
    (r) =>
      ["accepted", "ambiguous", "submitting"].includes(r.state) &&
      Date.parse(r.at) <= Date.parse(m.receivedDateTime)
  );
  const references = (header(m, "in-reply-to") + " " + header(m, "references")).split(/\s+/);
  const matches = history.filter(
    (r) =>
      (r.messageId && references.includes(r.messageId)) ||
      (r.conversation && r.conversation === m.conversationId)
  );
  const text = (m.subject || "") + "\n" + (m.bodyPreview || "");
  const failed = header(m, "x-failed-recipients")
    .toLowerCase()
    .split(/[,\s]+/);
  const ndr =
    /^(postmaster|mailer-daemon|microsoftExchange[^@]*)@/i.test(sender) ||
    /delivery-status/i.test(header(m, "content-type"));
  if (ndr) {
    const addresses: string[] = text.toLowerCase().match(/[\w.+%-]+@[\w.-]+\.[a-z]{2,63}/g) || [];
    const possible = history.filter(
      (r) => matches.includes(r) || failed.includes(r.email) || addresses.includes(r.email)
    );
    const unique = new Map(possible.map((r) => [r.email, r]));
    for (const r of unique.values()) {
      const hard =
        unique.size === 1 &&
        (matches.includes(r) || failed.includes(r.email)) &&
        /\b5\.1\.[0-9]{1,3}\b/.test(text);
      applySignal(
        s,
        r,
        m.receivedDateTime,
        hard ? "bounce" : "hold",
        "Possible delivery failure. Review the mailbox."
      );
    }
    return;
  }
  const fromSender = history.filter((r) => r.email === sender);
  const r = matches.find((row) => row.email === sender) || fromSender.at(-1) || matches.at(-1);
  const firstLine = (m.bodyPreview || "").trim().split(/\r?\n/)[0].trim();
  const stop =
    /^(?:please[, ]+)?(?:unsubscribe|remove me|stop(?: (?:sending|emailing|contacting) me)?|opt out)\b/i;
  const optOut = stop.test(firstLine) || stop.test((m.subject || "").trim());
  if (!r) {
    // A queued introduction can race incoming mail with no known thread.
    // Avoid inferring a human reply from sender alone. A direct opt-out still wins.
    for (const c of Object.values(s.contacts)) {
      if (!sender || normalize(c.email) !== sender) continue;
      if (optOut) {
        (s.mail.suppressions ??= {})[sender] = m.receivedDateTime;
        c.suppressed = true;
      } else if (Date.parse(m.receivedDateTime) >= Date.parse(c.firstSeenAt)) {
        c.mailboxHold = "Incoming mail without a matching SOR thread. Review before contacting.";
      }
    }
    return;
  }
  const auto =
    !["", "no"].includes(header(m, "auto-submitted").toLowerCase()) ||
    !!header(m, "x-autoreply") ||
    /^(automatic reply|out of office|auto.?reply|vacation response)/i.test(m.subject || "");
  if (sender === r.email && optOut) applySignal(s, r, m.receivedDateTime, "unsubscribe");
  else if (!auto && sender === r.email && matches.includes(r))
    applySignal(s, r, m.receivedDateTime, "reply");
  else applySignal(s, r, m.receivedDateTime, "hold");
}

type Folder = "sentitems" | "inbox";

async function delta(ctx: Context, authorization: string, folder: Folder, cursor?: string) {
  const base = mailbox(ctx) + "/mailFolders/" + folder + "/messages/delta";
  const target = cursor || base + "?$select=" + select + "&changeType=created";
  // Never send an OAuth token to a host supplied by a persisted cursor.
  if (new URL(target).origin !== graph) throw new Error("Invalid mailbox cursor.");
  const response = await request(ctx, "Graph", target, {
    headers: { authorization, Prefer: "odata.maxpagesize=50" },
  });
  const page = await responseJSON(response);
  const next = page["@odata.nextLink"] || page["@odata.deltaLink"];
  if (!next || !Array.isArray(page.value)) throw new Error("Unreadable mailbox page.");
  const at = ctx.now();
  return await ctx.store.tx((s) => {
    const m = s.mail;
    if (cursor !== m[folder + "Cursor"]) return false;
    const seen: string[] = (m.seen ??= []);
    for (const message of page.value as Message[]) {
      if ("@removed" in message || !message.id || seen.includes(message.id)) continue;
      if (folder === "sentitems") sent(s, message);
      else received(s, message);
      seen.push(message.id);
    }
    m.seen = seen.slice(-300);
    m[folder + "Cursor"] = next;
    const finished = !!page["@odata.deltaLink"];
    m[folder + "Synced"] = finished ? at.getTime() : 0;
    if (folder === "inbox" && finished) {
      m.graphFailures = 0;
      (m.health ??= {}).outlook = "Connected";
      m.health.repliesAt = at.toISOString();
      for (const r of ledger(s)) {
        if (r.state === "submitting" && Date.parse(r.at) < at.getTime() - 120_000)
          r.state = "ambiguous";
      }
    } else if (!finished) (m.health ??= {}).outlook = "Syncing mailbox. Sending held.";
    return finished;
  });
}

export function repliesCurrent(s: State, now: number) {
  return (
    s.mail.sentitemsSynced > now - 120_000 &&
    s.mail.inboxSynced > now - 120_000 &&
    !(s.mail.graphBackoff > now)
  );
}

export async function syncInbox(ctx: Context, authorization?: string) {
  const s = await ctx.store.read();
  const now = ctx.now().getTime();
  if (((!ctx.live || s.paused) && !ledger(s).length) || s.mail.graphBackoff > now) return false;
  let folder: Folder = "sentitems";
  try {
    const auth = authorization || (await credentials(ctx));
    if (authorization || (await delta(ctx, auth, folder, s.mail.sentitemsCursor))) {
      folder = "inbox";
      return await delta(ctx, auth, folder, s.mail.inboxCursor);
    }
  } catch (error) {
    await ctx.store.tx((state) => {
      const m = state.mail;
      m.inboxSynced = 0;
      if (error instanceof ProviderError && error.status === 410) delete m[folder + "Cursor"];
      m.graphFailures = (m.graphFailures || 0) + 1;
      m.graphBackoff = now + providerBackoff(m.graphFailures, error);
      (m.health ??= {}).outlook = "Reply check failed. Verify credentials and mailbox permissions.";
    });
  }
  return false;
}
