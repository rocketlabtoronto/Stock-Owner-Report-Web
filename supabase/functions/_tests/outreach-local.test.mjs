import assert from "node:assert/strict";
import { test } from "node:test";
import { tmpdir } from "node:os";
import { runOnce } from "../../../scripts/outreach-local.mjs";

test("local research obeys the task deadline and retains only supported evidence", async () => {
  const env = {
    SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
    CODEX_HOME: tmpdir(),
    OUTREACH_RUNNER_TOKEN: "t".repeat(48),
  };
  const item = {
    firstName: "Jane",
    lastName: "Doe",
    title: "Program chair",
    company: "Example Club",
    email: "chair@club.example",
    fit: "Investor education",
    source: "https://club.example/program",
    evidence: "Chair Jane Doe, chair@club.example",
  };
  for (const timeoutMs of [29000, 140000, 300000]) {
    const task = { id: "test", group: "talks", prompt: "Test", limit: 1, timeoutMs };
    const calls = [];
    await runOnce(
      env,
      async (_url, opts) => {
        calls.push(JSON.parse(opts.body));
        return Response.json({ task });
      },
      (_bin, args, options) => {
        if (args[0] === "login") return { status: 0, stderr: "Logged in using ChatGPT" };
        assert.equal(options.timeout, Math.min(timeoutMs, 140000));
        assert.equal(options.env.OUTREACH_RUNNER_TOKEN, undefined);
        const candidates = [{ ...item, evidence: "No email" }, item, item];
        return { status: 0, stdout: JSON.stringify({ candidates }) };
      }
    );
    assert.deepEqual(calls, [
      { action: "claim" },
      { action: "complete", id: task.id, group: "talks", records: [item] },
    ]);
  }
});
