import { ACTIVE, InputError, type Contact, type Context, type Group, type State } from "./types.ts";
import { eligibleDay, localDay, mostRecent, nextRuns, nextTime } from "./mail-time.ts";
import { normalize, providerBackoff, ProviderError, validEmail } from "./mail-http.ts";
import { applyContact, crmFailure, getFreshContact, syncPage } from "./hubspot.ts";
import { credentials, repliesCurrent, submit, syncInbox } from "./graph.ts";
import { accept, event, ledger, processOutbox, type Entry } from "./mail-ledger.ts";
export { nextRuns };
export { importContact } from "./hubspot.ts";

type Plan = { contact: Contact; stage: number; reason: string; at: number; priority: number };
type Run = { key: string; ids: string[] };
const names = ["talks", "ria", "investors"];
const empty = { stage: 1, at: 0, priority: 1 };

function index(s: State) {
  const duplicates = new Set<string>(),
    seen = new Set<string>();
  for (const c of Object.values(s.contacts)) {
    if (c.archived) continue;
    const address = normalize(c.email);
    if (seen.has(address)) duplicates.add(address);
    seen.add(address);
  }
  const used = new Map<string, string>();
  for (const r of ledger(s)) if (r.state !== "retry") used.set(r.email, r.id);
  const pending = new Set(
    (Object.values(s.mail.outbox || {}) as { id: string }[]).map((item) => item.id)
  );
  const consents = new Map(s.consents.map((row) => [row.group + ":" + row.email, row]));
  return { duplicates, used, pending, consents };
}

function hasConsent(c: Contact, at: number, idx: ReturnType<typeof index>) {
  const row = idx.consents.get(c.group + ":" + normalize(c.email));
  return !!row && row.withdrawnAt === null && Date.parse(row.grantedAt) <= at;
}

function inspect(s: State, c: Contact, at: number, idx: ReturnType<typeof index>): Plan {
  const email = normalize(c.email);
  const schedule = s.schedules[c.group as Group];
  const history: { group: string; at: string; accepted: boolean; stage: number }[] =
    c.history || [];
  const stage = history.length + 1;
  const result = {
    ...empty,
    stage,
    contact: c,
    priority: c.priority === "high" ? 0 : c.priority === "low" ? 2 : 1,
  };
  const hold = (reason: string) => ({ ...result, reason });
  if (!names.includes(c.group) || !schedule) return hold("Outside the sending groups");
  if (c.archived) return hold("HubSpot record missing");
  if (
    c.suppressed ||
    s.mail.suppressions?.[email] ||
    c.optOut ||
    c.verification === "bounced" ||
    c.bounced
  )
    return hold("Suppressed");
  if (c.replied || c.status === "reply_received_handoff")
    return hold("Reply received. Hand off to a person.");
  if (c.status === "not_a_fit") return hold("Marked not a fit");
  if (c.paused) return hold("Contact paused");
  if (c.hold || c.mailboxHold) return hold(c.hold || c.mailboxHold);
  if (c.dispatchHold) return hold("Submission unconfirmed. Review Sent Items.");
  if (c.mirrorHold || idx.pending.has(c.id))
    return hold("HubSpot update outstanding. Review CRM sync.");
  if (!validEmail(email)) return hold("Valid email address required");
  if (idx.duplicates.has(email) || (idx.used.has(email) && idx.used.get(email) !== c.id))
    return hold("Duplicate address or previous sequence");
  if (
    c.sendcount !== history.length ||
    history.some(
      (r, i) =>
        r.stage !== i + 1 ||
        !r.accepted ||
        r.group !== c.group ||
        !Number.isFinite(Date.parse(r.at)) ||
        (i && Date.parse(r.at) <= Date.parse(history[i - 1].at))
    )
  )
    return hold("Missing or conflicting send history");
  if (c.status && (c.status !== "sent_awaiting_reply" || !history.length))
    return hold("Review outreach status");
  if (c.sequenceEnded || stage > schedule.stages) return hold("Sequence complete");
  if (!hasConsent(c, at, idx)) return hold("Valid outreach consent not on file");
  const entry = s.mail.ledger?.[c.id + ":" + stage];
  if (entry && entry.state !== "retry") return hold("Stage reserved or submitted");
  if (entry?.after > at) return hold("Provider retry pending");
  if (history.length)
    result.at = eligibleDay(
      history[stage - 2].at,
      stage === 2 ? schedule.wait1 : schedule.wait2,
      schedule.timezone
    );
  return { ...result, reason: "" };
}

function published(s: State, group: Group, stage: number) {
  const versions = s.templates[group];
  return versions.length >= stage && versions.slice(0, stage).every((v) => !!v.published);
}

