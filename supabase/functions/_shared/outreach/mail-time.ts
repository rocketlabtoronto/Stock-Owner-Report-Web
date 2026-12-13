import type { Schedule } from "./types.ts";

const hour = 3_600_000;
const day = 24 * hour;
const formatters = new Map<string, Intl.DateTimeFormat>();

// Represent wall-clock fields on a synthetic UTC timeline. Offsets must be
// recomputed at each occurrence, including when clocks move overnight.
function wall(time: number, zone: string): number {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(zone, formatter);
  }
  const p = Object.fromEntries(
    formatter.formatToParts(time).map(({ type, value }) => [type, Number(value)])
  );
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
}

function instant(local: number, zone: string): number {
  // On a repeat use the first occurrence. In a spring gap advance by the gap.
  const offsets = [local - day, local + day].map((t) => wall(t, zone) - t);
  const options = offsets.map((offset) => local - offset);
  return Math.min(...options.filter((t) => wall(t, zone) >= local));
}

export function localDay(time: number, zone = "America/Toronto"): number {
  return Math.floor(wall(time, zone) / day);
}

export function eligibleDay(at: string, wait: number, zone: string): number {
  return instant((localDay(Date.parse(at), zone) + wait) * day, zone);
}

function slot(schedule: Schedule, now: Date, past: boolean): number {
  const zone = schedule.timezone;
  const [h, m] = schedule.time.split(":").map(Number);
  const activeFrom = schedule.anchor ? Date.parse(schedule.anchor) : 0;
  const interval = schedule.hours * hour;
  if (
    !Number.isFinite(activeFrom) ||
    !Number.isSafeInteger(interval) ||
    interval < hour ||
    !Number.isInteger(h) ||
    !Number.isInteger(m) ||
    h < 0 ||
    h > 23 ||
    m < 0 ||
    m > 59
  )
    throw new Error("Invalid schedule");
  const origin = (activeFrom ? localDay(activeFrom, zone) * day : 0) + h * hour + m * 60_000;
  const target = Math.max(now.getTime(), activeFrom);
  const base = Math.floor((wall(target, zone) - origin) / interval);
  const candidates: number[] = [];
  for (let i = base - 2; i <= base + 3; i++) {
    const at = instant(origin + i * interval, zone);
    if (at >= activeFrom && (past ? at <= now.getTime() : at >= target)) candidates.push(at);
  }
  return past ? Math.max(...candidates) : Math.min(...candidates);
}

export function mostRecent(schedule: Schedule, now: Date): number {
  return slot(schedule, now, true);
}

export function nextTime(schedule: Schedule, now: Date): number {
  return slot(schedule, now, false);
}

export function nextRuns(schedule: Schedule, now: Date): string[] {
  const runs: string[] = [];
  let next = now;
  for (let i = 0; i < 3; i++) {
    const at = nextTime(schedule, next);
    runs.push(new Date(at).toISOString());
    next = new Date(at + 1);
  }
  return runs;
}
