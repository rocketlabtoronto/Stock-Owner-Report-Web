// Owner-operated, one lease per invocation. Schedule this script every minute.
// Only the parent process can talk to SOR. Never forward API or runner credentials.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  searchSchema,
  validateCandidate,
} from "../supabase/functions/_shared/outreach/research-provider.ts";

export function isolatedEnv(env) {
  const safe = {};
  for (const name of [
    "Path",
    "PATH",
    "SystemRoot",
    "SYSTEMROOT",
    "WINDIR",
    "HOME",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "TEMP",
    "TMP",
    "LANG",
    "CODEX_HOME",
  ]) {
    if (env[name]) safe[name] = env[name];
  }
  return safe;
}

export async function runOnce(env, request = fetch, invoke = spawnSync) {
  const { OUTREACH_RUNNER_TOKEN: token, SUPABASE_URL: base, CODEX_HOME: home } = env;
  if (
    !token ||
    token.length < 32 ||
    !home ||
    !isAbsolute(home) ||
    !/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(base)
  )
    throw new Error("Missing or invalid runner configuration.");
  const url = new URL("/functions/v1/outreach", base);
  async function post(body) {
    const response = await request(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-outreach-runner": token },
      redirect: "error",
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error("Runner request failed.");
    return response.json();
  }
  const executable =
    env.OUTREACH_CODEX_EXE || (process.platform === "win32" ? "codex.exe" : "codex");
  if (env.OUTREACH_CODEX_EXE && !isAbsolute(executable))
    throw new Error("Supply an absolute CLI path.");
  const dir = mkdtempSync(join(tmpdir(), "sor-search-"));
  try {
    const options = {
      cwd: dir,
      env: isolatedEnv(env),
      shell: false,
      windowsHide: true,
      encoding: "utf8",
      maxBuffer: 524288,
      timeout: 8000,
      killSignal: "SIGKILL",
    };
    const auth = invoke(executable, ["login", "status"], options);
    if (auth.status !== 0 || !/logged in using chatgpt/i.test(auth.stdout + auth.stderr)) {
      await post({ action: "report", status: auth.error ? "Runner error" : "Sign-in required" });
      return;
    }
    const { task } = await post({ action: "claim" });
    if (!task) return;
    const schema = join(dir, "prospects.json");
    writeFileSync(schema, JSON.stringify(searchSchema), { mode: 0o600 });
    const result = invoke(
      executable,
      [
        "--search",
        "exec",
        "--skip-git-repo-check",
        "--ephemeral",
        "--ignore-user-config",
        "--ignore-rules",
        "--sandbox",
        "read-only",
        "--disable",
        "shell_tool",
        "--disable",
        "plugins",
        "--disable",
        "apps",
        "--disable",
        "multi_agent",
        "--output-schema",
        schema,
        "-",
      ],
      { ...options, input: task.prompt, timeout: Math.max(1, Math.min(140000, task.timeoutMs)) }
    );
    if (result.status !== 0) {
      const status = /plan limit|usage limit|rate.limit|quota/i.test(result.stderr)
        ? "Plan limit"
        : /authentication|log in|expired|sign in/i.test(result.stderr)
        ? "Sign-in required"
        : "Runner error";
      await post({ action: "report", status });
      return;
    }
    let records;
    try {
      const { candidates } = JSON.parse(result.stdout);
      if (!Array.isArray(candidates)) throw new Error("Expected a list of candidates.");
      records = [];
      for (const item of candidates) {
        if (records.length >= task.limit) break;
        try {
          records.push(validateCandidate(item));
        } catch {
          // One unsupported source should not discard other candidates with valid evidence.
        }
      }
    } catch {
      await post({ action: "report", status: "Runner error" });
      return;
    }
    await post({ action: "complete", id: task.id, group: task.group, records });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runOnce(process.env).catch(() => {
    console.error("Research runner failed. Check configuration, access and task expiration.");
    process.exitCode = 1;
  });
}