export function contactView(s: State, c: Contact, now: Date, idx = index(s)): Contact {
  const p = inspect(s, c, now.getTime(), idx);
  const schedule = s.schedules[c.group as Group];
  const ended = p.reason === "Sequence complete";
  const reason =
    p.reason ||
    (!published(s, c.group as Group, p.stage) ? "Published template missing" : "") ||
    (s.mail.inboxSynced !== undefined && !repliesCurrent(s, now.getTime())
      ? "Reply check stale. Waiting for Outlook."
      : "");
  const status = c.replied
    ? "reply_received_handoff"
    : c.status === "not_a_fit" || c.status === "reply_received_handoff"
    ? c.status
    : p.reason === "Suppressed"
    ? "suppressed"
    : c.paused
    ? "paused"
    : ended
    ? "complete"
    : reason
    ? "held"
    : p.stage > 1
    ? "sent_awaiting_reply"
    : "eligible";
  const nextAt =
    !reason && !s.paused && schedule.enabled
      ? new Date(nextTime(schedule, new Date(Math.max(now.getTime(), p.at)))).toISOString()
      : null;
  return {
    ...c,
    crmStatus: c.status,
    consentOnFile: hasConsent(c, now.getTime(), idx) && !c.optOut && !s.mail.suppressions?.[normalize(c.email)],
    status,
    reason,
    nextAt,
    stage: Math.min(p.stage, 3),
    timeline: c.timeline || [],
    lastAt: c.history?.at(-1)?.at || null,
  };
}

export function contactViews(s: State, now: Date): Contact[] {
  const idx = index(s);
  return Object.values(s.contacts).map((c) => contactView(s, c, now, idx));
}

function order(a: Plan, b: Plan) {
  return (
    Number(a.stage === 1) - Number(b.stage === 1) ||
    a.at - b.at ||
    names.indexOf(a.contact.group) - names.indexOf(b.contact.group) ||
    a.priority - b.priority ||
    a.contact.id.localeCompare(b.contact.id)
  );
}

function plans(s: State, group: Group, time: number, idx = index(s)) {
  return Object.values(s.contacts)
    .filter((c) => c.group === group)
    .map((c) => {
      const p = inspect(s, c, time, idx);
      if (!p.reason && !published(s, group, p.stage)) p.reason = "Published template missing";
      if (!p.reason && p.at > time) p.reason = "Waiting for follow-up date";
      return p;
    })
    .sort(order);
}

function introductionsRemaining(s: State, group: Group, time: number, entries = ledger(s)) {
  const schedule = s.schedules[group];
  const day = localDay(time, schedule.timezone);
  const used = entries.filter(
    (r) =>
      r.group === group &&
      r.stage === 1 &&
      r.state !== "retry" &&
      r.state !== "failed" &&
      localDay(Date.parse(r.at), schedule.timezone) === day
  ).length;
  return Math.max(0, schedule.limit - used);
}

export function previewRun(s: State, group: Group, now: Date) {
  const sch = s.schedules[group];
  const runs = nextRuns(sch, now);
  const at = Date.parse(runs[0]);
  let limit = introductionsRemaining(s, group, at);
  const rows = plans(s, group, at);
  const introductions = rows.filter((p) => !p.reason && p.stage === 1).length;
  const followups = rows.filter((p) => !p.reason && p.stage > 1).length;
  const recipients = rows.map(({ contact: c, reason, stage }) => {
    if (!reason) {
      if (s.paused || !sch.enabled) reason = "Schedule paused";
      else if (stage === 1 && !limit) reason = "Introduction limit";
      else if (stage === 1) limit--;
    }
    return {
      id: c.id,
      name: (c.firstName + " " + c.lastName).trim(),
      email: c.email,
      stage: Math.min(3, stage),
      reason,
    };
  });
  return { runs, introductions, followups, recipients };
}

function startRuns(s: State, now: Date) {
  const m = s.mail;
  m.runs ??= {};
  m.lastRuns ??= {};
  for (const g of ACTIVE) {
    const sch = s.schedules[g];
    if (!sch.enabled) continue;
    const slot = mostRecent(sch, now);
    if (
      !Number.isFinite(slot) ||
      slot <= Date.parse(m.lastRuns[g] || "1970-01-01") ||
      localDay(slot, sch.timezone) !== localDay(now.getTime(), sch.timezone)
    )
      continue;
    const key = new Date(slot).toISOString();
    const ids = plans(s, g, now.getTime())
      .filter((p) => !p.reason)
      .map((p) => p.contact.id);
    m.runs[g] = { key, ids };
    m.lastRuns[g] = key;
  }
}

function choose(s: State, now: Date) {
  const t = now.getTime();
  if (
    s.paused ||
    !repliesCurrent(s, t) ||
    s.mail.crmBackoff > t ||
    s.mail.schemaErrors?.length ||
    !(s.mail.propertiesCheckedAt > t - 25 * 3600000) ||
    !s.mail.health?.syncedAt
  )
    return;
  const idx = index(s);
  const candidates: Plan[] = [];
  const used = ledger(s);
  for (const g of ACTIVE) {
    const sch = s.schedules[g];
    const run: Run = s.mail.runs?.[g];
    if (
      !sch.enabled ||
      !run ||
      Date.parse(run.key) !== mostRecent(sch, now) ||
      localDay(Date.parse(run.key), sch.timezone) !== localDay(t, sch.timezone)
    )
      continue;
    const allowed = introductionsRemaining(s, g, t, used);
    const ids = new Set(run.ids);
    const first = plans(s, g, t, idx).find(
      (p) => !p.reason && ids.has(p.contact.id) && (p.stage > 1 || allowed > 0)
    );
    if (first) candidates.push(first);
  }
  return candidates.sort(order)[0];
}

