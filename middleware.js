import { next } from "@vercel/functions";

// Vercel Routing Middleware. It only gates deployments whose project sets BASIC_AUTH_ENABLED=true
// (the Dev project), so Production stays public. Credentials live in Vercel environment variables,
// never in the repository or the browser bundle.

const encoder = new TextEncoder();

// Compares every byte so response time does not reveal how much of a guess was correct.
function safeEqual(actual, expected) {
  const a = encoder.encode(actual);
  const b = encoder.encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

function readCredentials(request) {
  const header = request.headers.get("authorization") ?? "";
  const [scheme, encoded] = header.split(" ");
  if (scheme?.toLowerCase() !== "basic" || !encoded) return null;
  try {
    const decoded = atob(encoded);
    const separator = decoded.indexOf(":");
    if (separator < 0) return null;
    return { user: decoded.slice(0, separator), password: decoded.slice(separator + 1) };
  } catch {
    return null;
  }
}

async function serveLandingSettings() {
  const url = process.env.REACT_APP_SUPABASE_URL;
  const key = process.env.REACT_APP_SUPABASE_ANON_KEY;
  const headers = { "Cache-Control": "no-store" };
  try {
    if (!url || !key) throw new Error("Missing public Supabase configuration");
    const response = await fetch(
      `${url}/rest/v1/app_availability?select=enter_app_enabled,brokerage_connection_enabled`,
      { headers: { apikey: key, "Accept-Profile": "public" }, signal: AbortSignal.timeout(3000) }
    );
    if (!response.ok) throw new Error(`Availability lookup failed (${response.status})`);
    const [settings] = await response.json();
    if (
      typeof settings?.enter_app_enabled !== "boolean" ||
      typeof settings?.brokerage_connection_enabled !== "boolean"
    ) throw new Error("Invalid availability settings");

    return new Response(
      `window.isOffline = ${!settings.enter_app_enabled};\n` +
        `window.brokerageConnectionEnabled = ${settings.brokerage_connection_enabled};`,
      { headers: { ...headers, "Content-Type": "application/javascript; charset=utf-8" } }
    );
  } catch (error) {
    console.error("Could not load app availability:", error);
    return new Response("App availability is temporarily unavailable.", { status: 503, headers });
  }
}

export default function middleware(request) {
  // Recipients must be able to open this static page without a DEV login.
  // Only a separate, token-validated POST to the Edge Function can opt someone out.
  const path = new URL(request.url).pathname;
  if (path === "/outreach-unsubscribe.html" && ["GET", "HEAD"].includes(request.method)) return next();
  if (process.env.BASIC_AUTH_ENABLED === "true") {
    const expectedUser = process.env.BASIC_AUTH_USER;
    const expectedPassword = process.env.BASIC_AUTH_PASSWORD;
    if (!expectedUser || !expectedPassword) {
      return new Response("Basic auth is enabled but not configured.", { status: 500 });
    }

    const credentials = readCredentials(request);
    const userOk = safeEqual(credentials?.user ?? "", expectedUser);
    const passwordOk = safeEqual(credentials?.password ?? "", expectedPassword);
    if (!credentials || !userOk || !passwordOk) {
      return new Response("Authentication required.", {
        status: 401,
        headers: {
          "WWW-Authenticate": 'Basic realm="Stock Owner Report Dev", charset="UTF-8"',
          "Cache-Control": "no-store",
        },
      });
    }
  }

  if (path === "/landing-settings.js") return serveLandingSettings();

  return next();
}
