# Stock Owner Report outreach

Open **/admin → Open outreach**. The operator signs in with the existing administrator credentials. Start with **Talks**, then **RIA**, then **Investors**. Out of Scope is for filtering and template management only. No new contact becomes eligible from research or HubSpot import alone.

## Review the starter sequences

**Email Templates** opens with Talks. Each active group starts with an introduction and two follow-ups signed Howard. Talks offers a short exercise about a shareholder’s portion of company earnings. RIA proposes a sample client review. Investors introduces SOR as a fintech company. Check the name, offers and commitments before publishing. The drafts use ordinary template controls and require no model or paid API. Existing saved, published or deliberately deleted stages remain unchanged on refresh.

| Group | Toronto start | Max new introductions per run |
| --- | --- | --- |
| Talks | 10:00 a.m. | 12 |
| RIA | 10:30 a.m. | 2 |
| Investors | 11:00 a.m. | 3 |

Runs repeat every 24 hours. The first follow-up waits five local calendar days and the second waits seven more. Missing first names use “there”. These presets are editable in **Scheduling**. Dashboard quotas apply per group to new introductions only. Due follow-ups do not count against them. Out of Scope stays empty and cannot send.

1. Open **Before sending** under the group selector. The projection assumes approval of the saved sequence. A valid email address, matching send history and express consent on file are separate checks. A positive verification flag is not required; known bounces and opt-outs remain blocked. Open **Contacts** to review holds. For consent, a trusted database operator records the recipient’s normalized email, outreach group, actual opt-in time, and proof reference in DEV table `public.c`. Record withdrawals on the latest grant; the read-only Contacts status and eligibility share these records. Prior contact notes are not migrated as consent. Confirm send history in HubSpot. A blank count is unknown.
2. Edit any stage, **Save draft** and **Preview email**. If an already published stage has pending edits, publish that revision separately before restarting. The usual manual publication and scheduling controls are still available.
3. After the server and contact checks pass, **Start Talks** opens a review of all active stages. **Approve and schedule** publishes missing stages and enables only that group in one transaction. No immediate message is submitted. The worker checks current eligibility at every run. If a review becomes stale, refresh and check it again. Switch the group off to pause it independently of research.

## Review offline

Use Node 22.18 or later with the repository dependencies installed. These checks use synthetic recipients and fake providers. The database check uses a temporary in-memory PostgreSQL engine. It creates simulated cron, Vault and HTTP functions inside that engine only.

```powershell
npm run check
deno check --config supabase/functions/deno.json supabase/functions/outreach/index.ts
deno lint supabase/functions/_shared/outreach supabase/functions/outreach
$qa = Join-Path $env:TEMP ("outreach-db-" + [guid]::NewGuid())
npm install --prefix $qa --ignore-scripts --no-audit --no-fund @electric-sql/pglite@0.6.3
node scripts/test-outreach-db.mjs $qa
```

The [mail demonstrations](../supabase/functions/_tests/outreach-mail.test.mjs) cover a Talks organizer through review, mock CRM import, permission, preview, Outlook acceptance and reply handoff, and a second conversation completing all three stages. The [research tests](../supabase/functions/_tests/outreach-research.test.mjs) exercise hosted results, local execution, limits and recovery. The [admin tests](../supabase/functions/_tests/outreach-admin.test.mjs) cover authorization, signed links, validation and simulation.

## Install after review

