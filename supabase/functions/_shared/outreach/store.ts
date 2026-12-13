import type { State, Store } from "./types.ts";

export type Rpc = (name: string, params: Record<string, unknown>) => Promise<unknown>;

// No user credentials or ambient headers are forwarded to PostgREST.
export function postgrest(env: (key: string) => string, request: typeof fetch): Rpc {
  return async (name, params) => {
    const key = env("SUPABASE_SERVICE_ROLE_KEY");
    if (!key || !env("SUPABASE_URL")) throw new Error("Database configuration missing");
    const res = await request(env("SUPABASE_URL") + "/rest/v1/rpc/outreach_" + name, {
      method: "POST",
      // A project may serve dashboard as its default schema. All outreach RPCs live in public.
      headers: {
        apikey: key,
        authorization: "Bearer " + key,
        "content-type": "application/json",
        "content-profile": "public",
        "accept-profile": "public",
      },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) throw new Error("Outreach database operation failed");
    return res.status === 204 ? null : res.json();
  };
}

function split(state: State) {
  const { contacts, candidates, consents: _consents, mail, ...rest } = state;
  const { ledger = {}, ...metadata } = mail;
  return { config: { ...rest, mail: metadata }, records: { contacts, candidates, ledger } };
}

function changes(before: State, after: State) {
  const old = split(before).records;
  const next = split(after).records;
  const rows = [];
  for (const collection of Object.keys(old) as (keyof typeof old)[]) {
    const a = old[collection],
      b = next[collection];
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (JSON.stringify(a[key]) !== JSON.stringify(b[key]))
        rows.push({ collection, key, data: b[key] ?? null });
    }
  }
  return rows;
}

// Each handler gets a private cache. Check the revision even before reads so that
// a pause, suppression or change made by another process is immediately visible.
export function postgresStore(rpc: Rpc, initial: () => State, lease: string | null = null): Store {
  let cache: { revision: number; state: State } | undefined;
  async function snapshot() {
    const known = cache;
    const data = (await rpc("read", { p_known: known?.revision ?? -1 })) as {
      revision: number;
      config: Partial<State>;
      consents: State["consents"];
      records: Pick<State, "contacts" | "candidates"> & { ledger: State["mail"] };
    } | null;
    if (!data && known) return known;
    if (!data) throw new Error("Missing outreach state");
    const state = Object.assign(initial(), data.config);
    state.contacts = data.records?.contacts ?? {};
    state.consents = data.consents ?? [];
    state.candidates = data.records?.candidates ?? {};
    state.mail.ledger = data.records?.ledger ?? {};
    const current = { revision: Number(data.revision), state };
    cache = current;
    return current;
  }
  return {
    read: async () => structuredClone((await snapshot()).state),
    inventory: async (group) => Number(await rpc("inventory", { p_group: group })),
    async tx(fn) {
      for (let attempt = 0; attempt < 10; attempt++) {
        const { revision, state } = await snapshot();
        const updated = structuredClone(state);
        const result = fn(updated);
        if (result instanceof Promise) throw new Error("Transactions must be synchronous");
        const config = split(updated).config;
        const delta = changes(state, updated);
        if (!delta.length && JSON.stringify(config) === JSON.stringify(split(state).config))
          return result;
        if (
          await rpc("commit", {
            p_revision: revision,
            p_config: config,
            p_changes: delta,
            p_lease: lease,
          })
        ) {
          cache = { revision: revision + 1, state: structuredClone(updated) };
          return result;
        }
      }
      throw new Error("Outreach busy");
    },
  };
}
