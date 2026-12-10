# Application architecture

This is the implementation guide for the dashboard's business rules and integrations. Setup, configuration, checks, and deployment are in the root [README](../README.md).

## Pages and access

[routes.js](../src/routes.js) lazy-loads React pages. [public/index.html](../public/index.html) sends `/` and `/index.html` to the [landing page](../public/landing_page.html). Within React, default and unknown paths redirect to `/brokeragesAndAccounts`.

Dashboard routes are public. Financial statements show the first five rows for anyone without a subscription, signed in or not. When there are more than five rows, the remaining rows and the pinned totals are blurred, and the report offers **Subscribe**. A signed-in account with a paid, unexpired subscription sees the full report (see [Sign-in and subscriptions](#sign-in-and-subscriptions)).

## Accounts and statements

[AddBrokerageDialog](../src/layouts/brokeragesAndAccounts/AddBrokerageDialog.js) offers SnapTrade or the [CSV template](../public/template.csv). The [CSV parser](../src/services/parseBrokerageCsvService.js) expects account key/value rows, a blank separator, then Symbol, Market, and Quantity holdings columns.

[useAppStore](../src/stores/store.js) maintains accounts and their holdings, persisted in `app-storage`. **Unlink Brokerage** uses `clearBrokerageAccounts` in [workspaceService.js](../src/services/workspaceService.js) to remove the matching brokerage-connected accounts from memory and browser storage, clear a removed report selection, and invalidate in-flight workspace loads. Other brokerages and Excel uploads are kept. Removing the last brokerage also clears the connection timestamp and the browser's SnapTrade credential pair (`auth-storage`). This is a browser-only action: saved workspace data is not deleted and can load again on refresh or sign-in; sign-out continues to keep cached data. [accountModel.js](../src/layouts/brokeragesAndAccounts/accountModel.js) calculates balances; [useAccountBalances](../src/layouts/brokeragesAndAccounts/useAccountBalances.js) loads shared quotes and ignores stale responses. An account whose holdings have no quote shows `N/A`, not `$0`.

Every import path (SnapTrade, brokerage CSV, Excel upload) stores the same account shape, defined in [portfolioSchema.js](../src/utils/portfolioSchema.js): `{ Account: "<Financial Institution> - <Account>", bank, holdings: [{ Symbol, Market, Quantity }] }`. `bank` is the logo identifier from `inferBankFromName`, and `Market` is the holding's exchange code. That module also owns the two market rules both models share:

- **Supported markets** are NASDAQ, NYSE, and TSX. An account is available for analysis only when every holding is on a supported market.
- **Company data is looked up by exchange as well as ticker**, because tickers repeat across exchanges (`T` is AT&T in the US and TELUS on TSX). NASDAQ and NYSE listings are read from `dashboard.financials` under `exchange = 'US'`; TSX listings are fetched on demand from Atlantis Data Solutions (below). Holdings on an unrecognized market keep the older ticker-only lookup.

Each account is one report. The account tabs ([AccountSelector](../src/layouts/financialStatements/AccountSelector.jsx)) select it, and the selection lives in [useReportAccountStore](../src/stores/useReportAccountStore.js) so the Balance Sheet and Income Statement always show the same account. Two accounts at the same institution are separate reports even when they hold the same ticker.

Both financial pages use [FinancialStatement](../src/layouts/financialStatements/FinancialStatement.jsx), its shared loading hook and calculation model, and the columns/tags in [reports.js](../src/layouts/financialStatements/reports.js). The compact report header keeps Export and **About this report** together; the explanation is collapsed by default so the holdings table has more room. The model selects the newest fiscal-year value for each required tag:

```text
prorated metric = metric value / shares outstanding * quantity held
```

The tables use compact columns and wrapped headings to fit typical desktop screens without horizontal scrolling. Amount and total widths are measured so their digits remain visible; unusually large values or narrow screens can still scroll horizontally. Long company names may be ellipsized, but their ticker remains visible and the full name is available in the tooltip.

Every account's report, in both workflows, shows three holding columns before the prorated figures:

- **Shares Owned** is the quantity held in the selected account, displayed as a whole number (a fractional holding is rounded for display only).
- **Ownership Share** is `~ 1 in X shares`, where X is shares outstanding divided by the exact quantity held, rounded to a whole number. 250 shares of a company with 1,000,000 outstanding reads `~ 1 in 4,000 shares`.
- **Currency** is the currency that row's amounts are in.

These strings are produced once, in `createFinancialRow`, so the tables and the exports cannot disagree. Missing or invalid values remain `N/A`. [supabaseService](../src/services/supabaseService.js) reads `dashboard.financials` and `dashboard.stock_prices`. [pdfExportService](../src/services/pdfExportService.js) handles exports.

Company labels use an available provider or holding name, then a bundled snapshot of the SEC's public NASDAQ/NYSE issuer directory, matched by exchange and ticker. When no name is known, the ticker appears once. Update the snapshot with `node scripts/update-sec-company-names.cjs`; the script downloads the full public directory without sending portfolio holdings. TSX names come from Atlantis, not the U.S. directory. Company logos are shown when a holding supplies a local `companyLogo` path under `/logos/companies/`; no company-logo catalog is currently configured.

### TSX financial statements (Atlantis Data Solutions)

`useFinancialStatement` routes each company lookup by exchange: U.S. listings go to `supabaseService.getFinancials` as before, and TSX listings go to [atlantisService](../src/services/atlantisService.js). Both feed the same `loadFinancialRows`/`createFinancialRow`, so the layout, account tabs, editing, and exports are identical.

- **Server proxy.** The browser calls the `atlantis-financials` Edge Function (`GET ?ticker=RY&period=annual`), which calls Atlantis with the `ATLANTIS_API_KEY` secret and returns only the latest annual period's statement lines. The key never reaches the browser. The function has no database client: neither the Atlantis data nor any calculated report value is written to Supabase. Without the secret it uses Atlantis's keyless tier (100 requests per hour).
- **Session cache.** Each answer is stored in `sessionStorage` under `sor:atlantis:v3:<TICKER>:<period>` and checked before any request, so a page refresh, an account tab, the other report, or a share-count edit reuses it and recalculates locally. One company held in several accounts is fetched once; each account's figures use that account's quantity. A "not covered" answer is cached too. A failed request (rate limit, outage) is not cached and is retried the next time the report loads.
- **Ticker resolution.** A brokerage connection reports TSX symbols with a `.TO` suffix (`RY.TO`); `atlantisService` removes it, so `RY.TO` and an uploaded `RY` are one issuer and one cache entry. Atlantis resolves `<symbol>.TO` (class shares as `GIB-A.TO`) only for companies it files under their TSX symbol. Companies it files under a U.S. ticker are mapped in `TSX_ALIASES` in the function by LEI and confirmed by company name; add entries there as needed. Anything else is reported as not covered rather than guessed, because a bare ticker can be a different company. Atlantis covers operating companies only, so ETFs (`VFV`, `XQQ`) and Canadian depositary receipts of foreign companies (`GOOG`) are always not covered.
- **Shares outstanding** is not an Atlantis field. It is that period's market capitalisation divided by its share price.
- **Unavailable data.** A company Atlantis does not cover shows `N/A` across its row. A missing line (banks report no gross or operating profit) shows `N/A` in that cell only. The rest of the report renders.
- **Banks.** Atlantis has no industry field, so `reportsLikeABank` in `atlantisService` recognises a bank from its statement: interest earned exceeds total revenue (possible only when revenue is net of interest paid) and it reports neither gross profit nor operating income. Such a row carries `__bank`, and the table shows a bubble over its missing Gross Profit and Operating Profit explaining why banks do not report them. The U.S. data has no interest lines, so this applies to TSX companies only.

### Presenting unavailable figures

The model and the exports keep `N/A` for a value that is not available. On screen, [ProRataTable](../src/layouts/financialStatements/ProRataTable.jsx) presents it more quietly: each `N/A` is a grey dash with a tooltip, a holding with no figure in any amount column (`isUnavailableRow`) is muted and tagged **No statements**, and a notice above the table (`describeUnavailableHoldings`) says how many holdings that affects and that it is expected for ETFs and other funds. When nothing can be totalled, the Total row shows dashes.

When a report has nothing to chart at all, it shows a designed state ([ReportEmptyState](../src/layouts/financialStatements/ReportEmptyState.jsx)) instead of an empty grid:

- **Loading** shows a spinner with "Loading report…".
- **No portfolio** shows "No holdings to report yet" with a button to Brokerages and Accounts.
- **No holding in the account has figures** (an account of ETFs) shows "No company financials for this account" above a short list of the holdings with only Company and Shares Owned, so share counts stay visible and editable.
- **Figures could not be loaded** (the data source is unreachable or rate limited) shows "Company figures could not be loaded" with **Try again**. `loadFinancialRows` marks such rows `__loadFailed`, so a temporary failure is never described as a holding without statements; failed answers are not cached, so retrying fetches them again.

### Currency

Amounts are shown in the currency the company reports in, never converted. U.S. listings are in U.S. dollars (`$1,234`). TSX companies are in the currency Atlantis reports for them: usually Canadian dollars (`CA$1,234`), but some TSX companies (Shopify, for example) report in U.S. dollars and are labelled USD. [reportCurrency.js](../src/utils/reportCurrency.js) owns the formatting and the rules the table and exports share: the Currency column, one total row per currency (`Total (CAD)`, `Total (USD)`) so different currencies are never added together, and the fine print below the table naming the report's currencies and crediting Atlantis Data Solutions.

## Sign-in and subscriptions

There is one account and one way to get it: signing in with Google, Microsoft, or LinkedIn through Supabase Auth, from [SignInModal](../src/layouts/brokeragesAndAccounts/workspace/SignInModal.jsx). The first sign-in creates the account. There are no passwords and no separate subscription login, sign-up, or activation email. An account is identified by its email, which is also what a workspace and a subscription belong to.

**Subscription status.** `public.users` holds one row per email and has RLS enabled with no policies and no anon/authenticated grants. The browser asks `get-subscription`, which resolves the caller from the Supabase Auth token. Access is active if **either** the existing Stripe payment rule passes (`stripe_customer_id`, `subscription_interval`, `last_payment_at`) **or** the account has an unexpired `access_code_expires_at`. An account and its workspace share the same email, so redemption also works before portfolio setup. [useSessionStore](../src/stores/useSessionStore.js) uses the combined result for the existing report paywall and rechecks at expiry, including in an open tab.

**Subscribe.** The paywall on the reports offers **Subscribe**, and `/billing` is checkout ([Billing](../src/layouts/billing/index.js)):

1. Subscribe opens `/billing` for guests and signed-in users. Choosing payment or redemption asks guests to sign in and [AuthCallback](../src/layouts/AuthCallback.jsx) returns to the chosen action. Only a guest's submitted code is kept temporarily in that tab across OAuth; it is consumed on return. No code is placed in a URL.
2. **Pay with Stripe** opens the environment-configured Stripe pricing table with `customer-email` fixed to the signed-in email. **Redeem code** instead POSTs to `get-subscription`, which compares the normalized input to the server secret and fills only a previously unset grant. It never writes payment fields or calls Stripe. Both redemption and the grant end at midnight January 1, 2028 in Toronto (`2028-01-01T05:00:00Z`, exclusive). **Refer three friends** links to `REACT_APP_REFERRAL_URL` when supplied; without a referral destination it is marked unavailable.
3. `stripe-webhook` verifies signatures, processes `invoice.payment_succeeded`, and upserts the subscription in `public.users` by email with the invoice's Stripe customer id. A renewal is matched by that customer id first, so it reaches the same account even if the customer's Stripe email changes.
4. In the Stripe Dashboard, configure the Dev pricing table's **Confirmation page** to redirect to `https://stock-owner-report-dev.vercel.app/billing?session_id={CHECKOUT_SESSION_ID}`. Configure the live pricing table separately for `https://app.stockownerreport.com/billing?session_id={CHECKOUT_SESSION_ID}`. This setting belongs to each Stripe pricing table; changing `APP_BASE_URL` does not change it. The webhook arrives separately, so with `session_id` present the current Billing page polls `get-subscription` and shows "Activating your subscription…" instead of offering checkout again; once active it shows the subscription.

The deployed Production application may be older than this repository. The current OAuth billing flow requires the corresponding frontend, `stripe-webhook`, and `get-subscription` to be deployed together (as of December 2026 all three run on Production). Verify the deployed versions and Stripe's live confirmation URL and webhook delivery before claiming Production payments work; do not deploy Production without explicit instruction.

[useAuthStore](../src/stores/useAuthStore.js) now holds only this browser's SnapTrade credential pair (`snapTradeUserId`, `snapUserSecret`), persisted in `auth-storage`.

The password endpoints (`authenticate-user`, `send-password-reset-link-email`, `create-and-get-tokenized-url`, `set-password-with-token`), `users.password_hash`, and `password_reset_tokens` belong to the retired email-and-password login. The frontend no longer calls them; they are kept under the rule at the end of this document until they are removed deliberately.

## Account status in the header

[AccountControls](../src/ui/Navbars/DashboardNavbar/AccountControls.jsx), at the top right of [DashboardNavbar](../src/ui/Navbars/DashboardNavbar/index.js), states the sign-in status in words on every page that has the header:

- **Checking session** shows a placeholder the size of the controls, never the signed-out controls. It appears only while Supabase Auth needs the network to answer, for example to refresh an expired token.
- **Signed out** shows that label and **Sign in**, which opens the workspace [SignInModal](../src/layouts/brokeragesAndAccounts/workspace/SignInModal.jsx) (see [Workspaces](#workspaces-sign-in-excel-upload-and-brokerage-connections)) with no action to resume, so the user lands on the dashboard after signing in.
- **Signed in** shows **Signed in as** with the display name, or the email when the provider supplies no name (Microsoft is asked only for the email scope), and **Signed in with Google**, **Microsoft**, or **LinkedIn**. The account menu repeats this in full, including the email, and holds **Sign out**.

The Supabase Auth session is the source of truth. [useSessionStore](../src/stores/useSessionStore.js) subscribes to `onAuthStateChange` from [index.js](../src/index.js), before the first render, and mirrors every report: the initial session, sign-in, token refresh, sign-out, an expired or revoked session, and the same events from other tabs. A session that ends also clears the workspace in [useWorkspaceStore](../src/stores/useWorkspaceStore.js), so the next Upload a Portfolio or Connect a Brokerage asks for sign-in again.

Supabase links Google, Microsoft, and LinkedIn sign-ins that share an email to one user, and `app_metadata.provider` names only the first provider linked, so it is not used. [sessionAccount.js](../src/utils/sessionAccount.js) takes the identity whose subject matches `user_metadata`, which Supabase overwrites with the claims of the identity used at each sign-in. It remembers the answer against the session id (`sor_session_provider` in `localStorage`), because a later sign-in on another device changes that metadata for this session too. The label is omitted when the provider cannot be determined or is not one of the three.

**Sign out** (`signOut` in `useSessionStore`) is offered by the account menu and, while signed in, by the sidebar button. It ends the Supabase session in this browser only (`scope: "local"`), which also ends access to a subscription until the next sign-in. It keeps the cached accounts and SnapTrade credentials, but Balance Sheet, Income Statement, and Brokerages and Accounts read the accounts through [useCachedPortfolio](../src/stores/useCachedPortfolio.js), which shows them only to a signed-in user. Signed out, those pages look as if the cache had been cleared: the reports show "No holdings to report yet" and Brokerages and Accounts shows its first-run page. While the session is still being checked they show a loading state instead, so the cache never flashes on a signed-out page load. Signing in again shows the cached accounts. The user stays on the page and the header shows **Signed out**. Sign-out does not sign the user out of Google, Microsoft, or LinkedIn (that would also end their Gmail or Outlook session); instead Google and Microsoft sign-in send `prompt=select_account`, so the next sign-in shows the provider's account chooser rather than logging in silently. LinkedIn offers no such parameter and may still sign in without asking.

The one exception is a deleted account: if the administrator deletes the account that owns this browser's cached data, the browser wipes all of it the next time the site is open (see [admin-panel.md](admin-panel.md#what-deleting-does)).

## SnapTrade

[SnapTradeConnectModal](../src/layouts/brokeragesAndAccounts/SnapTradeConnectModal.js) waits for `auth-storage` hydration. [snaptradeConnectionService](../src/services/snaptradeConnectionService.js) reuses an existing credential pair; if either field is missing, it generates a user ID and shares one registration request across concurrent callers.

1. `snaptrade-register-user-v2` registers the user and persists the credential pair in `snaptrade_users` for auditability. The browser saves the pair in `auth-storage`.
2. `login-user` receives the browser's ID/secret, redirect URI, and broker, then returns a portal URL. It has no database credential fallback.
3. On success, [SnapTradeRedirect](../src/layouts/SnapTradeRedirect.jsx) asks `snaptrade-accounts` for one snapshot. The backend fetches accounts and holdings with retry/backoff and partial-failure handling. SnapTrade answers holdings requests with 425 until its first sync of a new connection finishes, which can take minutes for a brokerage with several accounts. The function waits up to 30 seconds per request, then answers `425 { syncing: true }`; the browser asks again every few seconds for up to 10 minutes, so no single request outlives the Edge Function limit of 150 seconds.
4. [snaptradeMappingService](../src/services/snaptradeMappingService.js) normalizes the payload. The redirect page upserts accounts and records the connection time.
5. After a snapshot attempt, `disconnect-user` removes brokerage authorizations in cleanup, including when fetching fails. Cached account data stays in the browser.

Rejected stored credentials produce an error and remain stored; do not silently regenerate or clear them. The user ID and secret must remain paired. CSV upload is used when integration is unavailable, the broker is not allowlisted, or `REACT_APP_DISABLE_SNAPTRADE=true`.

## Workspaces: sign-in, Excel upload, and brokerage connections

A **workspace** is the record that remembers a user's accounts/holdings across sessions. [BrokeragesAndAccounts](../src/layouts/brokeragesAndAccounts/index.js) places **Upload a Portfolio** beside **Connect a Brokerage**; both require sign-in and a workspace before they proceed.

1. Clicking either button calls `openForAction`, which checks [useWorkspaceStore](../src/stores/useWorkspaceStore.js). With no workspace, it stores the intended action in `sessionStorage` ([workspaceActions.js](../src/layouts/brokeragesAndAccounts/workspace/workspaceActions.js)) and opens [SignInModal](../src/layouts/brokeragesAndAccounts/workspace/SignInModal.jsx) (Google, Microsoft, LinkedIn), which calls Supabase Auth's `signInWithOAuth` directly. A user who is already signed in but has no workspace yet, for example one who subscribed first, goes to `/auth/callback` for the workspace step without signing in again.
2. The provider redirects to [AuthCallback](../src/layouts/AuthCallback.jsx) (`/auth/callback`), which calls the `resolve-workspace` Edge Function. A returning email (any provider) loads its existing workspace; a new email sees [CreateWorkspaceModal](../src/layouts/brokeragesAndAccounts/workspace/CreateWorkspaceModal.jsx) to choose **Upload Portfolio** or **Connect to Brokerage** once (`create-workspace`). The user then returns to the dashboard and the original action resumes automatically.
3. [useWorkspaceBootstrap](../src/stores/useWorkspaceBootstrap.js) (mounted once in `App.js`) re-resolves the workspace and loads its holdings whenever a Supabase Auth session is already present, so a returning user does not need to sign in again in the same browser.
4. An **Upload Portfolio** workspace accepts Excel imports (below) and lets the user edit share counts. A **Connect to Brokerage** workspace only accepts SnapTrade/manual-CSV brokerage connections (same consent flow as before), persisted read-only via `save-brokerage-connection` from [SnapTradeRedirect](../src/layouts/SnapTradeRedirect.jsx) and [AddBrokerageDialog](../src/layouts/brokeragesAndAccounts/AddBrokerageDialog.js). A workspace's type cannot change after creation; clicking the other button shows an inline message instead.

### Excel upload and normalization

[UploadPortfolioDialog](../src/layouts/brokeragesAndAccounts/workspace/UploadPortfolioDialog.jsx) offers **Download Excel Template** and **Upload Excel File**, built with [excelPortfolioService.js](../src/services/excelPortfolioService.js) (SheetJS `xlsx`). An unreadable workbook or missing required column is rejected immediately with an explanation. Otherwise the parsed rows go to `validate-portfolio-upload`, which resolves Financial Institution/Exchange free text against the `financial_institutions`/`exchanges` alias tables (so "BOFA" and "Bank of America" — or "NYSE" and "New York Stock Exchange" — resolve to the same record used by brokerage connections) and checks each ticker against `dashboard.financials`/`dashboard.stock_prices` (NASDAQ/NYSE) or `ticker_directory` (other exchanges, e.g. TSX's starter list). A clean file imports immediately; otherwise [ReviewUploadIssuesModal](../src/layouts/brokeragesAndAccounts/workspace/ReviewUploadIssuesModal.jsx) lets the user correct or delete rows before import (Save/Cancel per row, dropdowns from `get-reference-data`). Account names are read-only: correct them in the spreadsheet and upload again. Once at least one row remains, every row is clean, and only one exchange remains, **Import Portfolio** calls `import-portfolio`.

TSX accounts are supported end to end. Company figures for TSX holdings come from Atlantis Data Solutions (see [TSX financial statements](#tsx-financial-statements-atlantis-data-solutions)). `dashboard.stock_prices` contains only `exchange = 'US'` rows, so the equities value of a TSX account on the Brokerages and Accounts page still shows `N/A`. Lookups never fall back to a US row with the same ticker, because that is often a different company. `ticker_directory` is a starter list that should grow over time.

The upload functions use the anonymous read-only dashboard role for U.S. ticker checks (the service role has no dashboard access); database lookup failures are reported rather than classified as invalid tickers. Unlink Portfolio deletes all saved accounts and holdings in the signed-in upload workspace via `unlink-upload-portfolio`, then clears the browser's account cache. The workspace remains available for a new upload; ordinary uploads can still add holdings from another exchange.

### Shared holding storage and editable share counts

Both import paths write to `public.workspaces` / `public.workspace_accounts` / `public.workspace_holdings` (new migration `create_workspace_portfolio_tables`), locked down the same way as other public tables (RLS on, no anon/authenticated grants; only the Edge Functions above, using the service role, read or write them). `get-workspace-holdings` returns the saved accounts, and `applyWorkspaceAccountsToStore` in [workspaceService.js](../src/services/workspaceService.js) stores them through [mapWorkspaceAccountsToSpreadsheet](../src/services/workspaceMappingService.js), the counterpart of `mapSnapTradeAccountsToSpreadsheet`. Excel-imported and brokerage-connected holdings therefore reach the store in the same shape, with the same `bank` identifiers, and run through the same [FinancialStatement](../src/layouts/financialStatements/FinancialStatement.jsx)/[ProRataTable](../src/layouts/financialStatements/ProRataTable.jsx) report generation.

In an **Upload Portfolio** workspace, the uploaded Number of Shares is the holding's `Quantity`, the same field a brokerage connection fills, so it appears as Shares Owned and drives Ownership Share. Account, financial institution, and exchange stay on each row as metadata (`__holding`) and are not columns; the account tab identifies them. The only added column is Actions, pinned to the right, and it appears only on an account that has uploaded holdings: a brokerage-connected account is read-only and has no Actions column, even inside an Upload Portfolio workspace. Edit turns that row's Shares Owned cell into an input holding the exact saved quantity (Save/Cancel within the row); Save calls `update-holding-quantity`, which rejects holdings from a brokerage connection (`source != 'excel_upload'`) or outside the caller's own workspace. On success, [store.js](../src/stores/store.js)'s `updateHoldingQuantity` action updates the shared holding, so both reports and portfolio totals recompute immediately and the change persists the next time either report loads.

OAuth providers (`google`, `azure` for Microsoft, `linkedin_oidc` for LinkedIn) must be enabled with real client ID/secret in the Supabase Dashboard (Authentication → Providers) for both Dev and Prod before sign-in works end-to-end; this cannot be done from code. Two different URLs are involved, and they are not interchangeable: each provider's own OAuth app (Google Cloud Console / Azure App registrations / LinkedIn Developer app) must allow-list that **Supabase project's** callback URL, `https://<project-ref>.supabase.co/auth/v1/callback` (shown on each provider's page under Authentication → Providers in the Supabase Dashboard); separately, Supabase's own Authentication → URL Configuration → Redirect URLs allow-list must include **this app's** `<APP_BASE_URL>/auth/callback` for each environment, since that is the `redirectTo` [SignInModal](../src/layouts/brokeragesAndAccounts/workspace/SignInModal.jsx) passes to `signInWithOAuth`.



Billing and the Stripe webhook are described in [Sign-in and subscriptions](#sign-in-and-subscriptions).

All backend entry points are in [supabase/functions](../supabase/functions/). `get-users` is an operational SnapTrade utility. Shared HTTP, CORS, logging, password-link, encryption, subscription-expiry, and retry helpers live in [\_shared](../supabase/functions/_shared/). Each endpoint keeps its access policy in code and [config.toml](../supabase/config.toml). Use Supabase Function Logs for diagnostics.

Preserve applied migrations and operational endpoints even when the frontend does not import them. Mocked endpoint tests cover request contracts; validate Deno types and live integrations separately before deployment.
