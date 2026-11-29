import { accountFromSession, forgetSessionProvider } from "./sessionAccount";

const identityOf = (provider) => ({
  provider,
  id: `${provider}-subject`,
  identity_data: { sub: `${provider}-subject`, iss: `https://${provider}.example` },
});

// Shaped like Supabase Auth: app_metadata.provider is the first identity linked, and
// user_metadata carries the claims of the identity used for the most recent sign-in.
function sessionFor({ linked, signedInWith = linked[0], sessionId = "session-1", metadata = {} }) {
  return {
    access_token: `header.${btoa(JSON.stringify({ session_id: sessionId }))}.signature`,
    user: {
      email: "jane.doe@example.com",
      app_metadata: { provider: linked[0], providers: linked },
      user_metadata: { ...identityOf(signedInWith).identity_data, ...metadata },
      identities: linked.map(identityOf),
    },
  };
}

beforeEach(() => forgetSessionProvider());

test("names the user and the provider of a single-provider session", () => {
  expect(
    accountFromSession(sessionFor({ linked: ["google"], metadata: { name: "Jane Doe" } }))
  ).toEqual({ name: "Jane Doe", email: "jane.doe@example.com", providerName: "Google" });
  // Microsoft sign-in requests only the email scope, so there is no display name.
  expect(accountFromSession(sessionFor({ linked: ["azure"], sessionId: "session-2" }))).toEqual({
    name: "jane.doe@example.com",
    email: "jane.doe@example.com",
    providerName: "Microsoft",
  });
  expect(
    accountFromSession(sessionFor({ linked: ["linkedin_oidc"], sessionId: "session-3" }))
      .providerName
  ).toBe("LinkedIn");
});

test("shows the provider used for this sign-in, not the first one linked to the email", () => {
  const session = sessionFor({ linked: ["google", "azure"], signedInWith: "azure" });
  expect(session.user.app_metadata.provider).toBe("google");
  expect(accountFromSession(session).providerName).toBe("Microsoft");
});

test("keeps a session's provider after the user signs in elsewhere with another one", () => {
  const linked = ["google", "azure"];
  accountFromSession(sessionFor({ linked, signedInWith: "azure" }));

  // The hourly token refresh returns the user as changed by the Google sign-in on another device.
  const refreshed = sessionFor({ linked, signedInWith: "google" });
  expect(accountFromSession(refreshed).providerName).toBe("Microsoft");

  const nextSignIn = sessionFor({ linked, signedInWith: "google", sessionId: "session-2" });
  expect(accountFromSession(nextSignIn).providerName).toBe("Google");
});

test.each([
  ["a provider this app does not offer", sessionFor({ linked: ["github"] })],
  [
    "linked providers with no matching sign-in",
    sessionFor({ linked: ["google", "azure"], metadata: { sub: "someone-else" } }),
  ],
  [
    "a session without identities or a session id",
    { access_token: "opaque", user: { email: "jane.doe@example.com" } },
  ],
])("omits the provider for %s", (_case, session) => {
  expect(accountFromSession(session).providerName).toBeNull();
});
