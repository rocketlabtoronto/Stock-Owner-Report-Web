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

afterEach(() => {
  delete process.env.BASIC_AUTH_ENABLED;
  delete process.env.BASIC_AUTH_USER;
  delete process.env.BASIC_AUTH_PASSWORD;
  delete process.env.LANDING_IS_OFFLINE;
});

test.each([
  ["true", "window.isOffline = true;"],
  ["false", "window.isOffline = false;"],
  [undefined, "window.isOffline = false;"],
])("serves landing settings for %s", async (setting, expected) => {
  if (setting !== undefined) process.env.LANDING_IS_OFFLINE = setting;
  const response = middleware(request("/landing-settings.js"));
  expect(await response.text()).toBe(expected);
  expect(response.headers.get("cache-control")).toBe("no-store");
});

test("settings do not bypass Dev basic authentication", () => {
  process.env.BASIC_AUTH_ENABLED = "true";
  process.env.BASIC_AUTH_USER = "user";
  process.env.BASIC_AUTH_PASSWORD = "password";
  expect(middleware(request("/landing-settings.js")).status).toBe(401);
});

test("other routes continue through middleware", () => {
  middleware(request("/brokeragesAndAccounts"));
  expect(next).toHaveBeenCalledTimes(1);
});
