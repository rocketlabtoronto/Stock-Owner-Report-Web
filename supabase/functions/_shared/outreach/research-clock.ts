import { type Group, InputError } from "./types.ts";
import { field } from "./research-provider.ts";

import type { Data as Settings } from "./types.ts";
const roles = {
  talks: "Programming chairs, investment clubs, associations, conference and webinar organizers",
  ria: "Advisory firm owners, managing partners, partnership and technology leads",
  investors: "Angel investors, venture partners and early-stage fintech investors",
};
export function preset(group: keyof typeof roles) {
  return {
    enabled: false,
    geography: "Canada and United States",
    roles: roles[group],
    exclusions: "",
    sources: "Official organization, event and program websites",
    method: "hosted",
    timezone: "America/Toronto",
    start: "09:00",
    end: "17:00",
    frequency: "daily",
    times: "10:00,14:00",
    intervalMinutes: 60,
    maxMinutes: 10,
    maxCandidates: 5,
    days: 3,
    target: 0,
    maxSearches: 2,
    maxTokens: 300000,
    maxUsd: 0,
  };
}
export function number(value: unknown, max: number, min = 0, usd = false) {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < min ||
    value > max ||
    (!usd && !Number.isInteger(value))
  )
    throw new InputError(
      "Use " + (usd ? "a USD amount" : "a whole number") + " between " + min + " and " + max + "."
    );
  return value;
}

function minute(time: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
    throw new InputError("Use local times such as 09:30.");
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(-2));
}
function length(a: Settings) {
  return (minute(a.end) - minute(a.start) + 1440) % 1440 || 1440;
}
function within(a: Settings, m: number) {
  return (m - minute(a.start) + 1440) % 1440 < length(a);
}
function slots(a: Settings) {
  const start = minute(a.start);
  if (a.frequency === "daily") return [start];
  if (a.frequency === "times")
    return [...new Set<number>(a.times.split(",").map((t: string) => minute(t.trim())))].sort(
      (x, y) => x - y
    );
  const every =
    a.frequency === "hourly" ? 60 : a.frequency === "continuous" ? 15 : a.intervalMinutes;
  return Array.from(
    { length: Math.ceil(length(a) / every) },
    (_, i) => (start + i * every) % 1440
  ).sort((x, y) => x - y);
}
export function maxRuns(a: Settings) {
  return slots(a).length;
}
export function config(input: Settings) {
  const lines = (value: string) =>
    typeof value === "string" ? value.replace(/\r?\n/g, ", ") : value;
  const a = {
    enabled: input.enabled === true,
    geography: field(input.geography, 240),
    roles: field(lines(input.roles), 500),
    exclusions: field(lines(input.exclusions), 500, false),
    sources: field(lines(input.sources), 500),
    method: field(input.method, 20),
    timezone: field(input.timezone, 100),
    start: field(input.start, 5),
    end: field(input.end, 5),
    frequency: field(input.frequency, 20),
    times: field(input.times, 150, false),
    intervalMinutes: number(input.intervalMinutes, 1440, 1),
    maxMinutes: number(input.maxMinutes, 720, 1),
    maxCandidates: number(input.maxCandidates, 100, 1),
    days: number(input.days, 365, 1),
    target: number(input.target, 100000),
    maxSearches: number(input.maxSearches, 100),
    maxTokens: number(input.maxTokens, 10000000),
    maxUsd: number(input.maxUsd, 1000, 0, true),
  };
  if (
    !["continuous", "hourly", "times", "daily", "custom"].includes(a.frequency) ||
    !["hosted", "local"].includes(a.method)
  )
    throw new InputError("Select a supported research method and frequency.");
  try {
    new Intl.DateTimeFormat("en", { timeZone: a.timezone });
  } catch {
    throw new InputError("Use an IANA time zone such as America/Toronto.");
  }
  if (slots(a).some((t) => !within(a, t)))
    throw new InputError("Choose times within active hours. End time is exclusive.");
  return a;
}

function localMinute(date: Date, zone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const p = Object.fromEntries(parts.map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) / 60000;
}
export function active(a: Settings, date: Date) {
  return within(a, localMinute(date, a.timezone) % 1440);
}

// A daily local task cannot carry over to the morning portion of an overnight
// window. Compare calendar days in the agent's zone, independently of UTC.
export function dailyWindowOpen(a: Settings, scheduledFor: string, now: Date) {
  const slot = new Date(scheduledFor);
  if (!(slot <= now)) return false;
  const current = localMinute(now, a.timezone);
  return (
    Math.floor(localMinute(slot, a.timezone) / 1440) === Math.floor(current / 1440) &&
    within(a, current % 1440)
  );
}

// Wake the SQL scheduler at the earlier of closing time and local midnight.
// Advance in UTC, then resolve any change in offset at the boundary. A skipped
// closing time expires at the first real minute past it.
export function dailyWindowEnd(a: Settings, now: Date) {
  let cursor = Math.floor(now.getTime() / 60000);
  const local = (utc: number) => localMinute(new Date(utc * 60000), a.timezone);
  const end = minute(a.end);
  const boundary = Math.floor(local(cursor) / 1440) * 1440 + (end > minute(a.start) ? end : 1440);
  let remaining = boundary - local(cursor);
  while (remaining > 0) {
    cursor += remaining;
    remaining = boundary - local(cursor);
  }
  if (remaining < 0) {
    let low = cursor + remaining - 1;
    while (cursor - low > 1) {
      const mid = Math.floor((cursor + low) / 2);
      if (local(mid) >= boundary) cursor = mid;
      else low = mid;
    }
  }
  return new Date(cursor * 60000).toISOString();
}

// Compute slots in wall-clock minutes. A gap skips a nonexistent slot and a fold
// never schedules both occurrences of the same wall time.
export function nextRun(a: Settings, now: Date) {
  if (!a.enabled) return null;
  const current = localMinute(now, a.timezone);
  const times = slots(a);
  const offset = current - Math.floor(now.getTime() / 60000);
  for (let d = 0; d <= 3; d++) {
    for (const time of times) {
      const wall = current - (current % 1440) + d * 1440 + time;
      if (wall <= current) continue;
      let utc = wall - offset;
      for (let n = 0; n < 3; n++) {
        const candidate = new Date(utc * 60000);
        const delta = wall - localMinute(candidate, a.timezone);
        if (delta === 0 && candidate > now) return candidate.toISOString();
        utc += delta;
      }
    }
  }
  throw new InputError("No valid upcoming time in this zone.");
}

export function inventoryTarget(
  _group: Group,
  a: Settings,
  schedule: { limit: number; hours: number }
) {
  return a.target || Math.ceil((a.days * 24 * schedule.limit) / schedule.hours);
}
