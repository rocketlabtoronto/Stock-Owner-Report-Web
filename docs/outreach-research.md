# Outreach research and AI

All switches start off. Outreach **Pause all** also blocks new research, AI drafts and HubSpot approvals. Sending, CRM writes and paid use have separate server switches. A dry-run **mail** indicator alone does not disable independently authorized AI or CRM activity. Leave all these switches off during local testing.

## Owner setup after review

1. Sync HubSpot contacts before discovery. Review any schema or freshness warnings. Keep sending schedules paused.
2. Decide on a research method per agent. Set `OUTREACH_RESEARCH_ENABLED=true` on the Edge Function only when ready. Configure the desired method below. The worker must be scheduled even for **Run once**. It reads approved work on its next research tick.
3. In **Exploration → Edit limits**, set daily searches, candidates and minutes. Hosted calls also require positive token and USD limits. Set per-run limits in the agent settings. Saving a budget clears the provider billing/configuration hold, so first resolve its cause. Usage is retained.
4. Release **Pause all** only after checking other schedules. Start with a single Talks run. Review every result, including the source, organizer role, actual public address and fit. A citation and quoted email are evidence for a human to check. The system does not independently establish identity or permission. Reject questionable records. Address edits must match the evidence.
5. Enable CRM writes separately for **Approve for HubSpot**. Approval creates an unverified contact or links an existing identity. Existing records are preserved. Check sync before retrying a failed import. Record a permitted outreach basis before considering a send. A positive verification flag is not required; known bounces remain blocked.

### Scheduling and inventory

- Choose Talks first, then RIA, then Investors. Each agent can be off, run once or use its own schedule. **Run once** uses saved settings outside normal hours if requested. **Stop** cancels current work. Switch off to also prevent future runs. An already submitted request may still be billed.
- Daily starts at the active window opening. Hourly and custom intervals start there too. Selected times use a comma-separated list of local times. The end is exclusive. Equal start and end mean 24 hours. A daylight saving gap skips nonexistent slots. Repeated wall times run once.
- **Daily Local Codex** waits for the owner computer to claim the task. If the computer sleeps through a 9 AM opening and wakes at noon, the first claim starts the timer and reserves usage then. A heartbeat alone consumes nothing. The opportunity expires when active hours end or the agent's local date changes, whichever comes first. Missed days never accumulate. Use **Stop** to cancel the waiting slot or switch off the agent to prevent future slots. Other frequencies and **Run once** retain their original time limits.
- Continuous checks every 15 minutes within active hours. It queries eligible, unsent inventory before discovery and includes pending reviews in the supply calculation. Target supply is the ceiling of days × 24 × introductions / interval hours. Twelve daily introductions × three days gives 36. With zero introductions set an override or use a manual run.
- The low-cost preset permits one daily run, at most ten minutes and five candidates. One batch can add up to five results. Discovery stops for limits, adequate inventory, a disabled agent, canceled run or repeated empty batches. Empty continuous runs back off. Duplicate manual requests can reuse recent results for five minutes. Recent organizations are sent as exclusions. Rejected addresses remain deduplicated.
- Runtime is a ceiling. A hosted request reserves one minute. A Local Codex task reserves up to three minutes for a search of up to 140 seconds and reporting, limited by remaining time and daily minutes. A completed task counts actual minutes rounded up. An interrupted task keeps its reservation. The next tick resumes a longer run, without holding an HTTP request open. The server rejects expired or replayed claims. No paid enrichment endpoint or auto-import is enabled.

### Hosted API

Use a dedicated project key in `OUTREACH_OPENAI_KEY`. Choose a low-cost model that supports [Responses web search](https://developers.openai.com/api/docs/guides/tools-web-search) and Structured Outputs. Set its exact identifier in both `OUTREACH_OPENAI_MODEL` and `OUTREACH_OPENAI_PRICED_MODEL`. Verify the [current provider rates](https://developers.openai.com/api/docs/pricing) first and set these positive conservative prices.

| Server setting | Unit |
| --- | --- |
| `OUTREACH_OPENAI_INPUT_PER_M` | USD per million input tokens |
| `OUTREACH_OPENAI_OUTPUT_PER_M` | USD per million output tokens |
| `OUTREACH_OPENAI_SEARCH_USD` | USD per single web search tool call, not per thousand |

`OUTREACH_PAID_ENABLED=true` permits metered operations only within saved limits. A hosted search reserves 131,000 tokens (128k context plus 3k output) and a tool fee. Allow that much headroom in both daily and per-run token limits. Each search allows one built-in tool call. The reservation includes the extra fixed input block on applicable mini models. Only cited HTTPS links pass the hosted source check. Drafting uses the selected templates and instructions without search or CRM data. Never put credentials or private data into instructions.

Drafts and searches share atomic daily and calendar-month USD limits in UTC. SOR adjusts reservations using reported token usage and tool calls. Unknown outcomes retain the conservative reservation. USD figures are estimates based on configured rates. They are not account balances. Compare with billing reports and review rates whenever changing models. Cost per approval divides the current month's estimated usage, including drafts, by approvals this month. No [subscription credit](https://developers.openai.com/api/docs/guides/chatgpt-api-credits) is assumed. The app never purchases or recharges credits. For a provider billing hold, check the project, billing and prices before resaving limits. Email schedules and manual editing work without hosted AI.

### Local Codex

This optional path consumes the owner's signed-in plan. It never switches to metered API calls. Use a trusted dedicated OS account, a current [non-interactive Codex CLI](https://developers.openai.com/codex/noninteractive/) and Node 22.18 or later. The CLI must support read-only sandboxing, native search, isolated configuration and structured JSON output.

1. Set a dedicated absolute `CODEX_HOME`, without user instructions, hooks, MCP servers or API keys. Sign in interactively with ChatGPT using the CLI on that machine. Confirm `codex login status` reports ChatGPT. Keep this sign-in on that computer. Use `OUTREACH_CODEX_EXE` for an absolute native executable path if needed.
2. On the server, set `OUTREACH_LOCAL_ENABLED=true` and `OUTREACH_RUNNER_TOKEN_SHA256` with the lowercase hex digest of the computer’s random `OUTREACH_RUNNER_TOKEN` of at least 32 characters. The digest takes precedence over an older server-side token. Keep it distinct from the worker secret. On the computer, supply this token and `SUPABASE_URL` via a protected task environment. Never put tokens in prompts, CLI arguments or tracked files.
3. Use the **Local Codex** method with shared search, candidate and minute caps and positive per-run search, candidate and duration limits. Local searches count one bounded CLI task each. The CLI may make multiple native search calls within a task. Hosted token and USD counters do not measure signed-in plan usage.
4. Schedule `node scripts/outreach-local.mjs` once per minute in the checkout with overlapping invocations disabled. Each invocation claims at most one due task. The runner passes a restricted environment without SOR or provider tokens to a temporary read-only workspace with shell, plugins and apps disabled. It accepts only structured candidates and repeats validation server-side. No result can trigger an import or send.
5. Check the heartbeat and status in Exploration. After three minutes without contact the runner is offline. Sign in again if authentication expires. A plan-limit report pauses new claims for an hour. Stop the OS task and remove the runner fingerprint and any legacy server token to disconnect. No unattended execution or account access is needed for the offline tests.

## Offline verification

Run `node --test supabase/functions/_tests/outreach-research.test.mjs`. Tests use a controlled clock, fake responses, a simulated CLI and synthetic contacts. Leave server secrets and spending disabled. Verify real web search, pricing, signed-in CLI behavior and HubSpot permissions in an explicitly authorized pilot before routine use.
