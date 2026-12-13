import { handler } from "../_shared/outreach/handler.ts";

Deno.serve(handler({ env: (name) => Deno.env.get(name) ?? "", now: () => new Date(), fetch }));
