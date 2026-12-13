import {
  ACTIVE,
  GROUPS,
  InputError,
  type Contact,
  type Context,
  type Group,
  type State,
  type Schedule,
  type Template,
} from "./types.ts";
import { identity, renderMessage, suppress, validateCopy, validateName } from "./message.ts";
import { checkHubSpot, contactView, contactViews, previewRun } from "./mail.ts";
import { launchPlan } from "./launch.ts";
import { starterTemplates } from "./starters.ts";
import { localDay } from "./mail-time.ts";
import { researchAction, researchDefaults, researchView } from "./research.ts";

import type { Data as Body } from "./types.ts";
const defaults: Record<Group, [string, number]> = {
  talks: ["10:00", 12],
  ria: ["10:30", 2],
  investors: ["11:00", 3],
  out_of_scope: ["11:30", 0],
};
export function initialState(): State {
  const schedules = {} as State["schedules"],
    templates = {} as State["templates"];
  for (const group of GROUPS) {
    const [time, limit] = defaults[group];
    schedules[group] = {
      enabled: false,
      time,
      timezone: "America/Toronto",
      hours: 24,
      limit,
      wait1: 5,
      wait2: 7,
      stages: 3,
    };
    templates[group] = starterTemplates(group);
  }
  return {
    paused: true,
    dailyCap: 17,
    fallback: "there",
    schedules,
    templates,
    contacts: {},
    mail: { ledger: {} },
    ...researchDefaults(),
  };
}

function groupOf(input: Group) {
  if (!GROUPS.includes(input)) throw new InputError("Select an outreach group.");
  return input;
}
function integer(value: unknown, min: number, max: number) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max)
    throw new InputError("Use a whole number from " + min + " to " + max + ".");
  return value;
}
function flag(x: unknown) {
  if (typeof x !== "boolean") throw new InputError("Choose enabled or paused.");
  return x;
}
function getContact(s: State, id: string): Contact {
  if (typeof id !== "string" || !Object.hasOwn(s.contacts, id))
    throw new InputError("Contact unavailable. Refresh HubSpot contacts.");
  return s.contacts[id];
}

function scheduleUpdate(s: State, b: Body, now: Date, preview = false) {
  const g = groupOf(b.group),
    current = s.schedules[g],
    input = b.schedule;
  if (!input || typeof input.time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time))
    throw new InputError("Enter a local time such as 10:30.");
  try {
    if (typeof input.timezone !== "string" || input.timezone.length > 80) throw Error();
    new Intl.DateTimeFormat("en", { timeZone: input.timezone });
  } catch {
    throw new InputError("Choose an IANA time zone such as America/Toronto.");
  }
  const schedule: Schedule = {
    enabled: flag(input.enabled),
    time: input.time,
    timezone: input.timezone,
    hours: integer(input.hours, 1, 8760),
    limit: integer(input.limit, 0, 1000),
    wait1: integer(input.wait1, 1, 730),
    wait2: integer(input.wait2, 1, 730),
    stages: integer(input.stages, 1, 3),
  };
  if (schedule.enabled) {
    if (g === "out_of_scope") throw new InputError("Out of Scope cannot send.");
    if (!preview && s.templates[g].slice(0, schedule.stages).some((t) => !t.published))
      throw new InputError("Publish each active stage in order before enabling this schedule.");
  }
  // Re-anchor only a change to cadence. A quota or wait edit must not create a new run.
  const reset =
    current.hours !== schedule.hours ||
    current.time !== schedule.time ||
    current.timezone !== schedule.timezone ||
    (!current.enabled && schedule.enabled);
  schedule.anchor = reset ? now.toISOString() : current.anchor;
  if (!preview && schedule.stages < current.stages) {
    for (const c of Object.values(s.contacts)) {
      if (c.group === g && c.history?.length >= schedule.stages) c.sequenceEnded = true;
    }
  }
  s.schedules[g] = schedule;
}

