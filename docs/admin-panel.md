# Administrator panel

A separate surface at `/admin` for managing app availability, listing registered users, and deleting an account together with its data. It has its own layout (no user navigation, no footer, no user-session bootstrap) and server-side authorization.

| Environment | URL | Supabase project |
| --- | --- | --- |
| Dev | `https://stock-owner-report-dev.vercel.app/admin` (behind the Dev site's Basic auth) | `vzytznpmxesxcipiewyk` |
| Prod | `https://app.stockownerreport.com/admin` | `hlbkbudxumabzwsalzbz` |

## How access is enforced

All admin behavior lives in the `admin-users` Edge Function (`supabase/functions/admin-users/index.ts`, helpers in `supabase/functions/_shared/admin-auth.ts`). The browser never has a service-role key and never reads or writes user tables itself (`public.users` and the other private tables have RLS enabled with no policies).

1. `POST { action: "login", username, password }` checks the credentials on the server, in constant time, and returns a signed token valid for 30 minutes. Failures return a generic `401`; repeated failures return `429` (a per-instance, best-effort throttle).
2. `list`, `delete`, `get-availability`, and `set-availability` require that token in the `x-admin-token` header. The function verifies the HMAC signature and expiry before it touches the database. A missing, expired, tampered or rotated token returns `401`.
3. The page keeps the token in memory only. A refresh or a closed tab signs the administrator out.

If the three secrets below are not all set, the function answers `503` and nothing can be done through it.

## Function secrets (per environment)

Set them per Supabase project, never in the repo or in Vercel. `supabase/functions/.env.example` lists the names.

| Secret | Purpose |
| --- | --- |
| `ADMIN_USERNAME` | Administrator username |
| `ADMIN_PASSWORD` | Administrator password |
| `ADMIN_SESSION_SECRET` | Random string (16+ characters) that signs tokens. Use a different value per environment |
| `ADMIN_PROTECTED_EMAILS` | Optional, comma-separated. These accounts are listed but can never be deleted from the panel |
| `ALLOWED_ORIGINS` | Existing secret. It must include the origin that serves `/admin` |

```powershell
npx supabase secrets set --env-file <file> --project-ref <ref>
npx supabase functions deploy admin-users --project-ref <ref> --use-api
```

Rotating `ADMIN_PASSWORD` or `ADMIN_SESSION_SECRET` immediately invalidates every issued token.

## App availability

Under **App availability**, check or uncheck **Enable Enter the App** and **Enable Connect a Brokerage**, then select **Save availability**. The settings are independent and apply only to this environment, on the next page load. No Vercel redeploy is needed.

- Turning off **Enter the App** replaces the landing-page navigation with the maintenance dialog. Direct dashboard URLs still work.
- Turning off **Connect a Brokerage** disables the dashboard button and removes the brokerage option from new workspace setup. Existing accounts and reports are not changed, and portfolio uploads remain available to upload workspaces.

Apply the `create_app_availability` migration before deploying the updated function and frontend. It seeds both controls as enabled without overwriting existing values. Vercel's `/landing-settings.js` response serves only these two public flags; writes go through the authenticated `admin-users` function. The old `LANDING_IS_OFFLINE` environment variable is no longer used. Local static development enables both controls.

## What the panel shows

Per user: email, name, ID, sign-in provider, registration and last sign-in dates, workspace type with account and holding counts, and subscription status (`Paid`, `Free code`, `Expired`, `None`). The search box filters on the server by email, name, user ID, phone and Stripe customer ID. Results are the newest matches first, capped at 200 (maximum 500).

## What deleting does

The confirmation dialog names the user (email, name, ID, workspace and subscription) and requires typing the email. The server independently re-checks that email, so a stale or forged request cannot delete a different account. It removes, in this order:

1. the workspace's `workspace_holdings`
2. the workspace's `workspace_accounts`
3. the `workspaces` row
4. the `public.users` row (profile, subscription and access-code fields)
5. `password_reset_tokens` for the email
6. the Supabase Auth user

The data goes first and the sign-in account last. If a step fails, the response names what was already removed, the user stays listed, and the deletion can simply be retried.

The user's browsers are wiped too, the next time the site is open there. Each browser remembers the account that owns its cached data (`sor_data_owner` in `localStorage`, kept across sign-out) and, on page load, when the tab becomes visible again (at most once a minute) and whenever its session ends, asks the `account-status` Edge function whether that account still exists. Only a definite "not found" from Supabase Auth counts; network or server errors keep the data. On a deletion, [deletedAccountService.js](../src/services/deletedAccountService.js) ends the local session, resets the stores, clears `localStorage` and `sessionStorage` (cached accounts, holdings, SnapTrade credentials, consent and report caches) and reloads the page. `account-status` takes only an account id and returns only `{ deleted }`, because a deleted account's own session no longer works.

Not removed, and stated in the dialog:

- The Stripe customer and subscription. **Deleting a paying user does not cancel or refund their subscription**; cancel it in Stripe. The dialog shows a prominent warning for active paid subscriptions.
- Brokerage connections held by SnapTrade (`snaptrade_users` has no link to the user's email).

A later Stripe webhook for a still-active subscription can recreate a profile row.

## Outreach

Open **Outreach** between the availability controls and registered users. It shares the admin session and uses its own server-side endpoint. See the [Outreach operator guide](outreach.md) before configuring providers or scheduling any work.

## Prod notes

Prod's Vercel Git link is disconnected, so the panel reaches Prod only through a manual deploy (see the README). Dev's schema is the reference. The user management actions tolerate Prod lacking `users.stripe_customer_id` (then inferring payment from `subscription_interval`) and a missing `password_reset_tokens` table.
