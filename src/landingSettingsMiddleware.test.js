/** @jest-environment node */
jest.mock("@vercel/functions", () => ({ next: jest.fn() }));

global.Response = class {
  constructor(body, options = {}) {
    this.body = body;
    this.status = options.status || 200;
    this.headers = new Map(Object.entries(options.headers || {}).map(([key, value]) => [key.toLowerCase(), value]));
  }

  async text() {
    return this.body;
  }
};
const middleware = require("../middleware").default;
const { next } = require("@vercel/functions");
const request = (path) => ({ url: `https://example.com${path}`, headers: new Map() });
const originalFetch = global.fetch;

beforeEach(() => {
  process.env.REACT_APP_SUPABASE_URL = "https://example.supabase.co";
  process.env.REACT_APP_SUPABASE_ANON_KEY = "placeholder";
  global.fetch = jest.fn();
});

afterEach(() => {
  delete process.env.BASIC_AUTH_ENABLED;
  delete process.env.BASIC_AUTH_USER;
  delete process.env.BASIC_AUTH_PASSWORD;
  global.fetch = originalFetch;
  jest.restoreAllMocks();
});

test.each([
  [true, false],
  [false, true],
])("serves both availability flags (entry %s, brokerage %s)", async (enterAppEnabled, brokerageEnabled) => {
  global.fetch.mockResolvedValue({
    ok: true,
    json: async () => [{ enter_app_enabled: enterAppEnabled, brokerage_connection_enabled: brokerageEnabled }],
  });
  const response = await middleware(request("/landing-settings.js"));
  expect(response.status).toBe(200);
  expect(global.fetch).toHaveBeenCalledWith(
    "https://example.supabase.co/rest/v1/app_availability?select=enter_app_enabled,brokerage_connection_enabled",
    expect.objectContaining({ headers: { apikey: "placeholder", "Accept-Profile": "public" } })
  );
  expect(await response.text()).toBe(
    `window.isOffline = ${!enterAppEnabled};\nwindow.brokerageConnectionEnabled = ${brokerageEnabled};`
  );
  expect(response.headers.get("cache-control")).toBe("no-store");
});

test("does not publish enabled settings if configuration cannot be loaded", async () => {
  const log = jest.spyOn(console, "error").mockImplementation(() => {});
  global.fetch.mockResolvedValue({ ok: true, json: async () => [] });
  const response = await middleware(request("/landing-settings.js"));
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain("window.");
  expect(log).toHaveBeenCalled();
});

test("settings do not bypass Dev basic authentication", () => {
  process.env.BASIC_AUTH_ENABLED = "true";
  process.env.BASIC_AUTH_USER = "user";
  process.env.BASIC_AUTH_PASSWORD = "password";
  expect(middleware(request("/landing-settings.js")).status).toBe(401);
  expect(global.fetch).not.toHaveBeenCalled();
});

test("only the static opt-out page is public on protected DEV", () => {
  process.env.BASIC_AUTH_ENABLED = "true";
  process.env.BASIC_AUTH_USER = "user";
  process.env.BASIC_AUTH_PASSWORD = "password";
  for (const method of ["GET", "HEAD"]) {
    middleware({ ...request("/outreach-unsubscribe.html"), method });
  }
  for (const path of ["/admin", "/", "/outreach-unsubscribe.html/extra", "/outreach-unsubscribe.html.bak"]) {
    expect(middleware({ ...request(path), method: "GET" }).status).toBe(401);
  }
  expect(middleware({ ...request("/outreach-unsubscribe.html"), method: "POST" }).status).toBe(401);
  expect(next).toHaveBeenCalledTimes(2);
  expect(global.fetch).not.toHaveBeenCalled();
});

test("other routes continue through middleware", () => {
  middleware(request("/brokeragesAndAccounts"));
  expect(next).toHaveBeenCalledTimes(1);
});
