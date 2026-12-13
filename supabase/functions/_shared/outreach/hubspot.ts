import { InputError, type Contact, type Context, type State } from "./types.ts";
import { normalize, providerBackoff, request, responseJSON, validEmail } from "./mail-http.ts";

const enums: Record<string, string[]> = {
  sor_outreach_group: ["talks", "ria", "investors", "out_of_scope"],
  sor_outreach_status: ["sent_awaiting_reply", "reply_received_handoff", "not_a_fit"],
  sor_contact_verification: ["verified", "unverified", "bounced"],
  sor_outreach_priority: ["high", "medium", "low"],
};
const bounceReasons = ["hs_email_hard_bounce_reason_enum", "hs_email_hard_bounce_reason"];
const basic = [
  "firstname",
  "lastname",
  "email",
  "company",
  "jobtitle",
  "sendcount",
  "hs_email_optout",
  "hs_sequences_is_enrolled",
  "sor_introduction_source",
  "sor_prospect_research",
  "personalized_sor_pitch",
  ...Object.keys(enums),
];
const contacts = "/objects/contacts";
type Properties = Record<string, string | null>;
type RecordRow = { id: string; properties: Properties };
type Definition = {
  name: string;
  type: string;
  options?: { value: string; hidden?: boolean }[];
  modificationMetadata?: { readOnlyValue?: boolean };
};

export function propertyErrors(defs: Definition[]): string[] {
  const errors: string[] = [];
  const map = new Map(defs.map((p) => [p.name, p]));
  if (!bounceReasons.some((name) => map.has(name)))
    errors.push("Missing hard bounce reason. Expected " + bounceReasons.join(" or "));
  for (const key of basic) {
    const def = map.get(key);
    if (!def) {
      errors.push(key + " missing");
      continue;
    }
    if (key === "sendcount" && def.type !== "number") errors.push(key + " must be numeric");
    if (["sor_prospect_research", "personalized_sor_pitch"].includes(key) && def.type !== "string")
      errors.push(key + " must be text");
    if (key in enums) {
      const missing = enums[key].filter(
        (v) => !def.options?.some((o) => o.value === v && !o.hidden)
      );
      if (def.type !== "enumeration" || missing.length)
        errors.push(key + " expected " + enums[key].join(", "));
    }
    if (
      [
        "sendcount",
        "sor_contact_verification",
        "sor_outreach_status",
        "sor_prospect_research",
        "sor_outreach_group",
      ].includes(key) &&
      def.modificationMetadata?.readOnlyValue
    )
      errors.push(key + " is read only");
  }
  return errors;
}

async function api(
  ctx: Context,
  path: string,
  method = "GET",
  properties?: Properties,
  allow: number[] = []
) {
  const token = ctx.env("OUTREACH_HUBSPOT_TOKEN");
  if (!token) throw new Error("Configure the HubSpot access token.");
  if (method !== "GET" && !ctx.writes) throw new Error("CRM writes disabled.");
  return await request(
    ctx,
    "HubSpot",
    "https://api.hubapi.com/crm/v3" + path,
    {
      method,
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: properties ? JSON.stringify({ properties }) : undefined,
    },
    allow
  );
}

function fields(s: State) {
  return new URLSearchParams({
    properties: [
      ...basic,
      ...(s.mail.bounceFields ?? bounceReasons),
      ...(s.mail.optoutFields || []),
    ].join(","),
  });
}

function fromHubSpot(record: RecordRow, portal: string): Contact {
  if (!record || !/^\d+$/.test(record.id) || !record.properties)
    throw new Error("Invalid CRM contact.");
  const p = record.properties;
  const count = p.sendcount;
  const valid = count != null && /^\d+$/.test(count) && Number.isSafeInteger(Number(count));
  return {
    id: record.id,
    firstName: p.firstname || "",
    lastName: p.lastname || "",
    email: normalize(p.email || ""),
    company: p.company || "",
    title: p.jobtitle || "",
    group: p.sor_outreach_group || "",
    verification: p.sor_contact_verification || "",
    status: p.sor_outreach_status || "",
    sendcount: valid ? Number(count) : null,
    source: p.sor_introduction_source || "",
    priority: p.sor_outreach_priority || "",
    research: p.sor_prospect_research || "",
    pitch: p.personalized_sor_pitch || "",
    optOut: Object.keys(p).some((k) => /^hs_email_optout($|_)/.test(k) && p[k] === "true"),
    bounced: bounceReasons.some((name) => !!p[name]),
    otherSequence: p.hs_sequences_is_enrolled === "true",
    hubspotUrl: /^\d+$/.test(portal)
      ? "https://app.hubspot.com/contacts/" + portal + "/record/0-1/" + record.id
      : "",
  };
}

