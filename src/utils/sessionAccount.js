// Describes a Supabase Auth session for the header: who is signed in, and with which provider.

// Supabase provider ids offered by the sign-in flow (WORKSPACE_PROVIDERS) and their names.
const PROVIDER_NAMES = new Map([
  ["google", "Google"],
  ["azure", "Microsoft"],
  ["linkedin_oidc", "LinkedIn"],
]);
const SESSION_PROVIDER_KEY = "sor_session_provider";

const clean = (value) => (typeof value === "string" ? value.trim() : "");
const unique = (values) => [...new Set(values)];

// Supabase links sign-ins that share an email to one user, and app_metadata.provider only names
// the first provider linked. Every sign-in copies its identity's claims into user_metadata, so
// the identity with the same subject is the one that signed in last.
function lastSignInProvider(user) {
  const identities = (user.identities || []).filter((identity) => identity?.provider);
  const linked = identities.length
    ? unique(identities.map((identity) => identity.provider))
    : [].concat(user.app_metadata?.providers ?? user.app_metadata?.provider ?? []);
  if (linked.length <= 1) return linked[0] || null;

  const { sub, iss } = user.user_metadata || {};
  const used = unique(
    identities
      .filter(
        ({ identity_data: data }) =>
          sub && data?.sub === sub && (!iss || !data.iss || data.iss === iss)
      )
      .map((identity) => identity.provider)
  );
  return used.length === 1 ? used[0] : null;
}

function sessionIdOf(session) {
  try {
    const payload = session.access_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(payload)).session_id || null;
  } catch {
    return null;
  }
}

function readRememberedProvider() {
  try {
    return JSON.parse(localStorage.getItem(SESSION_PROVIDER_KEY)) || {};
  } catch {
    return {};
  }
}

// The provider that started this session. It is remembered against the session id because the
// session's copy of the user is refreshed hourly, and would otherwise pick up a later sign-in
// with another provider on a different device.
function sessionProvider(session) {
  const sessionId = sessionIdOf(session);
  const remembered = readRememberedProvider();
  if (sessionId && remembered.sessionId === sessionId) return remembered.provider;

  const provider = lastSignInProvider(session.user);
  if (sessionId && provider) {
    try {
      localStorage.setItem(SESSION_PROVIDER_KEY, JSON.stringify({ sessionId, provider }));
    } catch {
      // Storage unavailable: the provider is worked out from the session again next time.
    }
  }
  return provider;
}

export function forgetSessionProvider() {
  try {
    localStorage.removeItem(SESSION_PROVIDER_KEY);
  } catch {
    // Storage unavailable: nothing was remembered.
  }
}

// providerName is null when the session does not identify a provider this app offers.
export function accountFromSession(session) {
  const { user } = session;
  const metadata = user.user_metadata || {};
  const email = clean(user.email);
  return {
    name: clean(metadata.full_name) || clean(metadata.name) || email,
    email,
    providerName: PROVIDER_NAMES.get(sessionProvider(session)) || null,
  };
}
