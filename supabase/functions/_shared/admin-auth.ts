// Business purpose: gate the administrator panel behind a server-held username/password and a
// short-lived signed session token. The secrets exist only as Edge Function secrets; nothing in
// the browser bundle or the database can mint a token.
const encoder = new TextEncoder();

export const ADMIN_TOKEN_TTL_MS = 30 * 60 * 1000;
export const MIN_SESSION_SECRET_LENGTH = 16;

export type AdminConfig = {
  username: string;
  password: string;
  sessionSecret: string;
};

export function readAdminConfig(get: (key: string) => string | undefined): AdminConfig | null {
  const username = get("ADMIN_USERNAME") ?? "";
  const password = get("ADMIN_PASSWORD") ?? "";
  const sessionSecret = get("ADMIN_SESSION_SECRET") ?? "";
  if (!username || !password || sessionSecret.length < MIN_SESSION_SECRET_LENGTH) return null;
  return { username, password, sessionSecret };
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

async function digest(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}

// Hashing first gives equal-length inputs, and both fields are always compared so response time
// does not reveal whether the username or the password was the wrong one.
export async function verifyAdminCredentials(
  config: AdminConfig,
  username: unknown,
  password: unknown
): Promise<boolean> {
  const [givenUser, givenPassword, expectedUser, expectedPassword] = await Promise.all([
    digest(typeof username === "string" ? username : ""),
    digest(typeof password === "string" ? password : ""),
    digest(config.username),
    digest(config.password),
  ]);
  const userOk = bytesEqual(givenUser, expectedUser);
  const passwordOk = bytesEqual(givenPassword, expectedPassword);
  return userOk && passwordOk;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string) {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) return null;
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  try {
    return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

// The password is part of the key, so rotating it invalidates every outstanding token.
function signingKey(config: AdminConfig, usage: KeyUsage[]): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(`${config.sessionSecret}\n${config.password}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    usage
  );
}

export async function signAdminToken(
  config: AdminConfig,
  now: number = Date.now()
): Promise<{ token: string; expiresAt: number }> {
  const expiresAt = now + ADMIN_TOKEN_TTL_MS;
  const payload = toBase64Url(encoder.encode(JSON.stringify({ sub: "admin", iat: now, exp: expiresAt })));
  const signature = await crypto.subtle.sign("HMAC", await signingKey(config, ["sign"]), encoder.encode(payload));
  return { token: `v1.${payload}.${toBase64Url(new Uint8Array(signature))}`, expiresAt };
}

export async function verifyAdminToken(
  config: AdminConfig,
  token: string | null | undefined,
  now: number = Date.now()
): Promise<boolean> {
  const [version, payload, signature, ...extra] = (token ?? "").split(".");
  if (version !== "v1" || !payload || !signature || extra.length) return false;
  const signatureBytes = fromBase64Url(signature);
  if (!signatureBytes) return false;
  const valid = await crypto.subtle.verify(
    "HMAC",
    await signingKey(config, ["verify"]),
    signatureBytes,
    encoder.encode(payload)
  );
  if (!valid) return false;
  const decoded = fromBase64Url(payload);
  if (!decoded) return false;
  try {
    const claims = JSON.parse(new TextDecoder().decode(decoded));
    return claims?.sub === "admin" && typeof claims.exp === "number" && claims.exp > now;
  } catch {
    return false;
  }
}

// Best-effort, per-instance brute-force limit: one bucket per client plus a shared bucket, so
// rotating client addresses cannot bypass it. Successful sign-ins clear only the client bucket.
export function createLoginThrottle({
  maxFailures = 5,
  globalMaxFailures = 30,
  windowMs = 15 * 60 * 1000,
  maxKeys = 1000,
}: { maxFailures?: number; globalMaxFailures?: number; windowMs?: number; maxKeys?: number } = {}) {
  const failures = new Map<string, number[]>();
  const GLOBAL = "*";

  const recent = (key: string, now: number) => {
    const kept = (failures.get(key) ?? []).filter((time) => now - time < windowMs);
    if (kept.length) failures.set(key, kept);
    else failures.delete(key);
    return kept;
  };
  const retryAfter = (times: number[], now: number) =>
    Math.max(1, Math.ceil((times[0] + windowMs - now) / 1000));

  return {
    check(key: string, now: number = Date.now()): { blocked: boolean; retryAfterSeconds: number } {
      const own = recent(key, now);
      const shared = recent(GLOBAL, now);
      if (own.length >= maxFailures) return { blocked: true, retryAfterSeconds: retryAfter(own, now) };
      if (shared.length >= globalMaxFailures) return { blocked: true, retryAfterSeconds: retryAfter(shared, now) };
      return { blocked: false, retryAfterSeconds: 0 };
    },
    fail(key: string, now: number = Date.now()) {
      if (failures.size >= maxKeys && !failures.has(key)) {
        for (const candidate of failures.keys()) {
          if (candidate !== GLOBAL) {
            failures.delete(candidate);
            break;
          }
        }
      }
      failures.set(key, [...recent(key, now), now]);
      failures.set(GLOBAL, [...recent(GLOBAL, now), now]);
    },
    reset(key: string) {
      failures.delete(key);
    },
  };
}
