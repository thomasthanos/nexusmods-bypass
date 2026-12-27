<p align="center">
  <img src="https://raw.githubusercontent.com/thomasthanos/nexusmods-bypass/main/docs/assets/header-site-map.svg" alt="Nexus Mods site map & official API study" width="100%" />
</p>

<p align="center">
  <a href="../README.md"><kbd> ← README </kbd></a>&ensp;·&ensp;
  <a href="../PRIVACY.md"><kbd> 🔒 Privacy </kbd></a>&ensp;·&ensp;
  <a href="../.github/CONTRIBUTING.md"><kbd> 🤝 Contributing </kbd></a>&ensp;·&ensp;
  <a href="../CHANGELOG.md"><kbd> 📋 Changelog </kbd></a>
</p>

<img src="https://raw.githubusercontent.com/thomasthanos/nexusmods-bypass/main/docs/assets/divider.svg" alt="" width="100%" />


This is a study of how nexusmods.com is structured and which **official, documented** interfaces could replace the extension's DOM scraping and internal endpoints. Like the <a href="https://github.com/mytechnotalent/Reverse-Engineering"><kbd>Reverse-Engineering</kbd></a> course, it works from observation, but only through legitimate sources:

- the public API documentation,
- public GraphQL schema introspection (which Nexus serves without authentication),
- the open-source official clients (<a href="https://github.com/Nexus-Mods/Vortex"><kbd>Vortex</kbd></a>, <a href="https://github.com/Nexus-Mods/NexusMods.App"><kbd>NexusMods.App</kbd></a>, <a href="https://github.com/Nexus-Mods/node-nexus-api"><kbd>node-nexus-api</kbd></a>),
- this repository's own code.

Nothing here touches Cloudflare protection, Premium gating or authentication. The download-link logic is out of scope and is not changed by this document.