function updateTemplate(s: State, b: Body) {
  const group = groupOf(b.group),
    index = integer(b.stage, 1, 3) - 1;
  const slots = s.templates[group],
    slot = slots[index];
  if (b.version !== slot.version)
    throw new InputError("This template changed. Refresh before editing.");
  const version = slot.version + 1;
  let next: Template = { version };
  if (b.operation === "delete") {
    if (slot.published && index < s.schedules[group].stages) s.schedules[group].enabled = false;
  } else {
    const copy = validateCopy({ subject: b.subject, body: b.body }, b.operation === "draft");
    if (b.operation === "draft") next = { ...slot, draft: copy, version };
    else if (b.operation === "publish") {
      if (slots.slice(0, index).some((t) => !t.published))
        throw new InputError("Publish earlier stages first.");
      next.published = { ...copy, version };
    } else throw new InputError("Choose a template operation.");
  }
  slots[index] = next;
}

function updateContact(ctx: Context, s: State, b: Body) {
  const c = getContact(s, b.id),
    now = ctx.now();
  let label = "";
  switch (b.operation) {
    case "pause":
      c.paused = true;
      label = "Paused by administrator";
      break;
    case "suppress":
      c.suppressed = true;
      suppress(s, c.email, now.toISOString());
      label = "Suppressed by administrator";
      break;
    case "resume": {
      if (
        c.suppressed ||
        c.optOut ||
        c.bounced ||
        s.mail.suppressions?.[c.email.trim().toLowerCase()]
      )
        throw new InputError("Suppression cannot be removed by resuming.");
      c.paused = false;
      s.mail.allowOtherBasis = ctx.env("OUTREACH_ALLOW_OTHER_BASIS") === "true";
      // Never clear an automatic hold, change history or reset a completed sequence.
      const view = contactView(s, c, now);
      if (view.reason) throw new InputError("Cannot resume. " + view.reason);
      label = "Resumed by administrator";
      break;
    }
    case "basis": {
      if (
        !["express", "implied"].includes(b.basis) &&
        !(b.basis === "other" && ctx.env("OUTREACH_ALLOW_OTHER_BASIS") === "true")
      )
        throw new InputError("Select a permitted basis. Other bases require server approval.");
      if (typeof b.evidence !== "string" || !b.evidence.trim() || b.evidence.length > 3000)
        throw new InputError("Record supporting evidence in up to 3,000 characters.");
      if (
        (b.basis === "implied" || b.expiresAt) &&
        (typeof b.expiresAt !== "string" || !(Date.parse(b.expiresAt) > now.getTime()))
      )
        throw new InputError("Choose a future expiration date for this basis.");
      c.basis = b.basis;
      c.evidence = b.evidence.trim();
      c.expiresAt = b.expiresAt ? new Date(b.expiresAt).toISOString() : null;
      label = "Basis recorded: " + c.basis;
      break;
    }
    default:
      throw new InputError("Unknown contact operation.");
  }
  (c.timeline ??= []).push({ at: now.toISOString(), event: label });
}

function contacts(s: State, b: Body, now: Date) {
  const page = integer(b.page ?? 0, 0, 1_000_000),
    size = integer(b.pageSize ?? 25, 1, 100);
  const q = String(b.q ?? "")
    .trim()
    .toLowerCase();
  const dueDay = Date.parse(String(b.due) + "T00:00:00Z") / 86_400_000;
  if (b.due && !Number.isInteger(dueDay)) throw new InputError("Choose a valid due date.");
  const rows = [];
  for (const view of contactViews(s, now)) {
    const c = s.contacts[view.id];
    if ((b.group && c.group !== b.group) || (b.verification && c.verification !== b.verification))
      continue;
    if (
      q &&
      ![c.firstName, c.lastName, c.email, c.company, c.title].join(" ").toLowerCase().includes(q)
    )
      continue;
    if (b.status && b.status !== view.status && b.status !== c.status) continue;
    if (b.stage && b.stage !== view.stage) continue;
    // The Contacts panel displays dates in Toronto, including evening runs after UTC midnight.
    if (b.due && (!view.nextAt || localDay(Date.parse(view.nextAt)) > dueDay)) continue;
    rows.push(view);
  }
  rows.sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
  return { rows: rows.slice(page * size, (page + 1) * size), total: rows.length };
}