export function applyContact(s: State, update: Contact, at: string) {
  const previous = s.contacts[update.id];
  const current = {
    ...previous,
    ...update,
    firstSeenAt: previous?.firstSeenAt || at,
    syncedAt: at,
    archived: false,
  } as Contact;
  if (previous && previous.email !== update.email) {
    current.hold = "Email changed. Review consent and prior history.";
    current.basis = "";
    current.evidence = "";
    current.expiresAt = null;
  }
  if (
    previous?.group &&
    previous.group !== update.group &&
    (previous.group !== "out_of_scope" || previous.history?.length || previous.basis)
  ) {
    current.hold = "Outreach group changed. Review the original sequence.";
  }
  if (current.optOut || current.bounced || current.verification === "bounced") {
    current.suppressed = true;
    if (current.email) (s.mail.suppressions ??= {})[current.email] = at;
  }
  if (["reply_received_handoff", "not_a_fit"].includes(current.status))
    current.hold =
      current.status === "not_a_fit" ? "Marked not a fit" : "Reply received. Hand off to a person.";
  s.contacts[update.id] = current;
  return current;
}

export async function getFreshContact(
  ctx: Context,
  id: string,
  byEmail = false
): Promise<Contact | null> {
  const query = fields(await ctx.store.read());
  if (byEmail) query.set("idProperty", "email");
  const res = await api(
    ctx,
    contacts + "/" + encodeURIComponent(id) + "?" + query,
    "GET",
    undefined,
    [404]
  );
  if (res.status === 404) return null;
  const row = await responseJSON(res);
  if (row.archived) return null;
  return fromHubSpot(row, ctx.env("OUTREACH_HUBSPOT_PORTAL_ID"));
}

export async function syncPage(ctx: Context, force = false) {
  const now = ctx.now().getTime();
  const s = await ctx.store.read();
  if (!ctx.env("OUTREACH_HUBSPOT_TOKEN")) {
    if (force) throw new Error("Configure the HubSpot access token.");
    return;
  }
  if (s.mail.crmBackoff > now) {
    if (force) throw new Error("HubSpot retry pending. Wait for the provider cooldown.");
    return;
  }
  if (!force && s.mail.bounceFields && s.mail.nextSync > now) return;
  try {
    const mail = s.mail;
    const check = force || !mail.bounceFields || !(mail.propertiesCheckedAt > now - 24 * 3_600_000);
    if (check) {
      const defs: Definition[] = (await responseJSON(await api(ctx, "/properties/contacts")))
        .results;
      const errors = propertyErrors(defs);
      if (!/^\d+$/.test(ctx.env("OUTREACH_HUBSPOT_PORTAL_ID")))
        errors.push("Configure HubSpot portal ID");
      const optoutFields = defs.map((d) => d.name).filter((k) => /^hs_email_optout_\d+$/.test(k));
      const bounceFields = bounceReasons.filter((name) => defs.some((d) => d.name === name));
      const audit = { optoutFields, bounceFields, propertiesCheckedAt: now, schemaErrors: errors };
      Object.assign(mail, audit);
      await ctx.store.tx((state) => {
        Object.assign(state.mail, audit);
        (state.mail.health ??= {}).hubspot = errors.join(". ") || "Properties checked";
      });
    }
    const params = fields(s);
    const epoch = mail.after ? mail.epoch : new Date(now).toISOString();
    if (mail.after) params.set("after", mail.after);
    params.set("limit", "100");
    const page = await responseJSON(await api(ctx, contacts + "?" + params));
    const rows: Contact[] = page.results.map((r: RecordRow) =>
      fromHubSpot(r, ctx.env("OUTREACH_HUBSPOT_PORTAL_ID"))
    );
    const after = page.paging?.next?.after || null;
    await ctx.store.tx((state) => {
      const m = state.mail;
      if ((m.after || null) !== (mail.after || null)) return;
      for (const row of rows) {
        if (state.contacts[row.id]?.syncedAt > new Date(now).toISOString()) continue;
        applyContact(state, row, new Date(now).toISOString());
      }
      if (!after) {
        for (const c of Object.values(state.contacts))
          if (c.syncedAt && c.syncedAt < epoch) c.archived = true;
        (m.health ??= {}).syncedAt = new Date(now).toISOString();
      }
      Object.assign(m, { after, epoch, nextSync: after ? 0 : now + 15 * 60_000, crmFailures: 0 });
      (m.health ??= {}).hubspot =
        m.schemaErrors?.join(". ") || (after ? "Sync in progress" : "Connected");
    });
  } catch (error) {
    await crmFailure(ctx, error);
    if (force) throw new Error("HubSpot sync failed. Check the token, scopes and retry status.");
  }
}