*Observed 2026-10-12, and later where a row says so. Nexus changes the site often, so treat every selector and field as "true on that date". [Section 10](#10-what-changed-at-nexus-december-2025-to-december-2026) lists what changed at Nexus in the last 12 months.*

---

## 1. Hosts

| Host | What it is | Used by the extension today |
|---|---|---|
| `www.nexusmods.com` | Main site. A Next.js app (`#__next`, `__NEXT_DATA__`, `/_next/static/<buildId>/`) with some legacy server-rendered pages | Content scripts, `GenerateDownloadUrl` form endpoint |
| `users.nexusmods.com` | Account/sign-in (`/auth/sign_in`), OAuth authorization server | Sign-in redirect detection (`content/auth.js`) |
| `api.nexusmods.com/v1/*` | Public REST API. Needs an `apikey` header (or OAuth bearer); otherwise **401** | — |
| `api.nexusmods.com/v2/graphql` | Public GraphQL API (v2). Anonymous reads work; introspection is open; CORS allows the site origin with credentials and `*` without | `nexus-api.js`: collections, file lists, mod details, game ids (since 2.10.0) |
| `api.nexusmods.com/v3/*` | REST API in the making (`openapi.yaml` 3.0.0, read 2026-12-27). Needs a key or OAuth, apart from a few reads of mods | — |
| `api-router.nexusmods.com/graphql` | The router the website itself calls. Same schema as v2 | Fallback of `nexus-api.js`; the collection queries with *Use the official Nexus API* off |
| `graphql.nexusmods.com` | Human-readable v2 reference | docs only |
| `wss://sso.nexusmods.com` | Legacy websocket SSO that issues an app-scoped API key | — |
| `nxm://` | Protocol handler links that mod managers receive | Vortex/NMM download mode (`parseNxmDownloadLink`) |

## 2. Page types and routes

These are the routes as `page-check.js`'s `pageTypeOf`, `main.js`'s `extractRouteDetails` and `nnw.js`'s `MOD_PAGE_PATTERN` classify them.

| Page type (`debugPageType` / page-check) | Route | Notes |
|---|---|---|
| `collection` | `/{gameDomain}/collections/{slug}` and `/…/revisions/{n}` (also `/games/{game}/collections/…`) | `slug` is 6 base-36 characters. No revision means the latest published one |
| `mod` | `/{gameDomain}/mods/{modId}` (optionally `/games/…`) | Tabs are a query string: `?tab=description\|files\|images\|posts\|bugs\|logs` |
| `mod-file` | `/{gameDomain}/mods/{modId}?tab=files&file_id={fileId}` | Slow/fast download chooser. `&nmm=1` is the "Mod manager download" variant |
| sign-in | `users.nexusmods.com/auth/sign_in?…` | Detected so runs stop with a "sign in" error instead of retrying |
| other | home, game hubs, search, users, news | Not actionable. The poll rate drops to idle |

Identifiers you can rely on:
- `gameDomain` (e.g. `skyrimspecialedition`) is stable and is the key for v1 and for many v2 arguments.
- `gameId` is numeric (Skyrim SE = 1704). v2 `mod`/`modFiles` need it. The extension recovers it from `[data-game-id]`/`[game-id]` or from the download endpoint's response.
- `modId` and `fileId` are numeric per game. v2 also has global `uid`s (`modsByUid`, `modFilesByUid`).
- A collection is identified by `slug` plus a `revisionNumber`. Revisions are immutable once published; `latest` flags the current one.

## 3. DOM anchors the extension depends on (fragility register)

| Anchor | Where | Purpose | Fragility | Official-API replacement |
|---|---|---|---|---|
| `#mainContent > div > div.relative > div.next-container`, else `#mainContent .next-container` | `main.js` `findCollectionHost` | Mount point for the control deck. With several columns it is the only one with the title in it, else the first, and the debug log says so | Medium (layout) | None needed; mounting is a UI concern |
| `.bg-surface-low.w-full.space-y-3.rounded-lg.p-4.mt-4` | `main.js` `findCollectionHost` | Nexus's download box on an older collection page, which the deck covers and gives back when it goes. Any card can have these classes, so only a single one in `#mainContent` counts, without the title in it. Not known whether a live page still has it | **High** (Tailwind utility chain) | Same as above. Keep only as a fallback |
| `mod-file-download[file-id]` | `nnw.js` | Web component on the files tab, carrying the file id | Medium | v2 `modFiles(modId, gameId)` gives the full file list |
| `#slowDownloadButton` | `nnw.js` `findSlowDownloadButtons` | Slow-download button, known by its id in every language, but not while its label counts down | Medium | none (download flow; out of scope) |
| `mod-file-download[filesize-bytes][is-managed-download-enabled][is-nmm-download][user-is-logged-in]` | `nnw.js` `offersResumableChoice` | Whether *Slow download* opens Nexus's standard-or-resumable chooser instead of starting (over 500 MB, and `showSaveFilePicker` must exist) | Medium | none (download flow; out of scope) |
| Chooser `[role="dialog"]`/`.nxm-modal-content` with *Standard download* / *Resumable download*; *Pause*, *Resume Download*, *direct download* buttons on the progress panel | `nnw.js` `largeFileChoiceOf`, `isDirectDownloadControl`, `nexusResumableShown` | Resumable downloads (beta). Labels are English-only on Nexus; kept in `selectors.js` `TEXT` | High (beta UI) | none |
| Chooser dialog `.nxm-modal` (headlessui `Dialog`) > `.nxm-modal-backdrop` + `.nxm-modal-content` (close: `.nxm-modal-close-button`) | `nnw.js` `nexusChooserOf`, `renderLargeFileChooser` | Where the extension draws its own question: beside Nexus's hidden panel, inside the dialog, so Nexus's focus trap and Escape still apply | High (beta UI) | none |
| `mod-file-download[user-is-logged-in]` and `[dl-gate-variant]` (seen 2026-11-01: `user-is-logged-in="true"` signed in; no such mark and an account gate signed out, with an empty or `#ERROR…` `download-url`) | `response-classifier.js` `downloadCardSession` | A file page that answered a signed-out visitor is `requires_login`. Both marks must agree, so a rename stops the check rather than refusing a signed-in download | Medium | none |
| `mod-download-modal[file]` (JSON: `name`, `uid`, `category`, `downloadUrl`, `vortexDownloadUrl`) | `download-url-parser.js` (file metadata) | Always the mod's **main** file, whatever `file_id` was asked for; its `vortexDownloadUrl` is `/api/files/<uid>/download?nmm=1`, which redirects to the file page, never to a file | Medium | v2 `modFiles` |
| Site notice `<h3 id="Notice…-title">Error</h3> Object not found.` with no `mod-file-download`, inside the mod's own `#section` | `response-classifier.js` `fileNotice` | A file the mod no longer has (deleted, or another mod's file id) is `file_not_found`; a moderation-titled notice with no card is `moderation_hold`. On an answer for one file (`file_id` in its address), a notice of the *file-safety* kind (its virus scan) is `file_flagged` and one of the *removed-or-hidden* kind is `file_not_found`, the kinds read in `download-url-parser.js` `NOTICE_KINDS` order, adult content first (diagnostics #4, #5, #7) | Medium | v2 `modFiles` |
| `/Core/Libs/Common/Managers/Downloads?GenerateDownloadUrl` (checked 2026-11-01) | `nnw.js` `fetchGeneratedDownloadUrl` (browser downloads only), `background.js` `resolveNdcBrowserUrl` | Never answers `nmm=1` with an `nxm://` link: `[]` signed out, a `files.nexus-cdn.com` web link signed in, so Vortex links are read from the card's `download-url` only, as Nexus's own button does. `[]` too for a file that does not exist or a `game_id` given as a name (only the number is sent); another game's id gives that game's file | High | none |
| `mod-file-download[filename][filesize]`; the `#download-section` child whose text starts with the filename | `nnw.js` `nexusFileRowOf`, `renderFileRow` | The file's name and size line, drawn in the extension's look in place of Nexus's | Medium | v2 `modFiles{ name, sizeInBytes }` |
| `window.showSaveFilePicker` called by Nexus's resumable download with `suggestedName` = the content-address code of `mod-file-download[file-uri]` (seen 2026-11-08: saved as `<uuid>.txt`) | `content/save-picker.js` (page world), `nnw.js` `answerSaveName` | The save window's name and extension for a resumable download; the finished file's name from its first bytes | Medium (beta UI) | none |
| `mod-file-download` shadow root `#download-section` (the panel is the child that is not the file row or `#upsell-cards`); panel texts (*Downloading:*, *Download Paused:*, *previous session*, *Something went wrong*…) | `nnw.js` `nexusPanelOf`, `readNexusPanel`, `syncResumableCards` | Where the extension draws its own resumable-download panel and which state it shows. Unknown text shows Nexus's panel again, and the file's own name is not read as a state | High (beta UI) | none |
| The panel above, and the sign-in box of a signed-out visitor: an `svg` with a `p` beside it, and a link to `https://users.nexusmods.com/register` under them | `nnw.js` `dressNexusBoxes`, `signInBoxesIn` | The only two boxes of Nexus's that get the extension's look, by a class of ours (`nxtk-nexus-panel`, `nxtk-nexus-gate`). No rule goes by Nexus's utility classes, which its other boxes share | Medium | none (cosmetic) |
| Files tab `dt.file-expander-header[data-id][data-size]` (size in KiB, seen 2026-11-01) | `nnw.js` `listedFileBytes`, `sendToLargeFileChoice` | Whether *Manual download* goes to the file's page, where Nexus asks standard or resumable, instead of starting at once | Medium | v2 `modFiles{ sizeInBytes }` |
| `mod-file-download[timeout-seconds]`, re-read when `eligible-for-free-trial` changes | `nnw.js` `skipNexusCountdown` | Setting it to 0 skips Nexus's countdown before a large file starts | Medium | none |
| `.accordion-downloads`, `h3[id^="…"]` | `nnw.js` | File groups on the files tab. In a mod's file archive each box keeps Nexus's parts, hidden by a rule on our mark, and gets our two links beside them | High | v2 `modFiles{ category, primary }` |
| The address of a link: the mod's own page with a `file_id`, or a Nexus download route that names no other game | `nnw.js` `isThisModPage`, `isOwnDownloadLink` | Whether a click is a download of this page. A link to another mod, game or site is the browser's | Low | none |
| A Cloudflare check: `/cdn-cgi/challenge-platform/h/…/orchestrate/…`, `_cf_chl_opt =`, `#challenge-form`, `.cf-chl-interstitial`, and `cf-mitigated: challenge` on an answer | `response-classifier.js` `isChallengeText`, `isChallengeDocument`; `errors.js` | Automation stops and the person completes the check. Its page is in the browser's language (<a href="https://developers.cloudflare.com/cloudflare-challenges/reference/supported-languages/"><kbd>17 of them</kbd></a>), so the English title counts only on a page with nothing of Nexus in it. The passive `scripts/jsd/main.js`, on every page, is no check | Low | none |
| `[data-game-id]`, `[game-id]` | `nnw.js getGameId` | Numeric game id | Medium | v2 `game(domainName){ id }`. Cache it per domain; it never changes |
| `#section .wrap > #featured` | `nnw.js` | Ad/upsell hiding | High | none (cosmetic) |
| Fixed ad and Premium places (`#nonPremiumBanner`, `.ads-holder`, `.bg-nexus-premium-gradient`, ad-slot ids, Tailwind chains) | `content-styles.css`, under `:root:not([data-nxtk-show-upsells])` | Hidden before the page is drawn; `nnw.js` `syncUpsellStylesheet` sets the attribute when *Hide ads and Premium panels* is off. A selector that stops matching just stops hiding | High | none (cosmetic) |
| Ad-blocker notice: a *Continue with adblock* button in a box that also offers *Allow ads* (generated class names; drawn by a third-party script, seen 2026-11-01) | `nnw.js` `answerAdblockNotice` | Closing the notice with its own answer under *Hide ads and Premium panels*. Labels are English-only; kept in `selectors.js` `TEXT` | High | none (cosmetic) |
| `__NEXT_DATA__`, `/_next/static/<id>/_buildManifest.js` | `page-check.js detectBuild` | Nexus deploy id for reports | Low | n/a, already the right approach |
| Sign-out link and profile menu | `page-check.js` | Signed-in detection | Medium | v2 `user`/`preferences` with credentials (see §7, P3) |

## 4. SPA navigation behaviour

- The site is a Next.js app. Moving between mods, tabs and collections uses `history.pushState`, and a content script **cannot observe** those calls.
- How `main.js` copes: it listens for `popstate` and for the Navigation API's `navigate` event where available. A poll compares `origin+pathname+search`: fast on actionable pages, idle elsewhere. `handleRouteChange` is debounced and serialized through a promise chain, so the deck cannot race its own setup.
- A `MutationObserver` re-roots itself when Next swaps `#mainContent`. A self-heal tick remounts the deck if a re-render wiped it.
- Tab changes (`?tab=files`) re-render without a route change, so `nnw.js` observes for `mod-file-download` elements appearing.
- **Recommendation:** keep this design. The poll is the only universally reliable signal. Moving data reads to the API (§6) shrinks what has to happen *after* a navigation to "find a mount point", which makes the race window harmless.

## 5. Data sources

### 5.1 What the extension calls today

| Call | Endpoint | Auth | Status |
|---|---|---|---|
| The operations in `nexus-api.js` `QUERIES` | `api.nexusmods.com/v2/graphql` | site cookies | Public v2, checked every week (§8a) |
| `CollectionRevisionMods`, `CollectionRevisions` as a fallback, or with *Use the official Nexus API* off | `api-router.nexusmods.com/graphql` | site cookies | Same schema as public v2 |
| `GenerateDownloadUrl` | `www.nexusmods.com/Core/Libs/Common/Managers/Downloads` | site session | Internal form endpoint; download flow is **out of scope** |
| `/api/files/…` pages | `www.nexusmods.com` | site session | Internal |

### 5.2 Official GraphQL v2 (`https://api.nexusmods.com/v2/graphql`)

Introspection is public. The top-level queries relevant to the extension:

| Query | Arguments | Useful fields |
|---|---|---|
| `collection` | `slug, domainName, viewAdultContent` | revisions list, `latestPublishedRevision`, game |
| `collectionRevision` | `slug, revision, domainName, viewAdultContent` | `revisionNumber, latest, status, modCount, totalSize, modFiles{ fileId optional updatePolicy version file{…} }, externalResources, collectionChangelog, gameVersions, installationInfo` |
| `mod` | `modId, gameId` | `name, version, updatedAt, status, adultContent, endorsements, downloads, viewerEndorsed, viewerTracked, viewerDownloaded, viewerUpdateAvailable, modRequirements` |
| `modFiles` | `modId, gameId` | `fileId, name, version, category, scannedV2, primary, size/sizeInBytes, date, changelogText, uri, sqid` (the short id at the end of a newer file's name, checked 2026-12-27). A removed file stays in the list with `category: REMOVED`; a new upload is `scannedV2: NOT_SCANNED` for its first minutes; a hidden or unknown mod gives an empty list (checked 2026-12-23). `nnw.js` `fileStanding` asks it when Nexus has no download for a file, to say whether the file was removed or is still being scanned (diagnostics #5, #10) |
| `legacyModsByDomain` | `ids[{gameDomain, modId}], offset, count` | **batch** mod metadata in one request |
| `modsByUid` / `modFilesByUid` | `uids, offset, count` | batch by global uid |
| `fileHash` | `md5` | identify an archive from its hash |
| `game` | `id` or `domainName` | numeric id ⇄ domain |
| `mods` / `collectionsV2` | `filter, sort, facets, offset, count` | search |

Mutations exist for `createModEndorsement` / `abstainFromModEndorsement` and `trackMod` / `untrackMod`. They act as the signed-in user and need a session or OAuth token.

**Observed behaviour:**
- Anonymous queries succeed.
- Adult collections return `ADULT_CONTENT_BLOCKED` unless the viewer is signed in with adult content enabled. `viewAdultContent: true` alone is not enough anonymously.
- A wrong domain returns `NOT_FOUND`.
- The CORS preflight from `https://www.nexusmods.com` allows `credentials: true`, so a content script can call v2 with the user's own session exactly as the site does.

### 5.3 Official REST v1 (`https://api.nexusmods.com/v1`)

Requires an `apikey` header (user key or app key) or an OAuth bearer. Calls relevant here:
- `GET /users/validate.json`: key check, premium flag
- `GET /games/{game}/mods/{id}.json`, `…/files.json`, `…/changelogs.json`
- `GET /games/{game}/mods/updated.json?period=1d|1w|1m`: cheap update checks
- `POST /games/{game}/mods/{id}/endorse.json`, `…/abstain.json`
- `GET|POST|DELETE /user/tracked_mods.json`
- `GET /games/{game}/mods/md5_search/{md5}.json`
- `GET /games/{game}/mods/{id}/files/{fid}/download_link.json`: Premium only, or `?key=&expires=` taken from an `nxm://` link the website issued. Listed for completeness only. **The extension must not use it to get around Premium.**

### 5.4 `nxm://` protocol (from Vortex / NexusMods.App)

```
nxm://{gameDomain}/mods/{modId}/files/{fileId}?key={k}&expires={unix}&user_id={uid}
nxm://{gameDomain}/collections/{slug}/revisions/{n}
```

A mod manager registers the scheme. The website issues the `key`/`expires` pair after the user clicks "Mod manager download" (the free, slow path). The manager then calls `download_link.json` with that pair. The extension's NMM mode already only *forwards* these links.

### 5.5 Authentication options for apps

1. **Personal API key:** shown at nexusmods.com/users/myaccount?tab=api. Nexus allows it for personal tools, but it must not be shipped, and keys for other apps must not be reused (node-nexus-api README).
2. **SSO websocket** (`wss://sso.nexusmods.com`): issues an app-scoped key once the user approves at `nexusmods.com/sso?id=…`. Requires a **registered `appid`**.
3. **OAuth 2 + PKCE** (`users.nexusmods.com/oauth/*`): what current Vortex and NexusMods.App use. Requires a registered client id. It gives a JWT plus a refresh token.

For a browser extension running *on* nexusmods.com, the lowest-friction legitimate option is the **user's existing site session** (v2 with `credentials: 'include'`, as the website itself does). It needs no key handling. Options 2 and 3 need app registration with Nexus.

## 6. Rate limits and how to handle them

| API | Limit (Nexus help centre, June 2026) | Signals |
|---|---|---|
| v1 REST | 20,000 requests / 24 h per user, then 500 / h; resets at 00:00 GMT and on the hour | `X-RL-Daily-Limit/Remaining/Reset`, `X-RL-Hourly-Limit/Remaining/Reset`; **429** when exhausted |
| v2 GraphQL | Separate pool from v1 (third-party clients report this); no `X-RL-*` headers seen on anonymous calls | 429 and Cloudflare challenges when abused |
| Client-side (node-nexus-api / Vortex) | Token bucket: 300 burst (600 Premium), refilling 1 per second; resets to 0 on any 429 | — |

**Recommendations for the extension:**
- Add one `NexusApi` module with a token bucket: 60 burst, 1 per second, which is far below Vortex's. On a 429, back off for `Retry-After` or 60 s with jitter, then 2× up to 15 min.
- Show the countdown in the deck through the existing pause/interrupt UI.
- Batch: `legacyModsByDomain` takes many `{gameDomain, modId}` pairs. One request per 50 mods instead of 50.
- Cache: collection revisions are immutable, so cache `slug@revision` without expiry and only `latest` lookups for ~10 min. Cache mod metadata for 1 h and `game` ids forever.
- Identify the client. Send `Application-Name`/`Application-Version` only once a registered app exists; until then, use the site session like the page does.
- Never retry auth failures (401/403, `ADULT_CONTENT_BLOCKED`). Surface them as the existing typed errors.

## 7. What could move to the official API

| Feature | Today | Official source | Stability gain | Priority |
|---|---|---|---|---|
| Collection mod list | `api-router…/graphql` `collectionRevision` | Same query on **`api.nexusmods.com/v2/graphql`** (documented host) | Medium: documented host, same schema | **P1** |
| Collection revisions / "is there a newer revision" | `api-router` `collection.revisions` | v2 `collection{ latestPublishedRevision… }` + `collectionRevision{ latest }` | Medium | **P1** |
| Mod file list on the mod page (file ids, names, versions, primary, sizes) | DOM `mod-file-download`, accordions | v2 `modFiles(modId, gameId)` | **High**: removes the highest-churn selectors | **P1** |
| Game id lookup | DOM attributes and response sniffing | v2 `game(domainName){ id }`, cached | High | **P1** |
| Mod metadata in the deck (name, version, adult, status) | GraphQL `file.mod` subset | `legacyModsByDomain` batch | Low–medium | P2 |
| Update checks for history ("newer file than you downloaded") | not implemented | v2 `mod{ viewerUpdateAvailable, updatedAt }` or v1 `updated.json` | New feature, cheap | P2 |
| Optional-mod `updatePolicy` / exact-version pinning | not used | `CollectionRevisionMod.updatePolicy`, `version` | Correctness for collections | P2 |
| Endorse / track from the deck | not implemented | v2 `createModEndorsement`, `trackMod` (user session) | New feature. Must be explicit per-click user actions, never automatic | P3 |
| Signed-in / adult-content state | DOM heuristics | v2 `user` / `preferences` with credentials | Medium | P3 |
| Archive identification (Wabbajack import) | name/size matching | v2 `fileHash(md5)` | Higher match accuracy | P3 |
| Downloads | internal endpoint | — | **Out of scope.** No change; Premium-only API paths are not to be used | — |

## 8. Migration plan

**Phase 0: groundwork (no behaviour change)**
1. Add `src/content/nexus-api.js` with:
   - `query(name, gql, vars)` against `https://api.nexusmods.com/v2/graphql` using `credentials: 'include'`,
   - the token bucket and backoff from §6,
   - mapping onto the existing `Errors` codes, reusing `graphqlFault` and `nexus_api_changed`,
   - an in-memory plus `storage.session` cache.
2. Keep queries as named constants with a **schema contract test**: a CI job that introspects the public schema weekly and fails if a field the extension selects disappears. This is the "reverse engineering" early-warning system; it should run alongside `manifest-watch` and post to Discord when it fails.
3. Add `api` to `debugPageType` log entries so reports show which data source failed.

**Phase 1 (P1)**
1. Switch the two collection queries from `api-router` to `api.nexusmods.com/v2/graphql`, keeping `api-router` as a one-shot fallback on network or CORS failure. Verify adult collections still resolve with the session.
2. Resolve `gameId` via `game(domainName)` and cache it permanently. The DOM read becomes the fallback.
3. Build the mod-page file list from `modFiles`. The DOM is used only to *find where to draw buttons*, not for data. The page check gains an "API reachable" item.

**Phase 2 (P2)**
1. Batch metadata with `legacyModsByDomain` for decks of 50+ mods.
2. Honour `updatePolicy` (exact / latest / prefer) in collection runs, and show a "revision N+1 available" badge from `latest`.
3. Add an "updates available" view in history using `viewerUpdateAvailable`, throttled to once per mod per 6 h.

**Phase 3 (P3, needs a product decision)**
1. Endorse/track buttons, only as explicit user clicks, using the user's own session.
2. Hash-based Wabbajack matching via `fileHash`.
3. Optionally register the extension as a Nexus app (OAuth client id) if features outside the site context are ever wanted. Until then, no API keys are stored.

**Non-goals:** no change to the download/bypass path, no use of `download_link.json`, no parallel or segmented downloads, no Cloudflare or auth workarounds.

## 8a. Implementation status (2.10.0)

| Item | Status | Where |
|---|---|---|
| Central API module: token bucket (60 burst, 1/s), 429 backoff honouring `Retry-After` (60 s doubling to 15 min otherwise), memory and TTL cache, permanent cache for published revisions (`storage.local`, 20 entries), in-flight dedupe | ✅ | `src/content/nexus-api.js` |
| Weekly schema watch with Discord alert | ✅ `tests/unit/nexus-api-test.mjs` also refuses a field Nexus has deprecated | `tools/schema-watch.mjs`, `.github/workflows/schema-watch.yml`, snapshot `tests/fixtures/nexus-v2-schema.json` (2026-12-27) |
| P1 collection lookups via `api.nexusmods.com/v2/graphql`, router fallback on network/5xx/404/adult-blocked (never on 403/Cloudflare) | ✅ | `ndc.js` `fetchMods`/`fetchRevisions` |
| P1 game id via `game(domainName)` | ✅ | `nnw.js` `prefetchGameIdFromApi` (DOM is the fallback) |
| P1 mod-page file list from `modFiles`, DOM only for placement | ✅ (archived view: headers without `data-id` matched by unique name+version) | `nnw.js` `loadApiFileList` |
| P2 batched details (`legacyModsByDomain`, 50 per request) | ✅ | `ndc.ensureApiDetails` |
| P2 `updatePolicy` | ✅ badge for latest/prefer when Nexus is newer; opt-in **Follow curator update policy** swaps to the newest active file in the same group (`exact` never changes) | `ndc.applyUpdatePolicy`, `NexusApi.resolveByPolicy` |
| P2 newer-revision badge | ✅ | `ui-collection.js` `showNewerRevisionBadge` |
| P3 endorse/track | ✅ per-row buttons, one request per click, no retries | `ui-collection.js` `runModAction` |
| P3 hash matching | ✅ "Identify archives by hash" in the Wabbajack dialog: local MD5 → `fileHash`. Wabbajack's own xxHash64 values cannot be looked up | `wabbajack-importer.js` `identifyArchives` |
| Registering a Nexus app (OAuth client / SSO appid) | ❌ **not done, by decision.** A future option if features outside nexusmods.com tabs are wanted; it would add `Application-Name/Version` headers and per-app quotas | — |

Feature flags (in-page settings): **Use the official Nexus API** (default on; off restores pre-2.10 behaviour byte-for-byte for collection queries), **Follow curator update policy** (default off), **Endorse and track buttons** (default on, only with the API on).

## 9. Risks

- `api-router` versus the v2 host could differ in cookie or session handling for adult content. Phase 1 keeps the fallback and should be checked by a manual run on an adult-flagged collection while signed in.
- The v2 schema is versioned only implicitly, so the weekly introspection diff (Phase 0.2) is what turns silent breakage into a CI alert.
- Rate-limit headers are not exposed on anonymous v2 calls, so the client-side bucket is the only guard. Keep it conservative.

## 10. What changed at Nexus, December 2025 to December 2026

Three tables, by how each change is known. `www.nexusmods.com` answers anything but a person's browser with a Cloudflare check, which is never worked around, so its news posts were read only as a search engine's excerpts.

### 10.1 Read at the source

| Date | What changed | Source | What it means here |
|---|---|---|---|
| 2026-05-12 | Terms of Service updated. §10: downloading "in a manner that significantly exceeds normal and expected usage is prohibited without our express permission", through the API too. §11: no scraping by robots | <a href="https://help.nexusmods.com/article/18-terms-of-service"><kbd>Terms of Service</kbd></a> | One file at a time. A run waits as long as Nexus asks, and pauses after 8 failures in a row for one reason or 12 such waits in a row. Nothing here copies or indexes the site |
| 2026-11-18 | Vortex 2.11.0 says "File already downloaded" when the archive is on disk | <a href="https://github.com/Nexus-Mods/Vortex/releases"><kbd>Vortex releases</kbd></a> (no year shown; 2.1.1 is of June 2026) | A file sent a second time may show this in Vortex. Not seen yet |
| 2026-12-01 | API v3: an upload needs its `md5`. Making uploads and collections is stable; reading mods, files and versions is experimental and "may change significantly or be removed". v1 is called legacy, v2 is not mentioned | <a href="https://api.nexusmods.com/openapi.yaml"><kbd>openapi.yaml</kbd></a> (read 2026-12-27, the first 100,000 of 178,045 characters) | Not used. v2 answers the site's own session without a key. Worth another look when `GET /mods/{id}/files` is stable. Its `download-link` is out of scope, as v1's is (§5.3) |
| 2026-12-07 | Vortex 2.12.0. Its beta of 3 December fixed "Collection rules skipped on pause and for late-installed members" | <a href="https://github.com/Nexus-Mods/Vortex/releases"><kbd>Vortex releases</kbd></a> | Nothing to change: the collection is added in Vortex, which applies its rules |
| 2026-12-27 | v2 schema: `Game.preRelease` and `adoptLegacyModFile` are new since 2026-11-01, and nothing the extension asks for is gone. `Mod.adult` is deprecated for `adultContent` | public introspection | `Mod.adult` is no longer asked for. Nothing read it, and once it is removed no collection would have loaded |
| 2026-12-27 | 6,212 games in the public list | <a href="https://data.nexusmods.com/file/nexus-data/games.json"><kbd>games.json</kbd></a> | The 49 games of the Wabbajack import have the ids given there |

### 10.2 Seen on the site

By people who use the extension, or in a signed-in browser. The changelog of the release named has the details.

| Date | What changed | Release | What was done |
|---|---|---|---|
| About 2026-10-24 | The link generator answers `[]` for some files and accounts. By 2026-11-01 it gives no `nxm://` link at all | 3.3.4, 4.0.0 | Vortex links are read from the file page's download card only |
| 2026-11-01 | For a file over 500 MB Nexus asks *Standard download* or *Resumable download* (beta) | 4.0.0 | The question is the person's to answer; no automatic start goes around it |
| 2026-11-01 | A third-party notice asks to turn the ad blocker off | 4.0.0 | Closed with its own *Continue with adblock* |
| 2026-11-02 | A notice stands in place of a file's download card, most often about its virus scan | 4.0.1, 4.1.2 | The person reads which kind it is, and a run passes over that file |
| 2026-11-03 | The generator gives some newer files a Nexus address that sends on to the file server, a step the browser blocks for a request with cookies | 4.0.2 | Asked once more without cookies |
| 2026-11-08 | A resumable download is saved under the code in its address, as `<uuid>.txt` | 4.1.0 | The save window offers the file's real name |
| 2026-12-15 | A newer file's name comes only with the file (`Content-Disposition`): `void_Audi_RSQ 27523 1.0.3 2026-08-12T12-51Z FKtYKraZp.zip`, which is the name, mod id, version, upload time and `ModFile.sqid` | 4.1.6, 4.1.8 | Firefox can ask for that name, and Import knows this form |
| 2026-12-23 | `modFiles` keeps a removed file and marks a new one as not scanned yet | 4.1.8 | A file without a download says why |
| 2026-12-26 | A plain request to the site gets HTTP 403 with `cf-mitigated: challenge` | — | Live pages are checked by a signed-in person, not by a tool |

### 10.3 Not confirmed

Read only as excerpts, or with an effect here that nobody has seen.

| Date | What it says | Source | What it may mean here |
|---|---|---|---|
| April 2026 | Resumable downloads are tried out, for free accounts, manual downloads and files over 500 MB | <a href="https://www.nexusmods.com/news/15494"><kbd>April roundup</kbd></a> | The start of the question seen on 2026-11-01 |
| 2026-06-11 | Files uploaded from this day on download under the name on the mod page, without mod id, version and time. A form `{FileName}_{Version}_{UniqueSlug}.{ext}` was planned (`SkyUI_6.11_trg5df.zip`) | <a href="https://www.nexusmods.com/news/15521"><kbd>June roundup</kbd></a>, <a href="https://forums.nexusmods.com/topic/13539100-changes-to-downloaded-file-names/"><kbd>forum</kbd></a> | Import knows the plain name and the form of 2026-12-15. It does not know the planned one, so such a file would be downloaded again. Should one be reported, `ModFile.sqid` says exactly which file it is |
| July 2026 | Downloads over 500 MB get over a lost connection, and all download questions look alike | <a href="https://www.nexusmods.com/news/15549"><kbd>July roundup</kbd></a> | Fits `RESUMABLE_MIN_BYTES` in `nnw.js` |
| September 2026 | "Sqid links are now clickable directly on file download pages" | <a href="https://www.nexusmods.com/news/15630"><kbd>September roundup</kbd></a> | A new link on a file's page. Its address and place are not known: a click on it must not start a download, and the extension's own file line must not hide it |
| October 2026 | Work on the speed of the whole site and on fewer outages | <a href="https://www.nexusmods.com/news/15648"><kbd>October roundup</kbd></a> | Nothing seen |
| November 2026 | Vortex sends free accounts to the file's page to download; Premium installs with one click | <a href="https://www.nexusmods.com/news/15681"><kbd>November roundup</kbd></a> (no year in its title) | More people reach a file's page from Vortex. Nothing to change |

## Sources

- node-nexus-api README (auth, SSO, throttling): https://github.com/Nexus-Mods/node-nexus-api
- v2 reference: https://graphql.nexusmods.com/ and public introspection of `https://api.nexusmods.com/v2/graphql` (2026-10-12, 2026-12-27)
- v3 description: https://api.nexusmods.com/openapi.yaml (2026-12-27)
- Terms of Service: https://help.nexusmods.com/article/18-terms-of-service (2026-12-26)
- Rate limits: https://help.nexusmods.com/article/105
- Vortex (nxm handling, OAuth, collections): https://github.com/Nexus-Mods/Vortex
- NexusMods.App: https://github.com/Nexus-Mods/NexusMods.App
- This repo: `src/content/main.js`, `nnw.js`, `ndc.js`, `page-check.js`, `auth.js`

<img src="https://raw.githubusercontent.com/thomasthanos/nexusmods-bypass/main/docs/assets/divider.svg" alt="" width="100%" />

<p align="center">
  <a href="https://github.com/thomasthanos"><img src="https://raw.githubusercontent.com/thomasthanos/nexusmods-bypass/main/docs/assets/footer.svg?v=3.3.7" alt="Built with care by ThomasT. Not affiliated with, endorsed by, or connected to Nexus Mods." width="100%" /></a>
</p>
