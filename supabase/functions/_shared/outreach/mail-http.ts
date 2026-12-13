import type { Context } from "./types.ts";

export class ProviderError extends Error {
  status: number;
  after: number;
  constructor(provider: string, response: Response | null) {
    const status = response?.status ?? 0;
    super(
      provider +
        (status ? " HTTP " + status : " did not respond. Check connection and configuration.")
    );
    this.status = status;
    const header = response?.headers.get("retry-after");
    this.after = header
      ? Number.isFinite(Number(header))
        ? Number(header) * 1000
        : Date.parse(header) - Date.now()
      : 0;
  }
}

export function providerBackoff(attempt: number, error: unknown): number {
  return Math.max(
    Math.min(60 * 60_000, 30_000 * 2 ** Math.min(attempt, 8)),
    error instanceof ProviderError ? error.after || 0 : 0
  );
}

export async function request(
  ctx: Context,
  provider: string,
  url: string,
  init: RequestInit,
  allow: number[] = []
): Promise<Response> {
  let response: Response;
  try {
    response = await ctx.fetch(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    throw new ProviderError(provider, null);
  }
  if (!response.ok && !allow.includes(response.status)) throw new ProviderError(provider, response);
  return response;
}

export async function responseJSON(response: Response) {
  try {
    return await response.json();
  } catch {
    throw new Error("The provider returned unreadable data.");
  }
}

export function normalize(email: string): string {
  return (email || "").toLowerCase().trim();
}

export function validEmail(email: string): boolean {
  return (
    email.length <= 254 &&
    /^[a-z0-9!#$%&'*+\/=?^_\x60{|}~-]+(?:\.[a-z0-9!#$%&'*+\/=?^_\x60{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(
      email
    )
  );
}
