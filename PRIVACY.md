<p align="center">
  <img src="docs/assets/header-privacy.svg" alt="Privacy policy - NexusMods Bypass" width="100%" />
</p>

<p align="center">
  <a href="README.md"><kbd> ← README </kbd></a>&ensp;·&ensp;
  <kbd><b> 🔒 Privacy </b></kbd>&ensp;·&ensp;
  <a href=".github/CONTRIBUTING.md"><kbd> 🤝 Contributing </kbd></a>&ensp;·&ensp;
  <a href="CHANGELOG.md"><kbd> 📋 Changelog </kbd></a>
</p>

<img src="docs/assets/divider.svg" alt="" width="100%" />


**Last updated:** 27 December 2026
**Publisher:** Thomas Thanos

NexusMods Bypass has no analytics SDK, advertising SDK, tracking pixel, account system, or background analytics. Optional technical error reporting is described below. The published extension source is not minified or obfuscated, so these claims can be audited.

## Data stored on your device

- Settings such as download flow, pacing, download folder, and language override.
- Local download history used to skip files that already completed and to resume interrupted runs, with the date, the type and the number of files of each collection's last complete run, and a count of finished downloads.
- For a collection download running in the background, the file it is on, the name that file is saved under, the path of the link it is downloading from (without the query string, so without the link's signature) and a timestamp that stands for the browser session it began in. After a browser restart this keeps the queue from mistaking somebody else's download for its own, and lets the file start again under its own name. The number of the tab a collection runs in is saved with such a timestamp too, because after a restart another page can have that number.
- A rolling log of the latest 50 extension errors, used only to prepare readable bug reports and to list the recent problems on the debug log page.
- While a single file downloads in the browser, the number of the tab it was started from, the file's public identifier and its page, so that this page can say if the download stops. This is kept in session storage, which the browser empties when it closes.
- Only while **Debug logs** is on (it is off by default): the last 400 lines of what the extension did, such as a request and its status, how long it took, where the file goes and a random identifier of that download. A line can name a public file identifier or, for a large file, the name it is saved under. It holds no signed link. The lines stay on your device until you clear them on the debug log page or remove the extension, and leave it only in a report you choose to send with them, or as described under **Extra automatic diagnostics** below.
- After the separate private-diagnostics opt-in, a randomly generated installation seed and a bounded queue of pending reports. Only the seed's SHA-256 hash is sent to the diagnostics service; it is not derived from your Nexus account or device fingerprint.

A short list of the last few actions the extension took is also kept, so that a bug report can show
what led up to a fault. That list is held in memory only, is capped at eight short entries, and is
gone as soon as the page is closed or reloaded. It is never written to storage.

Settings, download history and report queues are stored in local browser extension storage. A single-file automatic Vortex route attempt also keeps the public game/file identifiers and a timestamp in that Nexus tab's session storage. This five-minute guard prevents a route returning to the file page from starting a reload loop. It contains no signed URL, token or account information and disappears when the tab's session ends.

## Network activity

The extension makes only the Nexus Mods requests needed to resolve and start downloads - the same requests the browser would make when the corresponding buttons are clicked manually. Collection, mod and file details are read from Nexus Mods' documented API (`api.nexusmods.com`) with your existing Nexus session, the same way the site does; no API key is stored. Endorse and Track are sent only when you click those buttons. "Identify archives by hash" hashes your files locally and sends only the MD5 to Nexus. It does not transmit extension data to the publisher or to an analytics service, except manual reports you choose to send and technical errors after you enable automatic reporting (below).

The links on the **Support and take part** screen (GitHub, GitHub Sponsors, Patreon, Buy Me a Coffee, Ko-fi, PayPal, Revolut and the review page of the store the extension came from) are ordinary links. The extension contacts none of these sites itself, and a link opens only when you click it.

## Cookies

While **Hide ads and Premium panels** is on, the extension writes one first-party Nexus Mods cookie, `ab`, which is the timer Nexus uses to decide whether a download's ad countdown has elapsed. It is written on nexusmods.com only, expires by itself after five minutes, is never read back, and is never sent anywhere other than Nexus Mods. Because it expires inside five minutes and a collection run takes longer, an open collection tab rewrites it at most once a minute for as long as that run lasts; the value written is the same each time. Turning that setting off stops it being written. The extension reads no other cookies and does not request the browser's cookies permission.

## Bug reports

The **Report a bug** action opens a GitHub issue form with recent errors, and the last few actions the extension took, included in the draft. The **Add details** button on an error opens the report page for that specific incident, with a stable error reference that also appears in Discord. The **Send bug report** page shows the exact JSON that would be sent - version, browser, a settings snapshot (the download folder only as "custom"/"default"), recent errors and, only if you tick it, the local debug log - and you can copy it, open a GitHub issue, or send it. Everything is redacted first, before it is stored and again before it is shown or sent: user names, emails, IP addresses, cookies, tokens, keys, local file paths and the query strings of addresses are replaced with a mark such as `[token]` or `[path]`. Of a local path only the kind of file stays.

Sending goes to the maintainer's report relay (`nexusmods-bypass-relay.mariosthanos3.workers.dev`). Manual reports and automatic reports without the separate private-diagnostics opt-in use its reporting endpoint. It forwards manual reports to a private Discord channel (and optionally email). It hands automatic error reports to the maintainer's private diagnostics dashboard, without an installation identifier or operating system (see *Private maintainer diagnostics* below), and the dashboard keeps one Discord message per problem. Only if the dashboard does not answer does the relay post that short message itself. Manual reports are not copied to the dashboard. Reports use standard CORS requests allowed by the relay. No additional host permission is declared or requested. Clicking Enable in the Nexus page invitation saves your reporting choice directly, without opening another page. Choosing No thanks, dismissing with Escape, or leaving it alone keeps reporting off. The invitation has labelled controls, screen-reader announcements and keyboard support. The relay itself keeps no copy of the report. It stores only separate per-IP rate-limit counters for manual and automatic reports (until the end of the hour) and, for automatic error reports, a fingerprint of the version and error reference (one hour, or six hours for network errors), so duplicates are not forwarded repeatedly. If a report cannot be delivered, the relay writes a one-line technical note to its Cloudflare log: the report's id, type, error code, extension version and the HTTP status, never the report text or your IP address. The relay receives your IP address for rate limiting; it is not forwarded to Discord. For the dashboard copy, the relay passes it to the diagnostics service, which uses it only for rate limiting and stores an HMAC hash, never the address. Technical reporting is not a guarantee of anonymity.

**Automatic error reports** remain off by default. After an extension update, a dismissible invitation appears once across your Nexus Mods tabs, on the first visible page loaded with the updated extension. It does not enable anything. Choosing No thanks or closing it leaves reports off; future updates do not repeat the invitation. Users who already enabled reporting are not asked again. You can also enable or disable reporting from the report page.

After you explicitly enable reporting, new extension faults send a small technical record: extension version, browser name and major version, stable error reference, error code and HTTP status, redacted technical cause and action, packaged script position, page **type** (collection/mod/Nexus/extension), occurrence count and first/last observation times. When a download ends without a link or a request fails, the technical cause also lists what each Nexus request answered: its HTTP status, how long a failed request took, and the shape of the answer (body type, JSON field names, which link fields came back empty, the kind of site notice and of any link it held, whether the page carried a captcha, a form to a download route or an automatic reload, and the kind of page a download route sent the request on to), and whether the ad-timer cookie was off because **Hide ads and Premium panels** is off, never the answer's text or the link itself. When a Nexus page no longer looks the way the extension expects, the technical cause lists the page's structure: whether it is the newer or the older Nexus layout, whether it has a main region, a heading and a footer, the names of up to five of its custom elements and of three of Nexus's fixed test hooks, roughly how much text it has and the kind of title (for example "not found"). For a page that shows nothing of the mod, it also says which words of a short fixed list the page mentions (such as "hidden", "removed" or "not found"). It never contains the page's text, its title or an identifier. When Nexus has no download for a file, the technical cause also says how Nexus's public file list describes that file, as its category and virus-scan state (for example "MAIN, VERIFIED") or "not in the list". No complete page URL, page content, download history, settings snapshot, account details or full stack trace is included. Ordinary conditions such as being offline, needing to sign in, cancelling a download, a full disk or Nexus rate limiting stay local. Background faults and confirmed collection-download failures use the same reporting path.

Distinct faults can send immediately. Repetitions are grouped per fault and sent no sooner than one hour (six hours for network errors) after its last confirmed report. Delivery is limited to ten confirmed reports and thirty delivery attempts per UTC day. Pending diagnostics are kept locally, with a maximum of twenty distinct faults and a lifetime of 24 hours. Failed sends retry with a 15-second request timeout and increasing delays, up to six attempts; rate limiting honours Retry-After. Invalid reports are discarded. Disabling reporting aborts the current request where possible and clears the local pending queue. Reports already delivered cannot be withdrawn by disabling the setting.

For automatic reports the Discord channel holds one short message per problem, which is edited as the problem goes on: what went wrong in plain words, how many times it failed, how many users are known to be affected, when it last happened, and the extension versions and browsers it came from. It has no attachment, technical cause, page, identifier or debug line. Those stay in the dashboard.

**Extra automatic diagnostics** are a separate choice on the report page, off by default even if basic reports are enabled. Only this second explicit opt-in adds public expected/received file identifiers and up to twenty redacted debug lines from the same **page type** during the two minutes before the incident. This is not necessarily the same tab. The choice does not turn on debug recording; it sends only lines already recorded locally. No page content, settings snapshot, account information or signed link is added. They are stored in the private dashboard (and included in the optional email copy), not posted to Discord. Disabling either reporting choice aborts in-flight delivery where possible and clears pending reports. Reports already delivered cannot be recalled. Manual reports still show their exact JSON for review before sending.

### Private maintainer diagnostics

**Private diagnostics dashboard** (`PrivateDiagnostics`) is another explicit choice in the extension's Diagnostics settings and report page. It is off by default and requires **Automatic error reports**. Enabling basic or extra automatic reports alone does not enable it. With this choice enabled, a new automatic incident uses the private diagnostics path instead of also sending a legacy automatic report, and adds the operating-system family and installation identifier described below. Manual reports keep their existing destination and preview.

The new path sends redacted technical error information, extension version, browser family/version, operating-system family, download mode/destination, occurrence count and an installation identifier made by hashing a randomly generated local seed. It does not send the full user agent or derive identity from an email, Nexus account, API key or hardware fingerprint. Extra recorded debug lines and public file identifiers are included only when **Extra automatic diagnostics** is separately enabled. A report has a random UUID and the same saved body is reused for retries, so a lost response does not create a second report.

The existing relay forwards these requests through a fixed Cloudflare Worker service binding to the maintainer's diagnostics service. Sanitized reports, issue classifications, receipt identities and pseudonymous installation hashes are stored in an EU Cloudflare D1 database. The maintainer reads them through a dashboard protected by Cloudflare Access and MFA; each problem also has one short message in the private Discord channel, as described above, and some of them send a short notification to the maintainer's own devices. The diagnostics service receives the trusted client IP for rate limiting and stores HMAC hashes in rate-limit buckets, not raw IP addresses. The service currently has no scheduled deletion job: retained records remain until the maintainer removes them. Disabling reporting clears pending local reports and aborts in-flight delivery where possible; it does not erase reports already stored or delivered.

The relay also sends every automatic error report from its other endpoint to this dashboard, which counts them, repeats included. The copy keeps part of the automatic report: extension version, occurrence count, browser family and version, error code and HTTP status, redacted technical cause, packaged script position and first observation time, with download mode and destination taken from the recorded action, plus the extra debug lines and public file identifiers only when **Extra automatic diagnostics** is enabled. It has no installation identifier and no operating system, so it never counts as an installation. Its identifier is derived from the report's content, so a retried report is stored once. Manual bug reports are not copied. The copies are stored, protected and retained like the reports above.

This integration sends errors only. It does not enable heartbeat telemetry, count successful downloads, import old Discord reports, or turn an error count into a download-attempt count.

## Store listing analytics in the private dashboard

The maintainer's dashboard can connect to the existing Google Analytics property for the Chrome Web Store listing. This measures visits to the Store listing, not activity inside the installed extension. Connecting it adds no analytics code or tracking requests to the extension.

The maintainer authorizes Google's `analytics.readonly` permission. The server reads aggregate realtime, weekly and historical user reports from the fixed listing property, and its creation date and reporting timezone where accessible. OAuth credentials are stored as encrypted Cloudflare Worker secrets; short-lived aggregate report snapshots are stored in the private EU D1 database. Credentials and access tokens are not sent to dashboard JavaScript. This information is used to display listing statistics, not for advertising, sale, or user profiling. The maintainer can revoke the connection through the Google account's third-party access controls.

The dashboard also reads public Chrome Web Store user totals, rating totals, version information and written reviews, including the public reviewer name, rating, comment and dates. These public records are stored to identify new reviews and prevent repeated alerts. New reviews can appear in the private dashboard and be delivered to the maintainer's subscribed push devices. They are separate from technical error reports and are not extension usage telemetry. Saved review records currently remain until the maintainer removes them.

## Downloads permission

The `downloads` permission starts browser downloads and places files in the configured subfolder. It does not read the user's existing download history.

The `downloads.ui` permission (Chrome and Edge only; Firefox builds omit it) lets the extension hide the browser download bubble while a collection download is running and turn it back on when the run finishes, stops or fails. It grants no access to download data.

## Optional JDownloader permission

Only if you turn on **Send browser downloads to JDownloader**, the extension opens a page with an **Allow** button and the browser asks you to confirm. Chromium grants access to `http://127.0.0.1:9666`; Firefox grants access to `http://127.0.0.1` because its host permissions cannot specify a port. In both browsers, the extension uses this permission solely to send file links and names to JDownloader's External Interface on port `9666` and read its acknowledgement. You can remove the permission in the browser's extension settings at any time.

## Optional file-name permission (Firefox)

Firefox names a download only by its link, and a newer Nexus file's link has no name. The name Nexus gives the file arrives in the download server's answer, which the extension can read only with a permission for `https://*.nexus-cdn.com`. The first time Firefox downloads such a file, the extension opens a page with an **Allow** button once. If you allow it, the extension reads that name before the download starts and saves the file under it. It reads only the answer's headers and the first bytes, and sends nothing. Without the permission, files get a name built from Nexus's file details. You can grant or remove it at any time in Firefox's add-on settings. Chrome, Edge and Opera read the name themselves and never ask.

## Scripting permission

The `scripting` permission lets the extension add parts of its own packaged code — the collection downloader, the settings dialog, the bug report builder and the Wabbajack importer — to a Nexus Mods page the first time that page needs them, instead of loading them into every page. It is used only on nexusmods.com and only with files inside the extension package. It gives the extension no access it did not already have there, and nothing is fetched from anywhere else.

## Your controls

**Restore Defaults** clears the saved configuration. Removing the extension removes its locally stored data.

Third-party requests to Nexus Mods remain subject to Nexus Mods' own terms and privacy policy. NexusMods Bypass is not affiliated with, endorsed by, or connected to Nexus Mods.

Material changes to this policy will be reflected in its update date and in the public commit history.

<img src="docs/assets/divider.svg" alt="" width="100%" />

<p align="center">
  <a href="https://github.com/thomasthanos"><img src="docs/assets/footer.svg?v=3.3.7" alt="Built with care by ThomasT. Not affiliated with, endorsed by, or connected to Nexus Mods." width="100%" /></a>
</p>