async function dispatch(ctx: Context) {
  if (!ctx.live || !ctx.writes) return;
  const start = ctx.now();
  const due = await ctx.store.tx((s) => {
    if (s.paused || !repliesCurrent(s, start.getTime())) return;
    startRuns(s, start);
    return choose(s, start);
  });
  if (!due) return;
  let authorization: string;
  try {
    authorization = await credentials(ctx);
  } catch (error) {
    await ctx.store.tx((s) => {
      s.mail.graphBackoff = ctx.now().getTime() + providerBackoff(1, error);
      (s.mail.health ??= {}).outlook = "Cannot authenticate Outlook. Review credentials.";
    });
    return;
  }
  for (let i = 0; i < 4 && ctx.now().getTime() - start.getTime() < 40_000; i++) {
    const selected = i === 0 ? due : choose(await ctx.store.read(), ctx.now());
    if (!selected) return;
    const { id, email } = selected.contact;
    let fresh: Contact | null;
    try {
      fresh = await getFreshContact(ctx, id);
    } catch (error) {
      await crmFailure(ctx, error);
      return;
    }
    const link = await ctx.unsubscribe(email);
    // The queue may have waited for other messages and HubSpot. Read the
    // current mailbox delta again before reserving this particular recipient.
    if (!(await syncInbox(ctx, authorization))) return;
    const correlation = crypto.randomUUID();
    const claim = await ctx.store.tx((s) => {
      if (!fresh || fresh.id !== id) {
        s.contacts[id].hold = "Review missing CRM record";
        return;
      }
      const current = applyContact(s, fresh, ctx.now().toISOString());
      const plan = choose(s, ctx.now());
      if (
        !plan ||
        plan.contact.id !== id ||
        current.email !== email ||
        selected.stage !== plan.stage
      )
        return;
      const group = current.group as Group;
      const version = s.templates[group][plan.stage - 1];
      let copy;
      try {
        copy = ctx.render(version.published!, current.firstName.trim() || s.fallback, link);
      } catch {
        current.hold = "Review invalid template or first name";
        return;
      }
      const entries = (s.mail.ledger ??= {});
      const key = id + ":" + plan.stage;
      const old: Entry = entries[key];
      const record: Entry = {
        id,
        email,
        group,
        stage: plan.stage,
        version: version.published!.version ?? version.version,
        correlation: old?.correlation || correlation,
        template: { subject: version.published!.subject, body: version.published!.body },
        run: s.mail.runs[group].key,
        at: ctx.now().toISOString(),
        state: "submitting",
        attempt: (old?.attempt || 0) + 1,
        final: plan.stage === s.schedules[group].stages,
      };
      entries[key] = record;
      current.dispatchHold = record.correlation;
      return { key, record, copy };
    });
    if (!claim) continue;
    const { key, record, copy } = claim;
    try {
      await submit(ctx, authorization, record, copy);
    } catch (error) {
      await ctx.store.tx((s) => {
        const row: Entry = s.mail.ledger[key];
        if (row.state === "accepted") return;
        const c = s.contacts[id];
        const status = error instanceof ProviderError ? error.status : 0;
        if (status === 429 && row.attempt < 5) {
          row.state = "retry";
          row.after = ctx.now().getTime() + providerBackoff(row.attempt, error);
          s.mail.graphBackoff = row.after;
          delete c.dispatchHold;
          event(c, row.at, "Throttled. Retry scheduled.");
        } else if (status >= 400 && status < 500 && status !== 408) {
          row.state = "failed";
          c.hold = "Graph rejected submission. Review permissions and address.";
          delete c.dispatchHold;
          event(c, row.at, c.hold);
          s.mail.graphBackoff = ctx.now().getTime() + providerBackoff(row.attempt, error);
        } else {
          row.state = "ambiguous";
          event(c, row.at, "Response lost. Awaiting reconciliation with Sent Items.");
        }
        (s.mail.health ??= {}).outlook = "Check Outlook submissions and provider limits.";
      });
      return;
    }
    // If persisting acceptance fails the durable submitting reservation stays
    // blocked. Only reconciliation may resolve it, never an automatic resend.
    await ctx.store.tx((s) => accept(s, s.mail.ledger[key], ctx.now().toISOString()));
  }
}

export async function checkHubSpot(ctx: Context) {
  try {
    await syncPage(ctx, true);
  } catch (error) {
    throw new InputError(error instanceof Error ? error.message : "HubSpot sync failed");
  }
}

export async function mailTick(ctx: Context, task: string) {
  if (task === "sync") {
    if (!(await ctx.store.read()).paused) await syncPage(ctx);
  } else if (task === "inbox") await syncInbox(ctx);
  else if (task === "mail") await dispatch(ctx);
  else if (task === "outbox") await processOutbox(ctx);
  else throw new Error("Unknown outreach job.");
}
