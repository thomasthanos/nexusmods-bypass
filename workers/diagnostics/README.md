# Diagnostics system: Phases 1–4

This independent package contains the complete private diagnostics system: configuration, schema, privacy and delivery services, Hono API, and the buildless mobile PWA dashboard. The existing extension and deployed `../relay/` keep their current contracts.

The Worker API and mobile PWA are deployed at [diagnostics.thomast.uk](https://diagnostics.thomast.uk). Cloudflare Access requires the configured owner's email and independent MFA. The app is in Greek and has four pages: **Αρχική**, **Προβλήματα**, **Store** and **Ρυθμίσεις**. GitHub messages, open issues and Discussions of this repository have a page of their own. The extension's separate **Private diagnostics dashboard** opt-in connects future automatic error reports through the existing relay. Existing reporting choices do not enable this integration, and historical Discord reports are not imported. Heartbeat/download-attempt telemetry remains a separate, unimplemented client integration.

## Live deployment

On 2 November 2026, the diagnostics auto-fix update from immutable main commit [`f25f5e3`](https://github.com/thomasthanos/nexusmods-bypass/commit/f25f5e30788ffb741f251288eb0eeb9907f4460b) was deployed manually through the Cloudflare API. Production version `839946ea-09e2-4645-8622-bf85fe3fa1b3` serves 100% of traffic (deployment `2624eced-2841-4526-82c5-bf5eb77390c6`, `2026-11-02T16:27:04.36896Z`). It replaces version `8675a628-6047-4494-b769-6b660db7b187`, which remains the rollback version. The additive `0002_issue_auto_fixes.sql` migration was applied, its table DDL compared with the reviewed source, and its successful application recorded in `d1_migrations`; the existing `0001_store_analytics.sql` record and application data were preserved. Rolling the Worker back does not require removing the new table.

This deployment uses the tested three-module portable packaging described below, including the current public assets. The native `ASSETS` binding was intentionally replaced by the embedded static-file provider; the unchanged application's Access verifier still runs before private assets and APIs. All nineteen other D1, encrypted-secret and public-configuration bindings were inherited and read back unchanged. No secret value was read or replaced. The custom hostname, 15-minute cron, disabled `workers.dev`/preview URLs and observability configuration were retained. Production source read-back confirmed the three modules and auto-fix code; unauthenticated checks of the dashboard, scripts, admin APIs and path variants still redirect to Access, while extension CORS preflights on ingestion and heartbeat return 204. No report, notification or scheduled task was triggered for these checks.

Fresh local validation passed type generation, TypeScript, 406 diagnostics tests and all 34 Chromium browser tests. The [exact-commit Release gate](https://github.com/thomasthanos/nexusmods-bypass/actions/runs/41478925751) had also passed the WebKit mobile/protected-mutation checks and both normal and portable bundle checks. A local WebKit follow-up was blocked by the execution environment's GLES dependency lookup; that environment failure is not recorded as a passing browser test. The repository still needs `CLOUDFLARE_API_TOKEN` for future GitHub-driven deployments; this manual deployment did not create a GitHub secret.

The initial production deployment was completed on 23 October 2026 with Worker version `fd492afc-93f6-4a3b-bc5f-9b2fa2f20eaa`:

- Worker: `nexusmods-diagnostics`, serving the API and all PWA assets on the custom HTTPS domain.
- D1: `nexusmods-diagnostics`, restricted to the EU and running in EEUR. Its actual database ID is bound in `wrangler.toml`.
- Access: the entire hostname requires owner-only login and MFA through biometrics, a security key, or an authenticator application. New dashboard sessions last 30 days. Only exact `/api/ingest` and `/api/heartbeat` destination overrides are public; they do not implicitly cover subpaths.
- Secrets: all seven required bindings are stored as encrypted Worker secrets. Secret values and temporary deployment files are excluded from Git.

The mobile GitHub Issues and Discussions update was deployed on 23 October 2026 as Worker version `56291536-a124-402e-bd96-fa5b362deb74`, using native Workers Assets. The existing D1 and all seven encrypted secrets were preserved. Public checks confirm Access challenges on the dashboard, scripts and both GitHub admin endpoints, and a valid extension CORS preflight on ingestion. Tests cover the real protected API with SQLite and live public GitHub sources; physical iPhone installation and notification display still require a device check.

The Store/review and GA4 integration was deployed on 24 October 2026. Its additive migration preserves existing diagnostics tables; a 15-minute cron checks reviews, and the first complete scan creates no historical alerts. The existing VAPID keys and subscriptions were preserved. The owner authorized a dedicated Google OAuth client, and `GA4_OAUTH_CREDENTIALS` is stored as an encrypted Worker secret. Real reports from the configured property and public Store metrics were verified in the protected production dashboard. Local checks passed 375 diagnostics tests and 24 browser tests in each of Chromium and WebKit. The owner confirmed that the test notification reached the registered iPhone.

The full dashboard UI was refreshed on 24 October as Worker version `6a5b15dc-af45-4060-b7d9-76dc4a964efe`, following the owner's charcoal glass and gold reference. Overview, community feeds, issue details and Settings share compact cards, trusted local SVG icons and disclosures for secondary information. Exactly three recent reviews appear before counted history; long review text expands on demand. Notification actions distinguish testing all devices from managing this device. Validation passed 387 diagnostics tests, 31 browser tests per engine, and a follow-up Chromium/WebKit viewport matrix with no CSP violations. Existing Access, API contracts and push subscriptions remain in place.

The team App Launcher is enabled with the same owner-only identity policy so MFA enrollment is available before the first dashboard login. For first-time enrollment, sign in to the [team enrollment page](https://thomast-server.cloudflareaccess.com/AddMfaDevice) with the configured owner email, then register Face ID or another allowed authenticator. Open the dashboard in Safari and follow the iPhone installation instructions below. Physical-device installation, authenticated session continuity and notification delivery must be checked on the actual phone.

On 27 October 2026, the live Diagnostics application's session and MFA durations and the team's global SSO duration were increased from 24 hours to `720h` (30 days), addressing repeated sign-in prompts on the owner's phone. Its Allow policy inherits the application duration. Read-back confirmed the owner-only policy, required MFA methods, HttpOnly/SameSite cookies and exact public destination overrides were preserved. The App Launcher retains its own 24-hour application duration. Existing tokens keep their original expiry; the next sign-in receives the new duration. Use the same Safari profile or installed app: those environments may keep separate cookies, and deleting site data or private browsing can require another sign-in. These Access settings are managed in the Cloudflare account; deploying the Worker does not set them. To restore the previous session behavior, set the Diagnostics application and its MFA duration and the global SSO duration back to `24h`.

Pushes to `main` redeploy this Worker automatically. The Release gate's `deploy-diagnostics` job runs `wrangler deploy` after the diagnostics checks pass, whenever `diagnostics/` changed. It needs a repository secret named `CLOUDFLARE_API_TOKEN` (GitHub → Settings → Secrets and variables → Actions). Create the token in the Cloudflare dashboard under My Profile → API Tokens from the **Edit Cloudflare Workers** template, limited to this account and the `thomast.uk` zone. Without the secret the job only notes that nothing was deployed. **Run workflow** on the Release gate deploys on demand. To redeploy by hand, run `npm run check` and then `npm run deploy` from this directory. Wrangler preserves existing encrypted secrets; do not generate replacement VAPID keys during routine deployments. Provisioning a different account or database requires updating the real IDs, custom domain, Access policy and secret bindings together.

When an API connector supports Worker uploads but cannot authenticate the separate Workers Assets upload, the same dashboard can be packaged inside the Worker:

```sh
npx wrangler deploy --dry-run --outdir .wrangler/release-dry-run
node tools/build-portable-worker.mjs
```

The three modules in `.wrangler/portable/` use `index.js` as their entrypoint. Upload them as JavaScript modules, preserve the existing D1, encrypted secrets and public configuration, and omit the native `ASSETS` binding and assets metadata. The entrypoint passes its static-file provider into the unchanged application, so the real Access verifier still runs before every private page, script and API request. Public files are byte-identical to `public/`, responses remain `no-store`, and no report data or credentials enter the bundle. This avoids the separate asset-upload authentication requirement; it does not bypass dashboard authentication. A later ordinary Wrangler deployment can use the native Assets binding again. CI builds and tests both packaging paths.

The initial schema was applied through the authenticated Cloudflare D1 query API using the complete canonical `schema.sql`; the current CLI OAuth session could not use D1's file-import endpoint. All 33 application schema objects were independently compared with the source: nine tables, sixteen indexes and eight triggers. Public production smoke checks confirmed Access challenges on private assets/admin paths and path variants, valid extension CORS preflights, and rejection of invalid payloads and origins. No synthetic production report or external notification was sent.

## Store audience and reviews

**Store** loads GA4 listing audience and Chrome Web Store metrics independently of each other. Store users are the public user badge, not cumulative installs. Ratings and written reviews have separate counts. The live Store version is compared with the fixed repository's latest GitHub release. Store data is read from Google's public listing RPCs, which are undocumented and can change; parser failures preserve a clearly marked saved snapshot.

The Worker checks the Store every 15 minutes. Its first complete review scan establishes history without sending old-review notifications. Later new review IDs create dashboard cards and durable per-device Web Push delivery records. Edits do not trigger another new-review alert, successful recipients are not retried, and new subscribers do not receive historical alerts. Transient failures use bounded backoff; stable notification tags reduce duplicate display if a provider accepts a message just before a database failure. The app refreshes the Store while visible and online. The latest three reviews stay visible and older ones open on demand; a review notification opens the one it was about. New reviews are marked as read by being shown, and keep their mark until the page is left.

GA4 property `547084285` measures Chrome Web Store listing activity. Realtime means active users during the last 30 minutes, weekly users cover the last seven completed days, and historical unique users are queried from property creation without adding daily user counts. Missing credentials, inaccessible history, and Google's report quality restrictions are visible. Follow [the dedicated OAuth setup instructions](docs/google-analytics-setup.md); credentials remain in the optional encrypted Worker secret `GA4_OAUTH_CREDENTIALS`, and only aggregate reports enter the short-lived D1 cache. No new extension telemetry is added.

Apply `migrations/0001_store_analytics.sql`, `0002_issue_auto_fixes.sql`, `0003_environment_issues.sql` and `0004_plain_problems.sql` before deploying the Worker. The third changes data only: it gives stored issues the categories below and reopens as `new` the environment issues an automatic fix had left `regressed`. The fourth adds what the app needs to count failures, keep one Discord message per issue, remember what was seen, the notification switches and GitHub activity, and gives stored issues the two newer categories. The main-branch deployment workflow runs `wrangler d1 migrations apply DB --remote` before `wrangler deploy`; its token therefore also needs D1 write permission for this database. Both the native and portable entrypoints forward cron events. Preserve the existing Access and VAPID settings.

## Receiving extension reports

1. Deploy the current diagnostics Worker while preserving its existing D1 database, Access configuration and encrypted secrets.
2. Deploy `../relay/` with its fixed `DIAGNOSTICS` service binding pointing to `nexusmods-diagnostics`. The exact public relay paths `/v1/diagnostics` and `/v1/heartbeat` forward only to `/api/ingest` and `/api/heartbeat`; they are not a general proxy to protected admin APIs.
3. Install the refreshed extension ZIP. In **Settings → Diagnostics**, enable **Automatic error reports** and then **Private diagnostics dashboard** (`PrivateDiagnostics`). The same choice is available on the report page. It is off by default and requires the basic reporting choice.
4. New eligible faults appear in **Προβλήματα** after delivery. Manual reports and users who keep the new setting off continue to use the relay's own endpoint, which sends automatic reports here too (see below).

The client creates a random local installation seed only after consent and sends its SHA-256 hash with browser/OS information and redacted technical errors. Extra debug lines still require the separate extra-diagnostics choice. A saved UUID and immutable delivery body make retries idempotent. Disabling reporting clears pending reports; it does not remove already accepted server records. No new manifest host permission is needed: requests use the existing relay hostname from the extension's background context.

**Errors are not attempt telemetry.** This extension integration does not send heartbeat deltas, successful-download counts or fallback counts. The app therefore shows no success rates. Empty report lists remain possible until an eligible fault occurs. The service does not import older Discord messages.

**Automatic reports from the Discord path are copied here.** Clients with only *Send technical error reports automatically* send to the relay's legacy endpoint, and the relay copies each such report to `POST /api/ingest/automatic` (consent `automatic-v1`). The copy has no installation identifier or OS: those need the private-dashboard choice. It is stored under the reserved placeholder installation `000…0` (64 zeros), which `/api/ingest` and heartbeats reject, every installation count excludes and the API shows as `source: "relay"` with no `install_id` or `os`. Issues report these lifetime copies as `relayed_report_count`; `affected_installs_count` never includes the placeholder. Spike and upstream-canary thresholds count real installations only. For these reports the answer waits up to three seconds for Discord and says `discord: true` when the issue's message shows the report; otherwise the relay posts a short message itself. The copy's id is derived from its content without the number of failures, so a retried report is stored once, with the larger count. The relay maps fields exactly as the extension's private-dashboard reporter does, so one fault reported both ways is one issue; `test/relay-contract.test.mjs` compares the two directly.

**GitHub issues are a separate source.** The protected `/api/admin/github-issues` endpoint reads only open issues from the fixed public `thomasthanos/nexusmods-bypass` repository. Pull requests are excluded. The dashboard shows GitHub titles, labels and links without converting them into diagnostic reports or changing occurrence/install counts. It works without a GitHub token and never writes to GitHub. Unauthenticated reads count against GitHub's hourly limit for the outbound address, which a Worker shares with other Cloudflare traffic; the optional `GITHUB_TOKEN` secret below gives the dashboard a limit of its own. The Worker caches only normalized public issue metadata for five minutes and can show a clearly marked cached list during a temporary GitHub outage. The Cache API stores nothing for a Worker behind Access, so the last list is also kept in the Worker isolate's memory. Private dashboard responses remain `no-store`. Both GitHub requests use the `manual` redirect mode: the Workers runtime rejects `error` before sending, which made every request of the first deployment fail while the Node tests passed. `test/workers-runtime.test.mjs` therefore runs both feeds in workerd itself.

**Discussions are another independent source.** The protected `/api/admin/github-discussions` endpoint reads this repository's public Atom feed and exposes only recent discussion titles, canonical links, numbers and update times. The feed is a recent list, not an exhaustive archive or an open/answered-status query. It uses the same public-cache freshness and stale-fallback policy, with a separate cache. No GitHub token, author profiles, post bodies or external images reach the dashboard. XML document types and entity declarations are rejected before parsing, so only predefined, HTML and numeric references are expanded, up to the 2 MiB body limit. GitHub sends every discussion body as escaped HTML, and the former 10,000-expansion cap rejected a feed of about twenty discussions. Links stay within the fixed repository, and UI content renders as text. A failure in any source leaves the other sources usable.

## Directory structure

```text
diagnostics/
  wrangler.toml       Worker, D1, assets and cron configuration
  schema.sql          the canonical D1 schema
  migrations/         D1 migrations for an existing database (additive, or data only)
  src/index.ts        the Worker: ingest and heartbeat routes, admin routes, static assets, scheduled checks
  src/http/           configuration, Access, CORS and body checks, shared types
  src/routes/         the protected /api/admin routes: reports and issues, the app's own pages, store and analytics
  src/schemas/        the ingest and heartbeat contracts (Zod)
  src/services/       ingestion, alert rules, plain Greek texts (plain.ts), one Discord message per issue,
                      push notifications, GitHub activity and feeds,
                      Google Analytics and Chrome Web Store monitoring
  src/utils/          fingerprints, sanitizing, installation counting
  public/             the installable dashboard, with no build step: page, styles, scripts,
                      service worker, manifest and icons
  tools/              the portable Worker bundle, the Google Analytics connection helper and the
                      report JSON Schema export
  docs/               setup guides
  test/               node:test suites for the Worker, its services and the dashboard scripts
  test/browser/       Playwright checks of the installed dashboard (Chromium; CI also runs WebKit)
  test/helpers/       the test database, Access and Worker fixtures, the preview server, the workerd runner
  test/fixtures/      saved public responses
```

`npm run cf:types` generates the ignored `worker-configuration.d.ts`. Dependencies and local database state live in ignored `node_modules/` and `.wrangler/` directories.

All four authorized phases are delivered. Supporting CSS, shared API helpers and push settings are separate files to keep the requested entrypoints readable. Static assets require no frontend build step.

## Installation and local verification

Use Node.js 24.15.0+ within the 24.x series, or Node.js 26+. The tests use Node's built-in test runner, native TypeScript stripping, and SQLite; these development APIs are never imported into the Worker. The runtime schemas use the requested libraries and standard Web APIs.

Packages install from the repository root, where one lockfile covers the extension's tooling, this Worker and the relay: `npm ci` installs all three, `npm ci -w workers/diagnostics` only this Worker's.

```powershell
npm ci -w workers/diagnostics    # at the repository root
cd workers/diagnostics
npm run check
npm run cf:types
npm run db:init:local
```

`schema.sql` is the canonical initial schema. It uses idempotent creation statements and can initialize an empty local D1 database. Later schema changes require explicit migrations; reapplying this file does not modify existing table definitions. Do not wrap it in `BEGIN`/`COMMIT`: D1 manages its own transactions.

## Configuration and secrets

Runtime dependencies are pinned in `package.json`, with a committed npm lockfile. `fast-xml-parser` handles the public Discussions Atom feed only, with declarations rejected and parsing limits applied. `wrangler.toml` declares `DB` and `ASSETS`, uses the current compatibility date, and enables `run_worker_first = true` for every static asset. No Node compatibility flag is enabled.

`workers_dev = false` and `preview_urls = false` avoid alternative public URLs. `wrangler.toml` contains the deployed account, custom domain and D1 database IDs. Access was configured before attaching the hostname to the Worker. The D1 EU jurisdiction is a property of the provisioned database, not a Wrangler binding option.

The following runtime environment names are declared in `[secrets].required`; their values stay outside source control. Account-specific public settings also use secret bindings so that configuration has no fake values:

| Binding | Value |
| --- | --- |
| `VAPID_PUBLIC_KEY` | Base64url P-256 application-server public key |
| `VAPID_PRIVATE_KEY` | Matching base64url P-256 private key |
| `VAPID_SUBJECT` | Your actual `mailto:` contact or HTTPS contact URL |
| `DISCORD_WEBHOOK_URL` | Your private Discord incoming webhook URL. Every automatic problem is posted here; the relay's own webhook gets manual reports and what this Worker could not post, so use the same channel for both |
| `CF_ACCESS_TEAM_DOMAIN` | Your actual team hostname ending in `.cloudflareaccess.com`; Phase 3 extracts the team name expected by the middleware |
| `CF_ACCESS_AUD` | The audience tag for the private Access application |
| `RATE_LIMIT_HASH_SECRET` | A separately generated random secret for HMAC hashing IP rate-limit subjects |
| `GITHUB_TOKEN` | Optional. A read-only token for the public issue list, sent only to `api.github.com`: a fine-grained token with public repository read access and no permissions is enough. Without it, or once it expires or is revoked, GitHub issues and the 15-minute activity check still work anonymously, within the shared unauthenticated limit, so a notification can come later |

For local development, put the real values in an ignored `.dev.vars` file beside `wrangler.toml`. The deployed Worker already has these secrets. When deliberately replacing a binding, Wrangler's interactive commands are:

```powershell
npx wrangler secret put VAPID_PUBLIC_KEY
npx wrangler secret put VAPID_PRIVATE_KEY
npx wrangler secret put VAPID_SUBJECT
npx wrangler secret put DISCORD_WEBHOOK_URL
npx wrangler secret put CF_ACCESS_TEAM_DOMAIN
npx wrangler secret put CF_ACCESS_AUD
npx wrangler secret put RATE_LIMIT_HASH_SECRET
npx wrangler secret put GITHUB_TOKEN   # optional
```

The initial deployment uploaded all seven bindings together using Wrangler's `--secrets-file` option and an ignored local JSON file. `secret put` can create/deploy a Worker version, so use the dashboard or the appropriate version workflow when coordinating an existing deployment. Never paste secret values into shell command arguments or commit `.dev.vars` or a secrets file.

The Access application must protect the dashboard and `/api/admin/*`; only the exact public ingest and heartbeat paths may bypass the edge login challenge. The Worker verifies the Access JWT's signature, issuer, audience, expiry, not-before and issued-at claims using `@hono/cloudflare-access` before serving protected APIs or assets. Configure Access to forward `Cf-Access-Jwt-Assertion`; a `CF_Authorization` cookie alone is rejected. Configure the permitted owner identity and required MFA/passkey policy in Access. Extension-origin CORS is a browser boundary, not client authentication.

## Payload contract

`src/schemas/ingest.ts` exports `errorReportSchema`, `heartbeatSchema`, their input/output types, reusable dimension schemas, and the fixed `MAX_BODY_BYTES = 65_536` limit. Objects reject unknown properties. No numeric coercion is used.

After changing these schemas, run `node tools/export-report-schemas.mjs`: it rewrites `../../tests/fixtures/report-schemas.json`, the JSON Schema the extension's and the relay's tests check their reports against, and `test/report-schemas.test.mjs` fails until it is current. Checks JSON Schema cannot express (no NUL characters, the reserved installation id, the payload budget) stay in Zod.

Error reports require explicit `consent: "diagnostics-v1"`; heartbeats require separate `consent: "telemetry-v1"`. These declarations are an ingestion contract, not proof of consent: the extension must read its actual opt-in setting before preparing, queuing, and sending data. The legacy automatic-error-report preference does not automatically authorize heartbeat telemetry.

Create a cryptographically random installation seed in extension-local storage only after consent. Send only its lowercase SHA-256 digest as `install_id`. Never hash an email, account ID, username, Nexus API key, or hardware/browser fingerprint. This pseudonymous identifier counts installations, not people. Clear queued data on opt-out and delete the seed when resetting diagnostics identity; keep it stable across ordinary retries and extension updates.

Versions use full SemVer, including valid prereleases/build metadata, with safe numeric precedence components. Client `occurred_at` values must be real UTC dates on or after the Unix epoch in the canonical `YYYY-MM-DDTHH:mm:ss.sssZ` format. Daily `metric_date` values use actual UTC calendar dates. These client timestamps never determine spike or canary windows.

Browser families are `chrome`, `edge`, `firefox`, `safari`, `opera`, `brave`, or `other`. Operating systems are `windows`, `macos`, `linux`, `android`, `ios`, `chromeos`, or `other`. Destinations are `browser`, `vortex`, or `mo2`; download modes are `manual` or `auto`. Browser/OS versions are separate bounded fields rather than full user agents.

Reports carry original `error_category`, `error_code`, and `failure_stage`. The server computes normalized frames, fingerprints, derived classification, and suggested actions. Clients cannot supply issue status, fault origin, fingerprint, classification, server timestamps, or notification decisions.

Breadcrumbs are nondecreasing offsets from the start of the operation, with at most 80 entries. Optional durations are elapsed milliseconds. HTTP statuses must be integers from 100 through 599. Metadata allows finite JSON values with at most three container levels including the root record, 32 keys per object, 16 items per array, 48 characters per key, and 1,024 characters per string. Dangerous prototype keys are rejected before record parsing. DOM state contains readiness, selector match summaries, and optional API schema field summaries; it cannot contain arbitrary HTML or headers.

The explicit `context.api_endpoint` must be HTTPS and contain no credentials, query string, or fragment. All validated strings and metadata remain untrusted: call the Phase 2 sanitizer before persistence, logging, or forwarding. Fingerprinting also sanitizes its emitted frames and grouping dimensions. Schema validation alone does not sanitize diagnostic text.

The schema checks UTF-8 bytes of the parsed representation. The API also counts the actual request stream before JSON parsing, capped at 65,536 bytes without trusting `Content-Length`. This catches oversized whitespace and chunked payloads. It accepts UTF-8 `application/json` and rejects content encodings. Valid client event dates can be backfilled; server receipt time alone drives rate, spike and canary decisions. Heartbeat receipts must be retained while their historical aggregates are retained.

## Database write contract

All SQL timestamps use integer UTC epoch milliseconds. The Worker supplies `created_at` from its own clock and converts validated `occurred_at` to epoch milliseconds. Spike queries use server `created_at`. Rule classification snapshots belong on reports; issue classification is the current summary. Original fingerprint inputs remain separate when an upstream canary changes the derived category.

Map payload `report_id` to `reports.id`. The schemas normalize UUIDs to lowercase before persistence so casing cannot create a second retry identity. Store the sanitized breadcrumbs, DOM state, and context as JSON strings; omit optional scalar fields as SQL `NULL`. Issue IDs are database-generated integers. Use bound parameters for every user value and atomic D1 batches for related writes.

Use targeted conflict handling for immutable request identities. `ON CONFLICT(id) DO NOTHING` is suitable for a report retry; broad `INSERT OR IGNORE` can hide unrelated constraint failures. Never `INSERT OR REPLACE` an issue, since replacement can cascade-delete its children. The insertion triggers, not application-side read/increment sequences, own occurrence counts, distinct installation membership, observation times, and release rollups.

`total_occurrences` and `affected_installs_count` are lifetime counters. Detailed reports can be purged without reducing these counters. Retain issue memberships and report receipt tombstones for the issue's lifetime so replaying an old report cannot inflate them. Deleting an issue intentionally deletes its associated data and deduplication history.

One report can stand for several failures: the extension groups repeats and sends `occurrences`. `total_occurrences` counts reports; `report_repeats` keeps what a report counts beyond itself, and `failures_count` in the API is the sum of both. `occurrences` stays out of the report's identity, so the same report sent again with a larger number raises the count to that number instead of adding to it.

Heartbeat counters are immutable **deltas**, grouped by UTC date, version, browser, and destination. One logical batch gets one `heartbeat_id`, retained with its exact body for retries. Never resend daily cumulative totals as fresh batches. `success_count` and `fallback_triggered_count` must each be at most `attempts_count`; they can overlap because a successful attempt can use a fallback. `heartbeat_receipts` preserve retry identities and atomically roll up each accepted delta once. Keep receipts for the lifetime of the aggregate until a bounded historical acceptance policy is implemented. The API must reject reuse of an ID with altered contents.

`status` is one of `new`, `investigating`, `fixed`, `regressed`, or `ignored`. Independent `muted` state suppresses notifications without losing workflow state. Fixed and regressed issues require `fixed_in_version`; chronological first/last observed versions must never be calculated using SQL text `MIN`/`MAX`. Phase 3 uses `compare-versions` for regression decisions.

**Automatic fixed status** (`src/services/auto-fix.ts`, from the first cron run of each hour). Copies that have not updated keep reporting what they always did, so an issue fixed in a release used to stay `new` until someone marked it. A `new`, `investigating` or `regressed` issue becomes `fixed` once every browser it was reported from has run a version newer than the newest one that reported it for at least two days, seen at least three times in other issues' reports and in heartbeats, and none of those newer copies reported it. `fixed_in_version` is the first newer version seen. `issue_auto_fixes` (`migrations/0002_issue_auto_fixes.sql`) keeps the state it replaced: a later report from that version puts the issue back as it was, and one from a newer version regresses it at ingestion as for any fix. Reports from older versions change nothing. Issues in an environment category (`ENVIRONMENT_CATEGORIES` in `src/services/ruleEngine.ts`: network, timeout, Nexus server error, rate limit, security block, extension conflict, handoff) are never marked fixed this way: they stop when the network or Nexus recovers, not with a release, so the next outage would only regress them and send a regression alert. A change made by hand always wins; `ignored` issues are never touched.

Rate-limit buckets store HMAC subject hashes, scope, window, count, and expiry; no raw IP column exists. Include the exact route and scope in the HMAC input, encoded as an unambiguous tuple, to keep ingest and heartbeat limits separate. Notification claims support unique event identities and bounded delivery leases so concurrent ingests can reserve delivery atomically. `last_pushed_at` describes successful delivery, not merely a reservation. Push endpoints and subscription keys are private credentials accessible only through protected admin paths.

## Extension integration

The extension's dependency-free integration is `DiagnosticsReporter` in `../../src/lib/auto-reports.js`; it maps real error events to the diagnostics contract and sends from the extension's background context to the existing relay. It does not inject Zod into Nexus pages or add a host permission.

## Phase boundary and operational limits

All four service phases are implemented and the diagnostics Worker, D1, custom domain and owner-only Access policy are deployed as described above. The 3.3.1 refresh adds the separate client error-report opt-in and a fixed relay service bridge; existing users' reporting choices are preserved. Heartbeat telemetry still needs a separately consented client that measures real attempts. Delivery tests use generated local keys and mocked HTTP boundaries; live Discord and device-push delivery are not implied by those tests. The tracked `.assetsignore` excludes hidden files from the published asset directory.

The requested sub-50 ms ingest response is a performance target to measure after the complete D1 path exists, not a guarantee Phase 1 can establish. `waitUntil()` moves delivery out of the response path but is not a durable delivery queue; later delivery code must describe and handle its failure semantics.

## Phase 2 service contracts

| Module | Exports and behavior |
| --- | --- |
| `src/utils/sanitize.ts` | `sanitizeText`, `sanitizeUrl`, `sanitizeDeep`, `sanitizeReport`, and `REDACTED`. Non-mutating bounded redaction; returned reports still satisfy the ingest schema. |
| `src/utils/fingerprint.ts` | `normalizeStack`, `normalizedTopFrame`, `sha256`, `fingerprintReport`. Parses Chrome/Firefox/Safari stacks with `error-stack-parser-es`; returns the normalized stack/top frame and lowercase SHA-256 digest. |
| `src/services/ruleEngine.ts` | `classifyReport` and `evaluateRules`, with `RuleEvaluation`/`FaultOrigin` types. Pure terminal-error classification and read-only D1 canary evaluation. |
| `src/services/delivery.ts` | `sendDiscordMessage` (posts a message or edits one), `sendWebPush`, and transport types. Complete RFC 8291 encryption/VAPID implementation through `@block65/webcrypto-web-push`; bounded HTTPS delivery. |
| `src/services/plain.ts` | `plainIssue`: for each error code, its title, what happened, what to do and who is at fault (`extension`, `check`, `other`), in Greek. The app, the notifications and Discord all use it. |
| `src/services/issue-discord.ts` | `syncIssueDiscord` and `syncStaleDiscord`: one Discord message per issue, edited as it goes on. `issue-message.ts` holds its text, which the relay shares. |
| `src/services/github-activity.ts` | `syncGithubActivity`: new issues, pull requests, discussions and replies by other people. |
| `src/services/badge.ts` | `appBadgeCount`: what the owner has not seen yet, for the number on the app's icon. |
| `src/services/notifications.ts` | `sendIssueNotifications`, `sendTestNotification`, `reservePushNotification`, `completePushNotification`, `releasePushNotification`, and configuration/result types. Trigger selection, SQL claims, cooldown, bounded fan-out, and expired-subscription cleanup. |

Sanitization covers nested sensitive keys, quoted/escaped JSON and log assignments, header tuples, Authorization/Bearer/Basic values, API/personal keys, session aliases including `X-Session-Id`, `JSESSIONID`, and `PHPSESSID`, URL credentials/query strings/fragments, extension origin IDs, email/IP strings, and Windows/macOS/Linux home-directory usernames including spaces and encoded URL components. Metadata keys and all permitted diagnostic text/identifier fields are checked too. If redacting an identifier or browser/OS version would violate its schema grammar, its replacement is the literal `REDACTED` token. Safe IDs and versions retain their existing values. The anonymous installation hash and immutable request identities remain intact for grouping and replay protection.

The stack parser consumes the original validated stack in memory before sanitizing emitted frame components. This preserves Firefox `function@relative-file.js` syntax that could otherwise resemble an email address. It never returns the raw stack. Extension origins normalize to `extension:///`; query strings and all line/column positions are removed consistently because bundled extensions do not reliably identify which frames are minified. Up to twenty recognizable frames are retained; missing/unparseable stacks use `<unknown>`. Fingerprints hash the JSON tuple `[sanitized original error_category, sanitized original error_code, sanitized original failure_stage, normalized_top_frame, destination]`, excluding derived rule categories and error message text.

The six core classifications preserve the exact Greek suggested actions from the brief. Explicit terminal security/conflict/handoff/rate-limit/server-error/structural/network/timeout evidence takes precedence over historical context. A current 5xx answer (its status, its failed step, the `server_error` code, or `HTTP 5xx` opening the message) is `UPSTREAM_SERVER_ERROR`/`upstream_site`, ahead of the structural rules: an outage page is not a changed site. A timeout is `NETWORK_TIMEOUT` with `unknown` origin, since a slow connection and a slow Nexus look alike; a browser download's `NETWORK_FAILED` or `NETWORK_DISCONNECTED` is `NETWORK_UNREACHABLE`. A recovered primary 429 or old API schema mismatch cannot override a failed fallback handoff/fetch. Isolated API schema mismatches remain `unknown` fault origin; DOM failures remain `client_env` until enough stored installations support the canary. The canary counts distinct installations for the same issue between inclusive server receipt bounds; it returns `UPSTREAM_BREAKING_CHANGE`/`upstream_site` at the configured threshold without modifying stored report snapshots.

### Integration sequence for Phase 3

1. Enforce request-stream size, content type, origin, rate limits, and opt-in payload validation.
2. Compute `fingerprintReport(originalValidatedReport)` while the original stack is available only in memory; create `sanitizeReport(originalValidatedReport)` for persistence and delivery. Never persist or log the original object.
3. Use `classifyReport(sanitizedReport)` for the immutable report's base classification. Atomically create/find the issue and insert the report using the Phase 1 write contract. Only a newly accepted report may schedule delivery.
4. Call `evaluateRules(DB, sanitizedReport, { issueId, now })` after the report is stored, with `now` equal to its server `created_at`. Apply the returned current classification to the issue summary; retained report snapshots keep their base classification at persistence. The current issue evaluation records any later multi-install canary decision.
5. Detect the one `fixed → regressed` transition atomically in the ingestion transaction using SemVer. Pass that transition's immutable event ID as `regressionEventId`; ordinary reports for an already-regressed issue must omit it.
6. Pass the `sendIssueNotifications(...)` promise to `c.executionCtx.waitUntil(...)`. Supply the sanitized report, current rule evaluation, issue ID, new-issue flag, transition ID when applicable, and server decision time. Do not schedule delivery for an idempotent report retry.

`NotificationConfiguration` accepts `dashboardOrigin`, `discordWebhookUrl`, and `vapid: { publicKey, privateKey, subject }`. Optional numeric settings are `cooldownMs` (default 1,800,000), `windowMs` (900,000), `spikeReportThreshold` (10), `distinctInstallThreshold` (3), and `requestTimeoutMs` (5,000 maximum). Convert the matching Wrangler seconds variables to milliseconds when constructing this configuration. Bind the actual secret values at the router boundary; do not store them in report data.

Push is sent only for problems a release could fix: issues in an environment category (network, timeout, Nexus outage, rate limit, security block, another extension, handoff) and the owner's own test reports send none. Priority is regression, upstream change, new problem, spike, then a problem that goes on, which says so at 5, 10, 25, 50, 100, 250… failures. A new problem requires `error`/`fatal` severity; a spike requires ten stored reports and three distinct installations in the detection window. Muted/ignored issues suppress push, and so does the **Προβλήματα του extension** switch. The service independently verifies report receipt ownership before delivery and verifies that regression reports are newer than the fixed version.

Claims use a random ownership token, a thirty-second lease, a unique event identity, and an atomic conditional SQL insert/update. Normal events share the issue cooldown and active-lease gate. A genuine regression bypasses cooldown; a delivered transition cannot send twice. Completion is an atomic D1 batch guarded by ownership; failure releases only the current owner's lease. An expired worker cannot complete or release its successor's claim. `last_pushed_at` changes only after at least one push provider accepts a message.

Push payloads contain the full fingerprint as `tag`, a provider `Topic` of at most 32 characters, an HTTPS `/?issue=<id>` deep link, badge count, trigger, and issue identity. The tag stays the same for the whole life of an issue, so a device replaces the issue's notification instead of adding one; iOS decides this for itself. Regression, new critical, and upstream alerts use high urgency. `sendTestNotification` delivers a test push without creating an issue, sending Discord, or changing issue cooldowns. The protected admin endpoint, device controls and service-worker display are implemented.

### Delivery outcomes and bounds

Both senders return `DeliveryResult` with `ok`, HTTP `status`, `retryable`, `expired`, bounded `retry_after_ms`, and a safe `reason`. Secrets and provider bodies never appear in the result. A successful result means provider acceptance; lock-screen display and user acknowledgement cannot be verified by the sender.

Push endpoints are restricted to HTTPS Apple `*.push.apple.com`, Google `fcm.googleapis.com`, Mozilla `push.services.mozilla.com` and its subdomains, and Microsoft `*.notify.windows.com`. Other providers require an intentional allowlist extension. The service validates canonical base64url key sizes/curve points, matching VAPID keys and contact subject, encrypted plaintext size, URL authorities, and expiration. It does not follow redirects. HTTP 404/410 subscriptions are removed only when their stored endpoint and keys still match the attempted values, protecting concurrent key rotation. Cleanup failures do not abort other sends or discard accepted-delivery cooldowns.

Discord accepts validated Discord-owned incoming webhook URLs, uses `wait=true`, disables all mentions, and clips Unicode safely within Discord embed limits.

**One message per issue.** The first report posts it and `issue_discord_messages` keeps its id; every later report edits it with the new failure count, users, versions and browsers. An edit waits at least a minute after the previous one, and the cron pass brings up to date up to five messages that fell behind. Two reports at once cannot both post: the row's lease decides. Marking the issue fixed or ignored in the app edits the same message. A new message is posted only when the issue comes back after a fix, or when the old one was deleted in Discord.

HTTP attempts time out within five seconds and do not read unbounded response bodies. Retryable provider responses include a bounded `Retry-After` duration of at most 24 hours. The transports do not sleep or automatically retry; callers receive the outcome. Push fan-out uses four workers, an eighteen-second work budget, and at most 100 subscriptions per dispatch. Unattempted/failed deliveries are reported; partial acceptance starts cooldown to avoid resending successful devices. Every started worker settles before a claim is completed or released, and Discord's promise settles independently of push bookkeeping failures.

Delivery uses `waitUntil` best effort rather than a durable queue. Failed all-device sends release the claim and remain eligible for a later explicit retry, but this phase creates no background retry scheduler. An interrupted request/provider timeout can still have an uncertain delivery outcome. Durable exactly-once external delivery is not claimed.

## Phase 3 HTTP API

Only exact `/api/ingest` and `/api/heartbeat` paths are public. They require a canonical Chrome extension origin or Firefox UUID extension origin, even for non-browser clients. Preflight permits only POST with `Content-Type`; credentials are not allowed. Chrome content scripts must send through the extension background context. Both routes return HTTP 202 for a newly stored payload and HTTP 200 with `duplicate: true` for an identical retry. Reusing a retained identity with different data returns HTTP 409. Responses include only the submitted report/heartbeat ID, success flag and duplicate flag.

The public middleware consumes the trusted Cloudflare `CF-Connecting-IP` budget before body parsing and the validated installation budget before full payload validation. Missing or malformed connecting IP is rejected. Default per-minute limits are 60 IP / 20 installation reports and 120 IP / 10 installation heartbeats. Atomic fixed-window D1 buckets contain HMAC-SHA-256 hashes of `[route, scope, subject]`; raw IPs and admin identities are never stored in buckets. Denials return HTTP 429 with `Retry-After`. New buckets perform bounded expired-bucket cleanup. Fixed windows permit bursts across a window boundary; origin checking does not authenticate an extension installation.

Every other path, including unknown APIs and static assets, requires the signed Access assertion. Protected mutations also require an `Origin` equal to the request's HTTPS origin. Responses are `Cache-Control: no-store` with content-type sniffing, framing and referrer restrictions. Unknown API paths return JSON 404 instead of a SPA response. Access verification uses a bounded cache of vendor middleware instances; the pinned middleware owns its trusted JWKS request and exposes no timeout or response-size hook. A JWKS outage fails authentication closed; it can delay the request until the platform network limit.

| Method and protected path | Contract |
| --- | --- |
| `GET /api/admin/summary?tz=<minutes>` | What the first page shows: open/other/closed counts, 14 days of failures in the phone's own days, problems that need attention, versions, store, unread GitHub messages, `badge_count` |
| `POST /api/admin/issues/seen` | `{ids}` (1–100): the owner has these in front of them; returns `badge_count` |
| `GET /api/admin/github-activity` | `{items,unread,last_checked_at,last_success_at}`: what other people wrote, newest first |
| `POST /api/admin/github-activity/read` | `{ids}` (1–100); returns `badge_count` |
| `GET /api/admin/notification-settings`, `PATCH …` | `{problems,reviews,github}` switches |
| `GET /api/admin/overview` | Issue totals, aggregate release health and bounded live spike alerts |
| `GET /api/admin/github-issues` | Open public repository issues, source freshness, cache state and bounded pagination notice |
| `GET /api/admin/github-discussions` | Recent public Atom discussion metadata, source freshness and cache state |
| `GET /api/admin/issues` | `{items,total,page,limit}`; each issue also has `plain`, `failures_count`, `is_new` and `last_browser`; filters `side` (`own`: a release could fix it; `other`), `version`, `browser`, `os`, `destination`, `download_mode`, `status`, `state` (`open`: new, investigating, regressed; `closed`: fixed, ignored), `fault_origin`, `category`, `severity`, `muted`, `q`, `from`, `to` |
| `GET /api/admin/issues/:id` | `{issue,report_summary,latest_report}`; JSON diagnostic fields are parsed |
| `GET /api/admin/issues/:id/reports` | Bounded report pagination |
| `PATCH /api/admin/issues/:id` | Nonempty partial update of `status`, `fixed_in_version`, `github_issue_url`, `muted`; optional original `expected` snapshot; conflicts return 409 |
| `GET /api/admin/releases` | Aggregated release counters and nullable percentages, with version/date/browser/destination filters |
| `GET /api/admin/releases/compare?before=3.1.0&after=3.2.0` | Before/after aggregates and percentage-point deltas, with date/browser/destination filters |
| `GET /api/admin/push/config` | `{public_key}`; never returns private VAPID material |
| `GET /api/admin/push/subscriptions` | Subscription metadata; endpoints and key material remain private |
| `POST /api/admin/push/subscriptions` | Native PushSubscription JSON `{endpoint,expirationTime,keys:{p256dh,auth}}`; returns metadata, 201 new / 200 updated |
| `DELETE /api/admin/push/subscriptions/:id` | HTTP 204 on deletion, 404 when absent |
| `POST /api/admin/push/test` | Strict empty JSON object; delivery summary; one request per minute per verified identity |
| `GET /api/admin/health` | Protected D1 readiness check |

Issue dimensions must match the same retained report. Lists default to page 1 / limit 30 and allow at most 100 rows per page and page 10,000. Date filters use real UTC calendar dates, default to the last 30 days, and permit a maximum 366-day inclusive range. Unknown or duplicate query keys are rejected. Text search escapes SQL LIKE wildcard characters and uses bound parameters. Release percentages and deltas are `null` when their denominator is zero.

Fixed or regressed issues require a valid SemVer baseline. GitHub links must be HTTPS `github.com/<owner>/<repo>/issues/<positive number>` with no credentials, query, or fragment. The independent mute flag suppresses push. Push registration verifies an allowed provider URL and actual P-256 curve point before writing, sanitizes the user-agent, caps the database at 100 subscriptions atomically, and permits existing endpoint key rotation at capacity.

Report creation, immutable retry receipt, distinct installation membership and lifetime counters commit as one D1 batch. Heartbeat receipt insertion and release rollup also commit atomically. Replay bodies are never inserted, so retention cannot restore deleted details or inflate counters. When report details still exist, canonical sanitized bodies must match; after body retention, installation and fingerprint still guard the receipt identity. Only a newly accepted version strictly above a fixed SemVer baseline can atomically create a regression event. Classification enrichment after the transaction is best effort: a failure retains the stored classification and successful acceptance. The issue summary refresh reads the latest retained report's immutable base classification and counts the current receipt window in one atomic SQL statement, so delayed requests cannot overwrite newer evidence or leave a canary undetected.

Discord and eligible push delivery are scheduled through `waitUntil()` only for newly accepted reports. Push window and claim decisions use the later of this request's receipt clock and the issue's latest receipt clock; out-of-order commits cannot hide the third installation's canary or a current spike. Reports copied by the relay are the exception: they wait for Discord first, so that the relay knows whether to post. Notification failures cannot roll back persistence or change an accepted HTTP response. Logs contain fixed event names and random request IDs, without payloads, tokens, SQL errors, provider bodies or URLs. Response latency still includes body validation, HMAC rate checks and D1 writes; the requested 50 ms target needs measurement on the deployed domain and region. No durable queue or automatic retry worker has been introduced.

Local builds can be checked without deployment:

```powershell
npm run check
npx wrangler deploy --dry-run --outdir .wrangler/phase3-dry-run
npm run db:init:local
```

`npm run typecheck` first regenerates the binding types. `npm test` also starts workerd, the Workers runtime that Wrangler installs, for the checks that Node cannot make. A dry run bundles the Worker but does not verify your real Access policy, secrets, Discord delivery or device push display.

For local ingest, run `npx wrangler dev --local-protocol https` with the real ignored development bindings. Notification links require HTTPS, including in local requests. Local admin access still requires a valid Access assertion; the Worker has no development authentication bypass.

## Phase 4 dashboard

Open the configured HTTPS domain after authenticating through Cloudflare Access. Everything is in Greek; only raw technical text stays as it was sent.

- **Αρχική**: whether anything needs attention, 14 days of failures (all of them, and those a release could fix), and tiles for problems, users, store version, reviews and GitHub.
- **Προβλήματα**: three groups, *Του extension* (a release could fix it), *Άλλα* (network, antivirus, a Nexus outage and the like) and *Λυμένα* (fixed or ignored), with search and two filters, version and browser. One row per problem with how many times it failed.
- **Store**: users, stars, listing visitors, version and reviews.
- **Ρυθμίσεις**: notifications and their three switches, devices, muted problems, GitHub, connection.

Protected browser requests validate their destination against the same-origin admin prefix and retain same-origin credentials with manual redirect handling. They use Fetch's `cors` mode so WebKit preserves the real `Origin` on mutations under `Referrer-Policy: no-referrer`; `same-origin` mode instead produces `Origin: null` in WebKit and fails the server's unchanged origin check. `X-Requested-With: XMLHttpRequest` asks Access to return an authentication status rather than redirect an AJAX request. A `403` operation failure does not invalidate an otherwise authenticated dashboard. Actual authentication failures still clear private state. Fixed rejection categories and server-generated request IDs support diagnosis without logging assertions, identities or provider responses.

A problem opens in a native modal sheet: what happened, who is at fault, what to do, failures in total and today, users, browsers and versions, then **Αντιγραφή για Claude**, **Λύθηκε**, **Αγνόησέ το** and **Σίγαση**. **Τεχνικά στοιχεία** stays folded at the end, with the shown report's message, metadata, timeline, page and API state, request context and stack (each only when the report has it) and every retained report. Each sheet has an address (`?issue=<id>`, `?github=<number>`, `?open=notifications|devices|muted|connection|github`), so Back closes it and a notification can open it; `?review=<id>` opens Store at that review.

Lifecycle saves send only changed fields together with `expected: {status,fixed_in_version,github_issue_url,muted,updated_at}` from the displayed issue. The server rejects stale snapshots with 409, even if a newly ingested regression changed status within the same millisecond. Refresh the details and review the new state before retrying. Existing API clients can omit the optional snapshot, but the dashboard always supplies it. An `expected` object alone is not an update.

**Αντιγραφή για Claude** creates a complete Markdown prompt with original grouping data, current and report-time classifications, affected browsers/releases, selected environment, exact breadcrumbs, DOM/API state and stack. Subscription credentials and anonymous installation hashes are excluded. Diagnostic content is labelled untrusted and fenced safely even if it contains Markdown fences. Browsers that deny clipboard access get a selectable complete-text fallback.

Navigation, filter changes, detail requests and report history use aborts and generation checks so late results cannot overwrite the current view or invalidate a newer session. A current request's HTTP 401, HTML login response or manual redirect invalidates the session and clears private view/detail data; responses from cancelled requests are discarded first. HTTP 403 operation failures retain the session and offer retry. The open page refreshes every minute while it is visible, and on returning to the app or coming back online; one that fails leaves what is shown and says so. **Έλεγχος** restores a locked view only after a fresh authenticated health check; **Σύνδεση** preserves the address. The API client does not follow Access redirects or read bearer cookies. Offline/network errors offer retry without pretending that an empty result is live data.

### Install and enable notifications on iPhone

1. Open the real HTTPS dashboard in Safari and finish Access sign-in.
2. Use Safari's Share menu, choose **Add to Home Screen**, and open the installed **Bypass** app. The manifest requests standalone display with local application and maskable icons.
3. Open **Ρυθμίσεις → Ειδοποιήσεις**. Registration of the push-only service worker and retrieval of the public VAPID key happen there; permission is not requested automatically.
4. Tap **Άνοιξέ τες** and respond to the system notification prompt. The permission request occurs directly in that click gesture; `PushManager.subscribe()` uses `userVisibleOnly: true` and the application-server key.
5. Tap **Δοκιμή**. The result distinguishes provider acceptance, partial failure, no registered devices and failed delivery. It sends to all registered devices and is capped at one request per minute per verified identity.

Home Screen installation and a direct user action for notification permission follow <a href="https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/"><kbd>WebKit's Web Push guidance</kbd></a>. The UI detects capabilities rather than assuming a browser version. iOS 27 is the requested target; real installation, native permission behavior, Access session continuity, APNs delivery, lock-screen presentation, badges and notification opening have not been tested on a physical iPhone in this workspace.

An existing browser subscription is synced to the server whenever the page opens. If server registration fails, the local subscription is preserved for retry. Disabling removes the server registration before the browser subscription; an API failure keeps recovery possible. VAPID-key replacement is a separate deliberate action. Denied permission and non-standalone iOS browsers receive guidance. Device lists contain metadata only; endpoints and encryption keys are not displayed. Current-device identity is established through a protected sync rather than persistent client credentials.

The service worker displays a visible bounded fallback for malformed pushes, replaces the notification with the same tag (closing the older one itself where the browser does not), and updates supported application badges without allowing a badge error to suppress a notification. Click handling validates the origin, exact root route, issue ID, trigger and fingerprint before focusing/navigating an existing window or opening a new one. Invalid links open the safe root. “Κλείσιμο” does not navigate. See <a href="https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerGlobalScope/notificationclick_event"><kbd>notification click handling</kbd></a> and <a href="https://developer.mozilla.org/en-US/docs/Web/API/Navigator/setAppBadge"><kbd>application badging</kbd></a>.

The worker has no fetch handler, response cache or offline app shell. Private API/page data is not written to Cache Storage, localStorage or IndexedDB. A browser-managed service-worker registration/subscription persists as required for push. Updates follow the platform lifecycle; fully close and reopen the app when applying a new service-worker version. Access protects the manifest, icons and service-worker script as well as the UI, so physical-device validation of authenticated installation/update fetches is part of deployment verification.

### Styling and browser verification

The dashboard is buildless: plain ES modules (`app.js` for navigation and session, one file per page, `push.js`, `text.js` for Greek numbers and dates, shared `ui.js` component helpers and `ui-icons.js`) and one hand-written stylesheet, `app.css`. The stylesheet follows the owner's router app: near-black page, soft gradient cards with a 26 px radius, black icon tiles, a floating tab bar, blue and orange chart lines. Numbers and dates have no dependency on the browser's Greek locale data. Motion is limited to short transform/opacity animations (plus small colour transitions) and is disabled under reduced motion. The former Tailwind browser runtime was removed: only a handful of utility classes were in use, it compiled styles on every load and it required a third-party script host plus `style-src 'unsafe-inline'`. Static response CSP is now `script-src 'self'` (no third-party script host) with connections, workers, manifests and images restricted to this origin. The app's own markup has no inline style attributes (dynamic sizes such as timeline bars use CSSOM properties), but `style-src` keeps `'unsafe-inline'` because WebKit's built-in `<select>` and date-input shadow trees report style violations under a stricter policy.

Run the browser suite separately after installing its development browser:

```powershell
npx playwright install chromium webkit
npm run test:browser
```

It serves synthetic in-memory data through the actual Hono API, SQLite schema and cryptographically verified test Access JWTs. CI runs the complete suite in both Chromium and WebKit, covering every page and sheet at 320, 390, 430 and 1280 px (fit, touch size, text size, content policy), keyboard and Back, lifecycle persistence and stale conflicts, hostile text, real manual Access redirects and recovery, and deep links. The WebKit origin regression reproduces the former null-Origin rejection and verifies the corrected authenticated mutation against the unchanged origin guard. Headless WebKit's native Push API freezes the browser on Windows and Linux, so its UI contexts block service workers; dedicated push-management and service-worker tests cover those lifecycles separately. Screenshots are written to the ignored `.wrangler/browser-qa/` directory. This is browser verification, not a claim of physical iOS or live provider delivery.

For a temporary local preview with clearly labelled synthetic data, run:

```powershell
node test/helpers/preview-server.mjs
```

The helper prints a loopback-only URL and generates temporary RSA/VAPID keys and an in-memory database. No live external notification delivery is enabled. It emulates the Access edge by supplying signed assertions to the unchanged verifier; it does not add a production auth bypass. Stop it with Ctrl+C. Real deployment still uses the actual domain, Access policies and secret bindings described above.

## Official references

- <a href="https://developers.cloudflare.com/workers/wrangler/configuration/"><kbd>Wrangler configuration: automatic provisioning and required secrets</kbd></a>
- <a href="https://developers.cloudflare.com/workers/static-assets/routing/worker-script/"><kbd>Worker-first static asset routing</kbd></a>
- <a href="https://developers.cloudflare.com/d1/sql-api/foreign-keys/"><kbd>D1 foreign-key enforcement</kbd></a>
- <a href="https://developers.cloudflare.com/d1/worker-api/d1-database/"><kbd>D1 database API and atomic batches</kbd></a>
- <a href="https://zod.dev/api"><kbd>Zod schema APIs</kbd></a>
- <a href="https://github.com/block65/webcrypto-web-push"><kbd>WebCrypto Web Push</kbd></a>