export async function crmFailure(ctx: Context, error: unknown) {
  await ctx.store.tx((s) => {
    const failures = (s.mail.crmFailures = (s.mail.crmFailures || 0) + 1);
    s.mail.crmBackoff = ctx.now().getTime() + providerBackoff(failures, error);
    (s.mail.health ??= {}).hubspot =
      "Sync failed. Check permissions. Retry after " + new Date(s.mail.crmBackoff).toISOString();
  });
}

export async function importContact(
  ctx: Context,
  candidate: Record<string, string>
): Promise<string> {
  if (!ctx.writes) throw new InputError("CRM writes disabled.");
  const email = normalize(candidate.email);
  const s = await ctx.store.read();
  if (!validEmail(email) || !["talks", "ria", "investors"].includes(candidate.group))
    throw new InputError("Invalid candidate contact.");
  if (
    s.mail.crmBackoff > ctx.now().getTime() ||
    !(s.mail.propertiesCheckedAt > ctx.now().getTime() - 25 * 3600000) ||
    s.mail.schemaErrors?.length
  )
    throw new InputError("Check HubSpot sync and property definitions before import.");
  const existing = Object.values(s.contacts).filter((c) => c.email === email && !c.archived);
  if (existing.length > 1) throw new InputError("Duplicate HubSpot records. Review manually.");
  if (s.mail.suppressions?.[email]) throw new InputError("This address is suppressed.");
  try {
    let row = await getFreshContact(ctx, email, true);
    if (!row) {
      if (existing.length) throw new Error("Contact changed in HubSpot. Sync contacts again.");
      if ((await ctx.store.read()).paused) throw new Error("Review paused.");
      const res = await api(
        ctx,
        contacts,
        "POST",
        {
          email,
          firstname: candidate.firstName,
          lastname: candidate.lastName,
          company: candidate.company,
          jobtitle: candidate.title,
          sor_outreach_group: candidate.group,
          sendcount: "0",
          sor_contact_verification: "unverified",
          sor_prospect_research: [
            candidate.source,
            candidate.checkedAt,
            candidate.fit,
            candidate.evidence,
          ]
            .join("\n")
            .slice(0, 5000),
        },
        [409]
      );
      if (res.status === 409) row = await getFreshContact(ctx, email, true);
      else {
        const created = await responseJSON(res);
        row = await getFreshContact(ctx, created.id);
      }
    }
    if (!row || row.email !== email)
      throw new Error("Review the HubSpot identity before importing.");
    const resolved = row;
    await ctx.store.tx((state) => {
      applyContact(state, resolved, ctx.now().toISOString());
    });
    return row.id;
  } catch (error) {
    await crmFailure(ctx, error);
    throw new InputError(
      "HubSpot import unconfirmed. Retry after sync. Existing contacts will be preserved."
    );
  }
}

export type Mirror = {
  id: string;
  email: string;
  count: number;
  status: string;
  attempt: number;
  after: number;
  lease?: number;
};

// PATCH only explicitly managed fields after rereading the record. Never
// increment from a mutable remote value. A lost PATCH response is replay-safe.
export async function mirror(ctx: Context, item: Mirror): Promise<Contact> {
  const fresh = await getFreshContact(ctx, item.id);
  if (!fresh || fresh.id !== item.id || fresh.email !== item.email)
    throw new Error("CRM identity changed.");
  const updates: Properties = {};
  if (item.status === "bounced") {
    if (fresh.verification !== "bounced") updates.sor_contact_verification = "bounced";
  } else {
    if (item.count && fresh.sendcount === item.count - 1) updates.sendcount = String(item.count);
    if (item.count && (fresh.sendcount === null || fresh.sendcount < item.count - 1))
      throw new Error("CRM history changed.");
    if (
      (!fresh.status || fresh.status === "sent_awaiting_reply") &&
      fresh.status !== item.status &&
      fresh.sendcount !== null &&
      fresh.sendcount <= item.count &&
      (item.status === "reply_received_handoff" || !fresh.optOut)
    )
      updates.sor_outreach_status = item.status;
  }
  if (!Object.keys(updates).length) return fresh;
  if ((await ctx.store.read()).paused) throw new Error("CRM synchronization paused.");
  await api(ctx, contacts + "/" + item.id, "PATCH", updates);
  return {
    ...fresh,
    status: updates.sor_outreach_status || fresh.status,
    sendcount: updates.sendcount ? Number(updates.sendcount) : fresh.sendcount,
    verification: updates.sor_contact_verification || fresh.verification,
  };
}
