// Data persisted by the service-role store. Never return the full state to a browser.
export const ACTIVE = ["talks", "ria", "investors"] as const;
export const GROUPS = [...ACTIVE, "out_of_scope"] as const;
export type Group = (typeof GROUPS)[number];
export type Copy = { subject: string; body: string };
export type Template = { draft?: Copy; published?: Copy & { version?: number }; version: number };
export type Schedule = {
  enabled: boolean;
  time: string;
  timezone: string;
  hours: number;
  limit: number;
  wait1: number;
  wait2: number;
  stages: number;
  anchor?: string;
};
export type Contact = {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  title: string;
  company: string;
  verification: string;
  status: string;
  sendcount: number | null;
  group: string;
} & Data;
// JSONB extension fields vary across mail events, agents and provider responses.
// Route-specific validators narrow untrusted inputs before persisting them.
// deno-lint-ignore no-explicit-any
export type Data = Record<string, any>;
export type State = {
  paused: boolean;
  fallback: string;
  schedules: Record<Group, Schedule>;
  templates: Record<Group, Template[]>;
  contacts: Record<string, Contact>;
  consents: { email: string; group: string; grantedAt: string; withdrawnAt: string | null }[];
  mail: Data;
  research: Data;
  agents: Data;
  candidates: Data;
  budget: Data;
};
export type Store = {
  read(): Promise<State>;
  // Optimistic, serializable. The mutation may be repeated: no async work or external effects inside it.
  tx<T>(fn: (s: State) => T): Promise<T>;
  inventory(group: Group): Promise<number>;
};
export type Context = {
  store: Store;
  now: () => Date;
  env: (key: string) => string;
  fetch: typeof fetch;
  live: boolean;
  writes: boolean;
  paid: boolean;
  render: (copy: Copy, name: string, url: string) => Copy;
  unsubscribe: (email: string) => Promise<string>;
};
export class InputError extends Error {}