1. Choose an isolated test project first. Compare migration history and apply **only** the [outreach queue](../supabase/migrations/20261213093036_outreach_queue.sql) and [Vault signature verification](../supabase/migrations/20261213101017_outreach_vault_pulse.sql) migrations in order through the normal migration process. Inspect any unrelated pending migrations separately. This change does not touch financial tables or start schedules. It installs RLS-protected state, a record store, a queue and service-role-only RPCs.
2. Use the [names in the example environment file](../supabase/functions/.env.example). Set secrets only in the chosen Supabase project. Never use browser-prefixed settings for these keys. Keep the [admin credentials](admin-panel.md) and configure `ALLOWED_ORIGINS` with the exact HTTPS site origins, including the public opt-out origin. Set `OUTREACH_ENVIRONMENT` to a recognizable label. Supabase provides `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.
3. Generate separate high-entropy values of at least 32 characters for the worker signing key in Vault, `OUTREACH_UNSUBSCRIBE_SECRET` and the optional local runner. Set `OUTREACH_WORKER_VAULT=true` for in-database verification. For a local runner set `OUTREACH_RUNNER_TOKEN_SHA256` to the lowercase hex SHA-256 digest of the runner token and keep the raw token on the owner computer. Never reuse these across roles or environments. Preserve the unsubscribe key for previously sent links.
4. Deploy only the new `outreach` Edge Function to the selected project and release the corresponding web build using the usual review process. The [function configuration](../supabase/config.toml) disables gateway JWT checks for this endpoint. Its handler validates the short-lived admin HMAC, a worker credential, a restricted local-runner credential, or an encrypted address-specific unsubscribe token. Do not expose any other endpoint with this change.
5. Set `OUTREACH_PUBLIC_ORIGIN` (defaults to `APP_BASE_URL`) to the public HTTPS origin hosting [outreach-unsubscribe.html](../public/outreach-unsubscribe.html). Use the standard Supabase project URL. Verify the page works without Basic auth, the link opens without disclosing the address, and confirmation suppresses every matching record. Loading the page alone cannot suppress someone. Do not activate sending if this check fails.
6. Follow [mail setup and permissions](outreach-mail.md) for the existing HubSpot properties and the single Outlook mailbox. Configure the actual mailbox identity, sender name and physical postal address. **Sync HubSpot** reads one page and checks property definitions. Confirm a complete sync with no schema errors. Follow [research, pricing and runner setup](outreach-research.md) if desired. No Apollo enrollment or login is required.

## Switches and safeguards

All switches below are off unless set to the exact string `true`. **Pause all** defaults on. Schedules and agents default off. The admin UI cannot turn on a server switch.

| Switch | Permits |
| --- | --- |
| `OUTREACH_CRM_WRITES` | Reviewed HubSpot imports and outbox reconciliation |
| `OUTREACH_LIVE` | Mail submission when CRM writes, identity, opt-out, mailbox and all eligibility checks also pass |
| `OUTREACH_RESEARCH_ENABLED` | Discovery jobs, independent of delivery |
| `OUTREACH_PAID_ENABLED` | Metered drafting and hosted discovery with configured prices, key and budgets |
| `OUTREACH_LOCAL_ENABLED` | Research-only claims from the trusted owner computer |

Dry run describes **mail**. Leave all switches off for zero-cost review. Previews never call paid services. Discovery and drafting share UTC daily and monthly USD limits. Paid enrichment is unavailable, with an effective limit of zero. No automatic provider fallback, purchases or recharges. Every import requires human approval.

## Browser-independent operation

After authorization, enable pg_cron, pg_net, Vault and pgcrypto in the `extensions` schema. Store the exact project URL without trailing slash as `outreach_project_url` and a random signing key as `outreach_worker_token` in Vault. For example, generate the value inside the database with `encode(extensions.gen_random_bytes(48),'hex')`. Vault mode checks signatures with a service-role-only RPC and requires no copy of the key in Edge secrets. Installations using Edge verification instead must configure the matching `OUTREACH_WORKER_TOKEN` and leave Vault mode off. Restrict access to Vault and the network queue. Only short-lived, family-specific HMAC signatures go into queued headers. The worker rejects raw tokens and signatures older than 55 seconds. Deploy the matching function before installing or updating the jobs. Review and run [the opt-in scheduler script](../scripts/outreach-cron.sql) once as a trusted database operator. It registers three once-per-minute pulses for delivery, CRM and research. Check [Supabase scheduling](https://supabase.com/docs/guides/functions/schedule-functions) and [function limits](https://supabase.com/docs/guides/functions/limits) for the host. A pulse checks due work. It cannot increase a quota or independently authorize spending.

- The worker coalesces overlapping pulses, leases tasks for 130 seconds and retries interrupted work up to three attempts. Delivery and provider retries have separate durable state. Queue results expire after 14 days. The ledger, suppressions, candidates and CRM mirror persist. Restrict access and review a retention policy before importing personal data.
- Refresh Outreach to review progress. Inspect failed tasks with `select task, slot, state, attempts, finished_at from public.outreach_jobs order by slot desc limit 50`. Missing activity during idle periods is normal. Inspect cron history and HTTP status if a queued task never starts. Never include headers or decrypted secrets in reports.
- Designed for a targeted prospect list. Worker reads use a revision cache and writes update changed records. An active request still reads the contact and ledger collections. Verify runtime, memory and sync duration with representative list sizes before broadening scope.

## Pilot and cutover

1. Disable overlapping senders, Apollo and HubSpot sequences. Compare past sends, outstanding replies, bounce lists and opt-outs against the portal. Stop on unexplained differences. Prior counts without matching SOR history stay held. Never reset a count or clear evidence to bypass eligibility.
2. With delivery disabled, verify settings, review the starter drafts, preview names and footer, and inspect schedules. Test review, write access, reply tracking and opt-out with a controlled test portal and mailbox only after authorization. For the live list, confirm the specific sending basis, evidence and expiry when applicable. Review [Canadian consent guidance](https://crtc.gc.ca/eng/com500/guide.htm) and [US commercial email guidance](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business) with the responsible operator.
3. Start with Talks only, a controlled recipient, a daily introduction quota of one. Preview exclusions before saving. The default introduction quotas are 12 Talks, two RIA and three Investors per day. At steady state, three active stages could result in 51 messages per day, not counting backlog. Follow-ups have no configured daily quota. Adjust the introduction quotas only after reviewing replies, reputation and deferred work. With all group schedules off, enable the server mail switch and release **Pause all**. Wait for Outlook to sync, refresh and use the group approval switch. Confirm an accepted message, CRM count, reply cancellation, and opt-out before expanding.

## Pause or roll back

Pause all, turn off sending, CRM writes and research switches, and stop the optional owner task. A request already submitted can finish. Reconcile pending submissions against Sent Items and HubSpot before any restart. Unschedule only the outreach jobs if stopping the workers.

```sql
select cron.unschedule(jobid) from cron.job
where jobname in ('sor-outreach-delivery','sor-outreach-crm','sor-outreach-research');
```

Restore the previous panel if needed. Keep the public unsubscribe page and working unsubscribe handler, encryption key, suppression records, ledger and job cursors. Monitor the mailbox manually during downtime. Do not drop the tables, revoke opt-out access or replay a timed-out send. Resolve the cause, test with controlled accounts and review pending jobs before resuming.