export async function adminAction(ctx: Context, b: Body) {
  const now = ctx.now();
  if (["agent", "review", "budget", "draft"].includes(b.action)) {
    const result = await researchAction(ctx, b);
    return b.action === "draft"
      ? validateCopy(result as { subject: string; body: string })
      : result ?? { ok: true };
  }
  if (b.action === "sync") {
    await checkHubSpot(ctx);
    return { ok: true };
  }
  if (
    ["stopGroup", "launch", "pause", "settings", "template", "schedule", "updateContact"].includes(
      b.action
    )
  ) {
    await ctx.store.tx((s) => {
      switch (b.action) {
        case "stopGroup":
          s.schedules[groupOf(b.group)].enabled = false;
          break;
        case "launch": {
          const group = groupOf(b.group);
          const schedule = s.schedules[group];
          if (group === "out_of_scope" || schedule.enabled || b.approve !== true)
            throw new InputError("Select a paused sending group and confirm approval.");
          s.mail.allowOtherBasis = ctx.env("OUTREACH_ALLOW_OTHER_BASIS") === "true";
          const plan = launchPlan(ctx, s, group, now);
          if (plan.blockers.length) throw new InputError(plan.blockers.join(" "));
          if (b.review !== plan.review)
            throw new InputError("The sequence or forecast changed. Refresh and review it again.");
          for (const [i, slot] of s.templates[group].slice(0, schedule.stages).entries()) {
            if (!slot.published)
              updateTemplate(s, {
                ...slot.draft,
                group,
                stage: i + 1,
                version: slot.version,
                operation: "publish",
              });
          }
          scheduleUpdate(s, { group, schedule: { ...schedule, enabled: true } }, now);
          break;
        }
        case "pause":
          s.paused = flag(b.paused);
          break;
        case "settings":
          s.dailyCap = integer(b.dailyCap, 0, 1000);
          s.fallback = validateName(b.fallback);
          break;
        case "template":
          updateTemplate(s, b);
          break;
        case "schedule":
          scheduleUpdate(s, b, now);
          break;
        case "updateContact":
          updateContact(ctx, s, b);
          break;
      }
    });
    return { ok: true };
  }
  const s = await ctx.store.read();
  s.mail.allowOtherBasis = ctx.env("OUTREACH_ALLOW_OTHER_BASIS") === "true";
  switch (b.action) {
    case "dashboard": {
      const { paused, dailyCap, fallback, schedules, templates } = s;
      const { sender, footer } = identity(ctx.env);
      const forecasts = Object.fromEntries(
        ACTIVE.map((group) => {
          const { runs, introductions, followups } = previewRun(s, group, now);
          return [group, { runs, introductions, followups }];
        })
      );
      const research = researchView(ctx, s);
      const health = {
        ...s.mail.health,
        hubspot: ctx.env("OUTREACH_HUBSPOT_TOKEN")
          ? s.mail.health?.hubspot || "Sync required"
          : "Missing OUTREACH_HUBSPOT_TOKEN",
        outlook: ctx.live
          ? s.mail.health?.outlook || "Awaiting mailbox check"
          : ctx.env("OUTREACH_LIVE") === "true"
          ? "Blocked. Check CRM writes, mail credentials, sender and opt-out origin."
          : "Sending off · " + (ctx.env("OUTREACH_MAILBOX") || "Mailbox not configured"),
        ai: research.aiReason || "Configured",
      };
      return {
        paused,
        dailyCap,
        fallback,
        schedules,
        templates,
        sender,
        footer,
        health,
        forecasts,
        launch: Object.fromEntries(ACTIVE.map((g) => [g, launchPlan(ctx, s, g, now)])),
        lastRuns: s.mail.lastRuns ?? {},
        live: ctx.live,
        writes: ctx.writes,
        paid: ctx.paid,
        environment: ctx.env("OUTREACH_ENVIRONMENT") || "Environment not specified",
        ...research,
      };
    }
    case "previewRun":
      if (b.dailyCap !== undefined) s.dailyCap = integer(b.dailyCap, 0, 1000);
      if (b.schedule) scheduleUpdate(s, b, now, true);
      return previewRun(s, groupOf(b.group), now);
    case "preview": {
      const first = b.contactId ? getContact(s, b.contactId).firstName : b.name;
      const { sender } = identity(ctx.env);
      const copy = renderMessage(
        ctx.env,
        { subject: b.subject, body: b.body },
        typeof first === "string" && first.trim() ? first : s.fallback,
        "[personal unsubscribe link]"
      );
      return { ...copy, sender };
    }
    case "contacts":
      return contacts(s, b, now);
    case "contact":
      return contactView(s, getContact(s, b.id), now);
    default:
      throw new InputError("Unknown outreach action.");
  }
}
