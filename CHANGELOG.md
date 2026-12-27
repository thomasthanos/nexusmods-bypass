<p align="center">
  <img src="docs/assets/header-changelog.svg" alt="Changelog" width="100%" />
</p>

<p align="center">
  <a href="README.md"><kbd> ← README </kbd></a>&ensp;·&ensp;
  <a href="PRIVACY.md"><kbd> 🔒 Privacy </kbd></a>&ensp;·&ensp;
  <a href=".github/CONTRIBUTING.md"><kbd> 🤝 Contributing </kbd></a>&ensp;·&ensp;
  <kbd><b> 📋 Changelog </b></kbd>
</p>

<img src="docs/assets/divider.svg" alt="" width="100%" />

Release notes and historical commits for NexusMods Bypass. Recent releases are listed first; older
commits remain grouped by date with links to the corresponding changes. Pre-split history
(before 2026-08-24) is preserved below.

<p align="center">
  <a href="https://github.com/thomasthanos/nexusmods-bypass/releases/latest"><kbd> Latest release ↗ </kbd></a>&ensp;·&ensp;
  <a href="#release-4-1-9"><kbd> 4.1.9 </kbd></a>&ensp;·&ensp;
  <a href="#release-4-1-8"><kbd> 4.1.8 </kbd></a>&ensp;·&ensp;
  <a href="#release-4-1-7"><kbd> 4.1.7 </kbd></a>&ensp;·&ensp;
  <a href="#release-4-1-6"><kbd> 4.1.6 </kbd></a>&ensp;·&ensp;
  <a href="#release-4-1-5"><kbd> 4.1.5 </kbd></a>&ensp;·&ensp;
  <a href="#release-4-1-4"><kbd> 4.1.4 </kbd></a>&ensp;·&ensp;
  <a href="#release-4-1-3"><kbd> 4.1.3 </kbd></a>&ensp;·&ensp;
  <a href="#release-4-1-2"><kbd> 4.1.2 </kbd></a>&ensp;·&ensp;
  <a href="#release-4-1-1"><kbd> 4.1.1 </kbd></a>&ensp;·&ensp;
  <a href="#release-4-1-0"><kbd> 4.1.0 </kbd></a>&ensp;·&ensp;
  <a href="#release-4-0-3"><kbd> 4.0.3 </kbd></a>&ensp;·&ensp;
  <a href="#release-4-0-2"><kbd> 4.0.2 </kbd></a>&ensp;·&ensp;
  <a href="#release-4-0-1"><kbd> 4.0.1 </kbd></a>&ensp;·&ensp;
  <a href="#release-4-0-0"><kbd> 4.0.0 </kbd></a>&ensp;·&ensp;
  <a href="#release-3-3-7"><kbd> 3.3.7 </kbd></a>&ensp;·&ensp;
  <a href="#release-3-3-6"><kbd> 3.3.6 </kbd></a>&ensp;·&ensp;
  <a href="#release-3-3-5"><kbd> 3.3.5 </kbd></a>&ensp;·&ensp;
  <a href="#release-3-3-4"><kbd> 3.3.4 </kbd></a>&ensp;·&ensp;
  <a href="#release-3-3-3"><kbd> 3.3.3 </kbd></a>&ensp;·&ensp;
  <a href="#release-3-3-2"><kbd> 3.3.2 </kbd></a>&ensp;·&ensp;
  <a href="#release-3-3-1"><kbd> 3.3.1 </kbd></a>&ensp;·&ensp;
  <a href="#release-3-3-0"><kbd> 3.3.0 </kbd></a>&ensp;·&ensp;
  <a href="https://github.com/thomasthanos/nexusmods-bypass/releases"><kbd> All releases ↗ </kbd></a>
</p>

<a id="unreleased"></a>

## Unreleased

<a id="release-4-1-9"></a>

## 4.1.9 — 2026-12-27

- **Nothing asks for support any more.** The popup and the collection panel asked for a review, a star or a donation after some downloads. Those questions are gone. One card at the bottom of the popup opens a screen with six ways to give, each with its own mark, and what helps for free. All of it is optional, and nothing opens until you click it.
- **A download that stops half-way is told on its page.** A lost connection, a link that ran out, a full disk or a file the browser blocked only showed in the browser's own list. The page you started it from now names the file, says why it stopped and has a **Retry** button, which asks Nexus for a new link.
- **A collection pauses when Nexus refuses every file.** After eight files in a row with the same reason, or twelve "too many requests" answers in a row, it pauses, keeps its place and says why on the page and in the popup. It used to ask for every file that was left, up to six times each.
- **Signed out in the middle of a collection?** It stops and asks you to sign in. Every file that was left used to be tried and marked as failed.
- **A collection to Vortex waits when Nexus says "too many requests".** It ended at the second such answer, and the next run sent every file again.
- **Retry failed, to Vortex, is a run like any other.** It sent its files one straight after another, without the pause Vortex and the browser need between two links, and beside a run in another tab.
- **Files Nexus is slow to answer for are no longer lost.** With **Wait for a download link** above 30 seconds, the browser stopped the extension while it was still waiting. The file was asked for again every minute and never came.
- **The same collection can no longer start in a second tab** when its own tab has been in the background for a while. If the browser had put that tab to sleep and you started the collection elsewhere, the first tab stops when it wakes up, instead of sending every file to Vortex a second time.
- **Download history says what a finished collection did.** After a complete run it said "0 downloaded, 40 not downloaded yet" and offered to send everything again. It now shows the last complete run with its date. **Clear history** can be undone until you close the dialog.
- **"Select all" takes only the mods your search shows.** Select all, Deselect all, Invert selection and Shift+click also changed the hidden ones, and they were downloaded.
- **Links to other mods, other games and other sites open again.** On a mod's page every link to a file was taken as a download of this page's game: a Fallout 4 link on a Skyrim page downloaded the Skyrim file with the same number.
- **A file you clicked keeps coming when you open another tab of the mod.** Opening the description or the posts while the link was looked up dropped the download without a word.
- **Nexus's own buttons and boxes stay as they were.** A button that is only an icon lost it, "Downloading!" stayed on a button for good, boxes that have nothing to do with downloads got the extension's look, and a collection's download box did not come back after you left the page.
- **More of it works in every language of the browser and of Nexus.** The slow download button is found by its own id, and a Cloudflare check by its own marks. A mod called "Just a moment" is no longer taken for a check, and a file called "Preparing for Winter" no longer for a download that has started.
- **Hidden Premium panels stay hidden** when Nexus draws them again.
- **Wabbajack lists: five more games.** Vampire: The Masquerade - Bloodlines 2, American McGee's Alice, Alice: Madness Returns, Dune: Awakening and Days Gone.
- **Failed files are told in words.** The log and the summary showed codes such as `page_request_failed` or `NETWORK_FAILED`. They now say what happened, and the copied list keeps the code. **Open failed pages** gets to all of them, ten with each click; it opened the first ten and said nothing of the others. The summary of a collection you stop counts the files it skipped, too: it said "0 skipped".
- **Settings that are open follow a change made elsewhere.** A switch pressed in the popup or in another tab did not show, and the next change in the dialog put the old value back. **Restore Defaults** no longer reloads a page with a running download, and a dot marks each setting that is not at its default.
- **Keyboard and screen readers.** Dialogs, menus and the list of mods work without a mouse, Escape closes an open menu before the dialog behind it, and every control shows where the keyboard is. A notice stays, and the tab it is about to close stays open, while the mouse or the keyboard is on it. A screen reader no longer reads the extension's Greek or Japanese with an English voice.
- **A calmer look that is easier to read.** One button design and one switch everywhere, dark text on amber instead of white, solid panels instead of blurred glass, and no more text of 9 to 11 pixels on the report page. With reduced motion nothing moves. In the popup every switch has a picture that lights up when it is on, and the help is three numbered steps. The popup can be scrolled when the browser gives it less room, as at 125 and 150 % zoom.
- **The collection panel and the list of mods fit a narrow window,** and a page at 400 % zoom, in every language. The arrow beside **Download all mods** was cut off, the title lay under its badges, and a mod's type lay over its buttons. The Wabbajack import stays out of the panel while its setting is off.
- **The welcome page says what can leave your browser:** a report, when you send one or turn on automatic reports. It said that everything stays there.
- **The debug log page says what went wrong and what to do.** It starts with the recent problems in your language, each with a button that shows only the steps of that download. Lines can be filtered by download and level, copied and exported. Three of its buttons had lost their icons, one filter showed everything, and most of the page was in English.
- **The debug log follows each download step by step,** from the click to the end, in the browser and in Vortex, with how long each step took. No signed download link is written.
- **More is hidden from logs and reports.** Local paths on every kind of disk, user names with spaces, IP addresses and values such as session keys are now removed in more of the forms they come in. What an older version had stored is cleaned when the extension updates.
- **The invitation to error reports says where they go:** to the developer's private dashboard, with a short notice on Discord. It still said Discord only.
- **Greek:** the extension speaks to you in the polite form everywhere. It used both forms, at times in the same window.

<a id="release-4-1-8"></a>

## 4.1.8 — 2026-12-25

- **Collections sent to Vortex no longer lose files while the browser asks.** Until you tick "Always allow", the browser asks before it opens each link in Vortex. Firefox dropped every link that came while it was asking: with each answer after a few seconds, only three of six files reached Vortex, and the summary still said six were sent. Chrome put up one question after another. The collection now waits for your answer, says so on the page, and goes on by itself. The start dialog reminds you to tick "Always allow" first.
- **A tab no longer closes while the browser asks.** When you open a single file in a new tab, that tab closes by itself once the file is on its way to Vortex. It did so after about 20 seconds even when the browser's question was still open, and the file was lost. The tab now waits for your answer, and only then checks whether Vortex opened.
- **Collections go to Vortex even when the computer's clock is wrong.** With the clock ahead, every link looked expired and none was sent. The extension now goes by Nexus's own clock.
- **Closing a collection's tab, or the browser, frees the collection at once.** For up to 45 seconds after that, a new tab said the collection was already downloading in another tab.
- **Firefox: a collection's newer files get Nexus's classic name too.** Without the file-name permission, single files already did, but files of a collection were saved without the last part of that name.
- **A link that cannot be sent to Vortex shows the real reason** in the run summary.
- **Import downloaded mods from a text list ([Discussion #63](https://github.com/thomasthanos/nexusmods-bypass/discussions/63)).** When one folder holds every download of a game, pick a text file with one file name per line instead of the files themselves. Whole paths, quoted names and PowerShell's UTF-16 lists work too. The Import help shows the command that makes the list on Windows, Linux and macOS.
- **Import no longer takes another version of a file, or another mod's file, for the one the collection needs.** Any numbers after the file's name used to count as a match, so an older upload, or a different mod's "Main File", marked the file as downloaded and the queue skipped it. On eight public collections and 160 of their mods' other versions, 93 of 520 missing files were taken as downloaded; now none are. Nexus's newer names (`void_Audi_RSQ 27523 1.0.3 2026-08-12T12-51Z FKtYKraZp.zip`), second copies ("(1)") and mods whose name ends in a version number are recognized too.
- **Collections sent to Vortex: how to avoid an installer window for every mod ([Discussion #64](https://github.com/thomasthanos/nexusmods-bypass/discussions/64)).** With "Install Mods when downloaded" on, Vortex installs each file on its own as it arrives. The old tip, to start the collection in Vortex first, did not help there. The extension now says to turn that setting off and to add the collection once the files have arrived, and the end-of-run summary has an **Add collection to Vortex** button for it.
- **A download manager or a cleared download list no longer spoils a collection (diagnostics #27).** Some extensions cancel each browser download and fetch the file themselves, and every file of the collection then ended as failed. Those files are now skipped, and the summary says why and where to look for them. When another extension clears finished downloads from the browser's list, Chrome saved files twice, and both Chrome and Firefox counted saved files as failed. They now count as downloaded.
- **Firefox: a download you cancel stays canceled.** A collection started the same file again. It now skips that file and goes on with the next one.
- **Closing the browser no longer costs a collection the file it was on.** Chrome, Edge and Opera cancel that download as they close, and the collection counted the file as failed. In Firefox, closing the window stopped the collection for good and left an empty file in the folder. When it did go on, the file became "…(1)" next to the empty one and failed if you closed Firefox a second time, or the collection stood still for minutes. The file now starts again under its own name, and the collection carries on when the browser opens again. If other windows stay open, closing the one with the collection still stops it, about 10 seconds later.
- **Firefox: closing another tab no longer stops a collection.** After Firefox was closed and opened again, the collection went by the number of its old tab, which was another page's by then. Its own page showed no progress, and closing the other page stopped it.
- **Import skips empty files.** The empty archive Firefox leaves when it is closed during a download counted as a downloaded mod.
- **One file that does not answer no longer stops a whole collection (diagnostics #7).** Since 4.1.5, when Nexus's link for one file gave no answer, the collection waited about 17 minutes on that file and then stopped. The browser now tries that link itself, and if it fails too, only that file is marked as failed.
- **A file you cannot download says why (diagnostics #5, #10).** When Nexus gave no link for a file, the extension told you to check that you are signed in, and then that Nexus had changed the page. It now looks the file up in Nexus's public list, and says when the file was removed, or when its virus scan flagged it or has not finished. A collection sent to Vortex skips such a file with that reason.
- **Settings in your language.** The settings and questions about JDownloader, automatic error reports and the private diagnostics dashboard, and the **Add details** button on errors, were still in English in most languages. They are now translated in all 13.
- **Clearer reports about a changed Nexus page.** They now name the page's own parts instead of those of Nexus's header, and say how Nexus lists the file. [PRIVACY.md](PRIVACY.md) lists the new fields.
- **Error reports count every failure.** With the private diagnostics dashboard on, a report now says how many times the fault happened since the last one, as basic reports already did. Discord shows one short message per problem, without the technical details, and [PRIVACY.md](PRIVACY.md) describes what goes where.
- **Run summary:** failed and skipped files have their colours again, and links in the summary and the log look like links.
- **"Hide ads and Premium panels"** now also works on a Nexus download window that is already open when you switch it.

<a id="release-4-1-7"></a>

## 4.1.7 — 2026-12-16

- **Firefox file names keep working after you click Allow ([#62](https://github.com/thomasthanos/nexusmods-bypass/issues/62)).** In 4.1.6, the download that opened the Allow page was saved before you answered, so it kept the built name. Downloading it again within a minute was taken for the same download. So even after allowing, you still saw `void_Audi_RSQ-27523-1-0-3-…zip`. That download now waits for your answer, for up to 90 seconds or until the page is closed, and then keeps Nexus's own name.
- **A way back to Nexus's file names (Firefox).** If the Allow page was closed or declined, **Settings → Downloads → Browser downloads** now shows whether file names are allowed, with an **Allow** button. A download saved under a built name also shows a short notice with the same button, at most once a day. Bug reports say whether the permission is allowed.
- **Clearer Firefox file-name question.** The Allow page says when a download is waiting for your answer, and it stays awake while you read it. New Firefox installs can allow it on the welcome page, next to the other setup choices.
- **Simpler error messages.** Six common messages are rewritten in plain words in all 13 languages, for example *Could not reach Nexus Mods*, *Nexus Mods is having problems right now* and *Nexus Mods has paused your downloads for a while*.

<a id="release-4-1-6"></a>

## 4.1.6 — 2026-12-15

- **Firefox saves newer Nexus files under Nexus's own name ([#62](https://github.com/thomasthanos/nexusmods-bypass/issues/62), [#60](https://github.com/thomasthanos/nexusmods-bypass/issues/60)).** 4.1.5 read the name from the download server's answer, but that server does not let an extension see the header without a permission. So the name built from the file's details stood in: `void_Audi_RSQ-27523-1-0-3-1786539113.zip` instead of `void_Audi_RSQ 27523 1.0.3 2026-08-12T12-51Z FKtYKraZp.zip`, and a collection's manager reported the file missing. Firefox now asks once, on a page with an **Allow** button, for one optional permission: to read that name from `nexus-cdn.com`. Once allowed, files keep the names Nexus gives them. Without it, the built name stays. You can grant or remove it later in Firefox's add-on settings. Chrome, Edge and Opera already save the name Nexus gives and are not asked.
- **Settings and other parts of the page load after an extension restart (diagnostics #18).** "Could not load settings: … the message channel closed before a response was received" ended the load while the extension's background was restarting. Now the page checks whether the part arrived anyway, and if it did not, asks once more. A real failure is still reported as before.
- **Regression tests for older fixes:** a page with a Cloudflare check never closes its tab ([#2](https://github.com/thomasthanos/nexusmods-bypass/issues/2)), and Fallout: New Vegas files with ten-digit ids still find their download link ([#3](https://github.com/thomasthanos/nexusmods-bypass/issues/3)).

<a id="release-4-1-5"></a>

## 4.1.5 — 2026-12-13

- **Optional pacing for browser collections and modlists.** Set a pause between files under **Settings → Downloads → Browser downloads**. The browser queue honours any longer wait requested by Nexus Mods. [Discussion #59](https://github.com/thomasthanos/nexusmods-bypass/discussions/59)
- **JDownloader works again ([#56](https://github.com/thomasthanos/nexusmods-bypass/issues/56)).** JDownloader answers without the headers a browser needs before an extension may read the answer. So even when JDownloader had accepted a link, the extension said it could not reach JDownloader, a retry sent the same link again, and a collection stopped at its first file. JDownloader now needs one optional permission, to reach `127.0.0.1:9666` on your own computer. A page with an **Allow** button opens when you turn the option on, or on the first download if it is already on. Nothing is sent until you allow it. Then the extension can see that JDownloader took the link.
- **Collection download timeouts keep their cause (diagnostics #7).** When requests for a generated download link time out or receive no response, the queue waits on the affected file and retries it. The diagnostic keeps the connection failure instead of reporting a missing link.
- **Nexus file names in Firefox (#60).** When the download address contains only an ID, Firefox uses the server's filename if Nexus exposes it. Otherwise the extension builds the archive name from the file's Nexus metadata and detects its format from the first bytes. This applies to individual files and collections.
- **Development dependencies:** Updated minimatch, css-what and Wrangler, including the WebSocket dependency of Wrangler's local runtime.
- **Browser downloads recover from a closed extension message channel (diagnostics #24).** The page asks the background once more, and the extension checks the browser's download list for a transfer that already started. An unconfirmed JDownloader handoff stays available for inspection in JDownloader.

<a id="release-4-1-4"></a>

## 4.1.4 — 2026-11-28

- **Settings shortcut stays in the corner.** Scrolling past Nexus Mods thumbnails no longer pushes the settings shortcut up the page. It still moves clear of overlapping controls. [#54](https://github.com/thomasthanos/nexusmods-bypass/issues/54)
- **Opening extension tabs recovers from a temporary Chromium lock.** If Chromium briefly refuses to open a tab while one is being dragged, the extension retries automatically.

<a id="release-4-1-3"></a>

## 4.1.3 — 2026-11-26

- **Optional JDownloader support:** Browser Download can send single mods or collections to the local JDownloader External Interface. A handoff appears as sent in the run summary. Pause and Resume preserve an accepted handoff. After an interrupted handoff, check the LinkGrabber and Downloads lists before retrying.
- **Skip files already sent to Vortex:** Collection history offers **Skip sent, send rest** alongside **Resend missing**. The collection-wide view includes Mandatory and Optional runs and counts each current file once.
- **Collection downloads wait if Nexus cannot return a link:** gateway and origin failures during browser download link resolution keep the queue on the current file, just as an outage on the file page does. If the retry window runs out, the report includes the failed step and its HTTP status.
- **Diagnostics includes recurring issues in past date ranges:** an issue still appears if it had a report in the selected period and recurred after it. Reports with the same receipt time appear in the order they were received, so the latest report agrees with the issue summary.
- **Diagnostics restores stale automatic fixes for environment issues:** the hourly check returns older automatically closed issues to their previous status. Scheduled failures show which task failed and share a run ID without exposing provider error details.
- **File page checks give late download controls time to render:** otherwise complete file pages get one more check for the download control. A control that stays missing is still reported.
- **Vortex keeps the original route timeout:** if the fallback page provides no link, the error keeps the timeout and any HTTP status received before it.
- **Add details opens beside the original tab:** the error dialog keeps the selected incident and shows a retry message if the report page cannot open.

<a id="release-4-1-2"></a>

## 4.1.2 — 2026-11-13

- **Collections wait out a Nexus outage that answers 525 (diagnostics issues #22, #23):** on 11 November Nexus Mods was unreachable for hours, and Cloudflare answered HTTP 525 (its secure connection to Nexus failed). A collection run waits out a Nexus outage on the same file, but 525, and 526, 527 and 530, Cloudflare's other answers for a Nexus it cannot reach, were missing from the list. Every file was asked for once, failed, and the run moved through the whole collection. They are now waited out like 502 to 524, in browser and Vortex runs alike, which now read one shared list.
- **A file Nexus holds back after its virus scan is named (diagnostics issues #4, #5, #7):** the most reported failure of 4.1.x, on Opera and Chrome, was a file page where Nexus showed a virus-scan notice in place of the file's download. The dialog already showed Nexus's notice, but the download ended as "no Vortex link" or "no download link" and was sent as an error report. It now says that Nexus Mods is not offering the file, keeps Nexus's notice in the dialog, and is not reported; a collection skips the file and carries on. A notice saying the file itself was removed or hidden now counts as a file that no longer exists, as "Object not found" already did, and the dialog for either keeps Nexus's own words. Only an answer for one particular file is read this way: a notice above a mod's page still stops nothing. Translated into all 13 languages.
- **Firefox's blocked downloads are not retried (diagnostics issue #20):** Firefox names `CRASH` every failed download that is neither a network nor a disk failure, its own download protection's blocks among them. Collection runs took it for a dropped connection and asked Nexus for the file twice more before failing it. In Firefox it now fails at once, like a download the browser or an antivirus blocked, and is not sent as an error report. Chrome's `CRASH`, a browser that went down mid-download, is still retried.
- **An outage page is not a changed Nexus page (diagnostics issue #10):** during the outage of 11 November, Nexus served its own error page at a collection's address, without the page's usual parts. The page check took it for a redesign: it showed *Nexus Mods changed this page* and reported it. The check now reads the HTTP status the browser recorded for the page load (Chrome, Edge and Opera 109+, Firefox 129+). On an error answer, such as an outage, a rate limit or a refusal, it checks nothing, reports nothing and shows no notice.
- **Reports that say more:** a browser download the background could not start now carries the background's own answer (diagnostics issue #24 said only "chrome.downloads did not start the resolved file"); a refused setting is named (#13 read "unknown-settings-key:[redacted]", since the report sanitizer hides a `key: value` pair); and a file page that answered with plain text names its media type, such as `text/plain` (#4, Firefox). A collection file that failed on Nexus's answer reports that HTTP status as a status of its own. #23 had it only in its text, so the dashboard could not tell a Nexus 500 from an extension fault.
- **Diagnostics: an outage is not a regression:** the dashboard listed Nexus Mods' HTTP 5xx answers (issues #22, #23, #25) and request timeouts (#2, #15) as unclassified errors. Its automatic fix also marked network issues fixed once an outage ended, so the next outage reopened them as *regressed* (#12, #14, #16) and sent a regression alert. Server errors are now *Nexus server error*, from the Nexus side, and they come before the page checks, so an outage page is never taken for a changed site. Timeouts are *Request timed out*, and a browser download the network dropped (#21) is a connection issue. Issues no release can fix are never marked fixed automatically: network problems, timeouts, Nexus server errors, rate limits, security blocks, extension conflicts and mod manager handoffs. `migrations/0003_environment_issues.sql`, which the main-branch deployment applies, gives the stored issues the same names and reopens those three as *new*.

<a id="release-4-1-1"></a>

## 4.1.1 — 2026-11-10

- **A folder for each collection revision (discussion #46):** the new *Use collection name and revision as folder name* option in Settings → Downloads → Browser downloads saves a Nexus collection in a folder such as `Collection Name (Rev 54)`. It is off by default. The name and revision come from the same response as the queued files, including on a URL showing the latest revision, and the folder stays fixed through retries, pause/resume and worker recovery. It replaces the manual folder for collections without changing that saved setting. Single mods, Vortex and Wabbajack keep their folders; MO2 `.meta` files stay beside the archives. Invalid filename characters are removed, long names keep the revision suffix, and an unknown revision is omitted. Opera uses the system Downloads folder for this option. Translated into all 13 languages.
- **Settings that stop saving:** if one setting's save failed in an unexpected way, every later change in the same settings window was silently lost until it was opened again. The write queue now carries on after a failure.
- **Stop in the popup's background downloads:** the list was drawn again every 2 seconds, so a Stop pressed at that moment did nothing and keyboard focus jumped away. Rows are now updated where they are.
- **Collection menu actions that failed in silence:** *Download history* (and its *Clear history*) showed nothing when its storage read failed, and a failed Endorse or Track left its button disabled. Both now say what went wrong, and the button comes back.
- **Less work on every Nexus page:** the settings button no longer rescans the whole page, shadow roots and layout included, on each of the many changes Nexus's ads make, only when a menu can have opened or closed. A hidden tab checks the page every 5 seconds instead of every second, and debug lines are not put together while debug logs are off. Nexus's download window is styled again only when a window changes, not on every progress update.
- **Memory and storage kept in bounds:** the Nexus API answers a page keeps in memory are capped (150 answers, about 6 million characters, least recently used first); a long session of mod pages and collections kept every one until the tab closed. Collection answers past their 10 minutes are dropped from storage when the next one is saved, and on browser startup or an update, instead of staying there, up to a few megabytes.
- **Nexus's download window:** a requirement on another site whose address contains "premium" is no longer taken for the Premium banner. A large file downloaded a second time on the same page is named after its contents again, and asks from the page that come without a click no longer make the extension look anything up at Nexus.
- **Code quality:** unused code is now a lint error for everything that ships, and the one unused helper was removed.

<a id="release-4-1-0"></a>

## 4.1.0 — 2026-11-08

- **Large files saved with their real name (resumable downloads):** Nexus's resumable download, for files over 500 MB in Chrome, Edge and Opera, asked the browser to save a newer file under the code in its address, and the browser offered it as `<code>.txt` (for example `6f96399b-8cd8-4a91-8fe4-3cdc58d90124.txt`). The file had to be renamed by hand before Vortex, Mod Organizer 2 or an archive tool would open it. The save window now offers the name Nexus gives such an archive, `<file name>-<mod id>-<file id>`, which *Import* recognizes, with the extension the file really has (`.zip`, `.7z` or `.rar`). Once *Resumable download* is chosen, the extension asks Nexus for the file's link as *Slow download* does and reads only its first bytes, without cookies, to tell which. If it cannot tell in time, the finished file is named after its contents. Where the browser renames a saved file only after a click, the extension's panel shows a *Fix the file name* button. Nexus's own download is unchanged, and permissions are the same. Translated into all 13 languages.
- **Nexus's download window in the extension's look, without "Go premium":** the *Download mod file* window that the mod page's *Manual* and *Vortex* buttons open (with the file's requirements) is drawn by Nexus in a part of the page the extension's styles and upsell hiding did not reach, so it kept Nexus's look and its "Go 10x faster. Play more. Go premium" banner. The window now gets the extension's look and name tag, and with *Hide ads and Premium panels* on (the default) the banner is hidden. The requirements, the author's note and Nexus's own buttons stay as they are.
- **Account-required download banner:** the native Nexus login/register panel now uses the extension's theme in the page and download-card shadow root. Original text, links and button handlers stay with Nexus; controls wrap on narrow screens and retain keyboard focus indicators.

<a id="release-4-0-3"></a>

## 4.0.3 — 2026-11-08

- **Collection files the browser refused, downloaded after all (diagnostics issue #7):** in 4.0.2 the most reported error, on Chrome, Opera and Edge, was a browser collection run failing a file with `no_download_url`. Nexus's link generator gave a Nexus address. With cookies, the browser refused the request it was sent on to; without them, the same address answered with a page. So the address is reachable, and only the cookie request's next step is refused. That address now goes to the browser's own download, which sends the cookies and follows it, as a single download does. A web page saved in place of a small file is now caught as *not a file*, and a report says what the address answered without cookies, by kind only.
- **"Could not load file" explained (diagnostics issues #13, #18, #19):** one install reported every hour that the collection downloader or the settings could not be loaded, because the browser could not read the extension's own files. The extension now asks once more a moment later, for files an update is replacing. If they stay unreadable, it says plainly that its files on this computer are missing or damaged and how to reinstall, and it no longer sends that as an error report.
- **A request blocked by the browser is named (diagnostics issues #12, #14):** requests to Nexus that failed within 1 to 3 milliseconds while online were reported as connection failures. Nothing crosses the network that fast: another extension, such as an ad or tracker blocker, or a privacy setting stopped them. The error now says so and asks to allow `nexusmods.com` and `api.nexusmods.com` there. It is no longer sent as an error report, and the other ways to a link are still tried.
- **Another mod manager instead of Vortex (discussion #44):** a mod manager that opens `nxm://` links the way Vortex does, but does not show the page the signs Vortex gives, got "Vortex didn't open?" after every download, its extra tab never closed, and collections asked whether Vortex had opened. The new setting *Check that Vortex opens* (Settings → Downloads → Vortex, on by default) can now be turned off. Links then count as picked up: the extra tab closes as usual, and nothing watches for Vortex or asks about it. Translated into all 13 languages.
- **A collection's tab is never closed by "Close the extra Nexus tab" (issue #45):** in Opera GX a Vortex collection run sent its first file, a "manual download only" one, and then the collection's own tab closed, so only that file was downloaded. The tab had become the file's Vortex page, most likely because Vortex had the browser open it there. *Auto-start* then sent the file and the setting closed the tab, the collection run with it. Now only a tab opened afresh on that very file is closed. A tab that showed another page first, a collection, a mod page or another site, stays open, and the file is still sent.

<a id="release-4-0-2"></a>

## 4.0.2 — 2026-11-03

- **Firefox names newer files again, with their real extension (issues #41, #43):** since 4.0.0 Firefox saved a newer Nexus file as a bare `1895579d-e5d5-…` with no extension: 153 of one collection's 340 files, and single downloads from a file page too. Such a file's link carries no name (`files.nexus-cdn.com/18/95/57/<uuid>`), and Firefox names an extension's download by its link alone, never by the name the server sends with the file. Chrome, Edge and Opera read that name and were not affected. In Firefox the extension now names such a file `<mod name>-<file id>`, as 3.3.7 did, with the extension its first bytes show (`.zip`, `.7z` or `.rar`), so it opens and can be told from the others. A folder and Mod Organizer 2 `.meta` files now work for it in Firefox too. Only the start of the file is read for this, without cookies; a file of another kind keeps Firefox's name, as before. The name the server sends cannot be used: Nexus's file server lets an extension read a file but not that name, which would need access to one more site.
- **Import finds the files Firefox saved under their uuid (issue #42):** *Import downloaded mods* took 187 of a 350-file collection and the run then offered to download the rest. The other 163 were newer files, saved by 4.0.0 and 4.0.1 in Firefox under the uuid of their address, and the uuid is the last part of each one's `uri` in the collection (all seven names in issue #41 checked against collection `iszwwe` on 2026-11-03). Import now recognizes such a name, with or without an extension added by hand and as a `(1)` copy. The file picker lists every file instead of archive types only, which hid the files with no extension; files that are not archives are still left out and counted. The summary no longer says "0 selected files did not match this collection".
- **Collection files of under a kilobyte (issue #41):** a browser collection run failed every newer file of under a kilobyte with `no_download_url` (all five files the report lists), where the generator had answered with a Nexus address in place of a CDN link. 4.0.1 asks that address, but with cookies, and a request with cookies that is sent on to Nexus's file server is refused by the browser, because the server lets any site read its files: it fails as if nothing answered (checked in Chromium on 2026-11-03). A refused address is now asked once more without cookies, and its file is taken if it serves one. Without cookies only a file counts, so a sign-in page then does not stop the run for a sign-in. A timeout is not asked again, and the report names both answers by kind only.
- **The Cloudflare fallback stays on, and collections use it too:** *Open page for a browser check* was already on by default, but bug reports said "Cloudflare fallback: not active", which read as if it were off (issues #41 and #42: it was on). The line now says *on* or *off*, and whether it was needed on that page. Turning it off now asks first, in plain words: without it, a check Nexus asks for ends the download, or the whole collection run, with an error. *Keep it on* is what Enter, Escape and closing the question give. A collection run that Nexus stopped for its check used to end with an error and nothing to click. Its dialog now links a page for the check, which also opens by itself in a new tab beside the collection. That page is the mod's page without the file, so *Auto-start* does not start the file beside the run. Complete the check there and start the download again: it carries on from the same file. With the setting off, nothing opens.
- **What Nexus says where a Vortex link should be (diagnostics issue #4):** the most reported error, 65 reports and most of them from Opera with Vortex, is a file page that shows a notice of its own in place of the file's download card. The error dialog, and a collection run's log, now quote that notice in Nexus's own words, so you can see why there is no link. The quote stays in your browser: reports still carry only the notice's kind.
- **At least 15 seconds to wait for a download link (diagnostics issue #2):** with *Wait for a download link* at its old minimum of 5 seconds, a link that Nexus gave after 5.3 seconds failed the download. Nexus often takes that long, so a shorter wait, a saved one included, is now used as 15 seconds, and a bug report says so beside the saved value.
- **Firefox reads enough of a file to name it:** the check of a newer file's first bytes, which gives its name a `.zip`, `.7z` or `.rar` extension in Firefox, read only the first piece the network handed over, and that piece can be shorter than the signature. It now reads on until it has enough.
- **Small dialogs fit a narrow window:** in a phone-sized window, or a small one at browser zoom, the title and the buttons of the extension's questions, alerts and error dialogs ran past the dialog's edge in long languages such as Greek, Russian and German. They now wrap. If the tab for Nexus's check cannot open beside the collection, because its window has closed, it opens as a plain new tab.
- **Diagnostics app: open issues first, fixed ones folded away:** *Issues* listed fixed and ignored issues among the open ones, so the ones that still need attention were hard to find. Issues that are new, being investigated or regressed now come first. Fixed and ignored ones sit below them in a folded *Fixed and ignored* section, with their own count and pages, and move back up by themselves if they happen again. Choosing a status in the filters still shows a single list. The issues API takes `state=open` or `state=closed` for this.
- **A plainer issue sheet:** an issue opened as seven sections of report internals. It now says in plain words what happened and what to do (such as *No Vortex link from Nexus*, with the error code beside it), how many reports and users, which browsers and versions it came from, and the latest report's message and where it happened. Everything else is folded into two sections, *All reports* and *Technical details*, and a part a report did not include is left out instead of shown empty.

<a id="release-4-0-1"></a>

## 4.0.1 — 2026-11-02

- **A real Cloudflare check keeps its file for retry:** collections now stop at the first challenge instead of skipping up to three files whose availability is unknown. Confirmed removed or unavailable files still skip with pacing. Completed-file history remains available, and a challenged file is eligible again after verification.
- **Server waits survive collection restarts:** Vortex's explicit `Retry-After` is no longer shortened to the ten-minute computed-backoff limit. A Cloudflare response carrying a cooldown keeps its challenge meaning and also preserves the wait; a browser queue restarted during its shared deadline sends no new request. The existing one-hour limit on page-published shared deadlines remains, while the current Vortex tab retains longer explicit waits.
- **Nexus outages and worker recovery:** gateway failures in Vortex collection runs wait on the same file rather than failing each file in turn. A transient failure reading the worker's durable job list no longer removes its reconciliation alarm.
- **History for the current revision:** downloaded/sent counts and the start prompt only count matching files in the current selection. Older IDs remain stored. Historical completion is not a live disk inventory: use *Re-download All* for files removed locally, and resend missing Vortex files because the browser cannot inspect Vortex's inventory.
- **Fresh published-revision metadata:** revision membership may be immutable while its referenced files and mods are removed or restored. The full cached projection now expires after ten minutes, including persisted entries; old unbounded revision entries are ignored. Stable game IDs keep their separate permanent cache.
- **Current diagnostics deployed:** deployed the current authenticated dashboard Worker from `f25f5e3` and applied the additive `0002_issue_auto_fixes.sql` migration, preserving service configuration and encrypted bindings. Portable assets remain behind Access. The relay's comparison baseline is 4.0.1. Deployment versions and checks are recorded in the Worker READMEs.

- **Collection downloads in the browser take the link Nexus gives:** since 3.3.6 some collection files failed with `no_download_url`. Nexus's link generator answered with a Nexus address that has no file name in it, and the queue only takes a Nexus CDN link or a link named like an archive, so it never asked that address and failed the file. A single download hands the same address to the browser, which follows it. The queue now asks it once, keeps it only when it answers with a file (directly or by sending the request on to the CDN), and otherwise goes on to the file's download route as before. Its report says what the address answered, by kind only.
- **Reports name more of the notices Nexus shows in place of a download:** most failed Vortex links on Opera came from a file page showing a notice of none of the known kinds, in place of the file's download card. A notice whose title names no kind (such as a bare *Error*) is now named by the sentence under it, and the list of kinds adds ad blocker, download limit, mod manager, verification, maintenance and region. A notice for the whole site no longer hides the one about the file: up to three are named. As before, only the kind leaves the browser, never the notice's words.
- **Diagnostics issues close by themselves:** copies that have not updated keep reporting what they always did (a Firefox add-on can take days to update), so an issue fixed in a release still showed as new until someone marked it. Once an hour the diagnostics Worker now marks an issue fixed when every browser it happened on has run a newer version for two days, seen at least three times, and that newer version never reported it. *Fixed in* is the first newer version seen. A report from that version or a newer one reopens it, reports from older copies change nothing, a change made by hand always wins, and *Manage issue* says when a fix was set automatically. Needs the new `migrations/0002_issue_auto_fixes.sql`, which the main-branch deployment applies.

<a id="release-4-0-0"></a>

## 4.0.0 — 2026-11-01

- **Nexus resumable downloads (beta):** for files over 500 MB, Nexus now asks whether you want a *Standard download* or a *Resumable download* (one that can pause and resume and picks up after a lost connection). The extension used to take the *Slow download* click before Nexus could ask. It now lets Nexus show the question. *Standard download* starts the file through the extension, the same way the slow-download click did, and the question closes. *Resumable download*, *Pause*, *Resume* and *Cancel* stay with Nexus. *Prefer a direct download instead?* under a running resumable download first pauses Nexus's download, which keeps its progress, and then starts the file through the extension. An automatic start does not download a file a second time while Nexus shows its own resumable download for it, and the Cloudflare fallback answers the question with *Standard download*. Firefox has no file picker for Nexus to save to, so Nexus never asks there and nothing changes.
- **Resumable downloads in the extension's look, with no wait:** while Nexus runs a resumable download, its panel is replaced by the extension's own. The new panel shows the progress and percentage and has *Pause*, *Resume*, *Cancel* and *Direct download instead*. Its buttons press Nexus's own buttons, so the download is still the one Nexus runs. An error, with Nexus's *Recover* and *Restart*, shows Nexus's panel again. The few seconds Nexus counts down before a large file starts are skipped, as they already were for the extension's own downloads. With *Auto-start* on, a download left from an earlier visit continues by itself. The panel's text is translated into all 13 languages.
- **Large files always get Nexus's question:** *Manual download* on the Files tab, and the download button in its requirements window, used to start a file over 500 MB as a standard download straight away, so Nexus never got to offer a resumable one. Such a click now opens the file's page, where Nexus asks *Standard download* or *Resumable download* at once. *Auto-start* on a large file's page asks the same question instead of starting a standard download unasked. *Standard download* still starts the file through the extension, with no countdown. Smaller files, Vortex downloads, collections and Firefox work as before. A large file still starts at once when the extension cannot see that you are signed in, as Nexus asks only signed-in users.
- **The large-file question and the file's name in the extension's look:** Nexus's *Standard download* / *Resumable download* question is now drawn in the extension's own style. It names the file and its size, says what each choice does, and links to Nexus's help article. Its answers press Nexus's own buttons, so *Resumable download* still opens Nexus's file picker and *Standard download* still starts the file through the extension. Escape closes it as before. The file's name and size above the download options also get the extension's look, on every file page. Both are translated into all 13 languages.
- **The ad-blocker notice closes by itself:** with *Hide ads and Premium panels* on, the "Disable your Adblocker and double your download speed" notice is answered with its own *Continue with adblock*. *Allow ads* and the Premium offer are never pressed. The notice comes from a script that renames its parts on each update, so the extension knows it by its English button labels.
- **Starts at once instead of 6–10 seconds later:** the extension waited for a Nexus page to finish loading and then to stop changing before it did anything. Nexus's ads keep a page changing, so that came 6–10 seconds after the extension was in (measured on a page as busy as Nexus's). A click on *Manual download* or *Slow download* in that time went to Nexus, with its countdown, *Auto-start* waited, and ads showed. Now the click handlers, *Auto-start* and the hiding of ads start as soon as the extension is in, a few dozen milliseconds after the page arrives. Only what changes the page's own content (the archived-file buttons, the opened Requirements section, the collection deck) still waits for the page to settle, and so does the invitation to send error reports. A large file's *Auto-start* waits, at most 15 seconds, for Nexus to draw the card that says whether it asks *Standard* or *Resumable*.
- **Ads hidden before the page is drawn:** the ads and Premium panels the extension knows by their place are now hidden by its stylesheet, which the browser applies before it first draws the page, so they no longer show for a moment and then vanish. Those that need a look first, such as a "premium" class on the page's own content, are still hidden by the script. With *Hide ads and Premium panels* off, the page is marked and they show.
- **Fewer reads and requests on each mod page:** every mod page asked the official API for the mod's file list, though only the archived files list (to name a file Nexus lists without its id) and Mod Organizer 2 `.meta` files (for its version) use it. It is now asked for only there. A game's id, which every game page looks up, is now kept on its own: finding it used to read every cached collection revision too, which can run to megabytes. A game id cached before this update is fetched once more.
- **Lighter settings button:** the button no longer draws a background blur. Its fill is about 98 % opaque, so the blur could not be seen, but the browser drew it again on every frame of a scroll. Where the button sits, moved up when it would cover a control, is now worked out once a scroll has ended rather than on every frame of it.
- **Patreon in "Support the project":** the popup's support view now offers Patreon beside GitHub Sponsors, PayPal and Revolut. The four now sit two to a row, so the whole view still fits the popup in every language, with nothing to scroll to.
- **"Sign in" instead of "No Vortex link" (E-0jjutro, E-1bwikgk, E-1hmdsrg):** the most reported error (91 automatic reports from 3.3.1 to 3.3.6, and one bug report: "Nexus Mods does not detect my vortex") was Nexus answering a visitor it did not see as signed in. Checked on 2026-11-01: for such a visitor the file page's download card carries Nexus's account gate and no sign-in mark, and has no link. The page around it still has a sign-out address in its scripts and the main file's Vortex route in its download dialog, so the extension took it for a signed-in page offering a file, found no link, and said "Nexus did not return a signed nxm:// link". It now says you need to sign in to Nexus Mods, with a *Sign in* button, for Vortex and browser downloads alike, and a collection run stops for the sign-in instead of failing file after file. The check needs both signs on the card, so a change on Nexus's side can stop it from noticing a sign-out but never block a signed-in download. Two more answers are now read for what they are: a file the mod no longer has (an "Error: Object not found." notice where the card would be) is *file not found*, and a file Nexus holds for moderation is *under moderation*. None of the three is sent as an error report.
- **Mod Organizer 2 `.meta` files in Firefox (E-0vikgau):** Firefox refuses to let an extension download a `data:` address, so with *Write Mod Organizer 2 .meta files* on, no `.meta` was ever saved there and each try was reported. Firefox now gets a `blob:` address, let go once the file is written. Chrome and Edge keep the `data:` address, since their background worker cannot make a `blob:` one.
- **Blocked downloads are not reported as bugs (E-1fjr9wd, E-1913fj0):** a download that the browser or security software blocked, or that a full or locked disk stopped, is told to you as before but no longer sent as an automatic error report: it is the computer's answer, not a fault of the extension.
- **Vortex links are read from the file page only:** Nexus's own Vortex button takes the `nxm://` link from the file page's download card and never asks the download generator. The extension asked the generator first on every Vortex download, but the generator no longer gives a Vortex link (checked on 2026-11-01): it answers a signed-out visitor with nothing and a signed-in one with a browser download link, which Nexus counts as a download of its own. Each Vortex download now makes one request fewer and draws no such link, and its report starts at the page.
- **The game's number, never its name:** when a page did not show the game's number, a browser download asked the generator with the game's name, which it answers with nothing, the same as for a signed-out visitor. The number now comes from the official API or from the file page first, and the name is never sent. With no number anywhere the generator is not asked, and the report says so.
- **Reports name the Nexus page a link led to:** when the download generator answers a collection run with a Nexus page instead of a file (E-1hmdsrg, 19 times in 3.3.6, not yet reproduced), a report now says which kind of page: sign-in, Premium, collection, mod, home or another page. Never its address.
- **A collection's files that are not on Nexus are listed:** a collection can need files Nexus does not host: an *off-site* file its author links to (GitHub, a forum), or an asset *bundled* in the collection itself. No run downloads them, and nothing said so: on 2026-11-01 a 34-mod collection ended with 32 files and no word about the other 2. The end-of-run summary of a collection run now lists them under *Not on Nexus*, an off-site file linked to its page, a bundled one with where it comes from (Vortex adds it when it installs the collection). They are in *Copy list* too.
- **"Downloaded", not "sent", after browser downloads:** a collection run in browser mode ended with "22 sent", as if the files had gone to Vortex. Its summary now says they were downloaded; a Vortex run's still says sent.
- **Newer files keep their own name, 7z included:** in a test on 2026-11-01, 31 of a collection's 53 files were 7z archives saved as `<mod>-<file id>.zip`. A newer Nexus file's link carries no name (`files.nexus-cdn.com/d6/87/9c/<uuid>`, checked that day for file 798212), and neither does the API any more: its name and real extension come only with the file itself. The extension made a name up for such a file and added `.zip`. Now the browser names it, as it names its own downloads, and with a download folder or Mod Organizer 2 `.meta` files set, Chrome, Edge and Opera move it into that folder under the browser's name, the `.meta` beside it. Firefox has no way for an extension to do that: there such a file keeps Firefox's name and place, and gets no `.meta`.
- **Import finds every file the extension downloaded:** *Import downloaded mods* matched 44 of the same collection's 53 files, all 53 on disk. It now also recognizes the names 3.3.7 and older gave a newer file (`<mod name>-<file id>`, where a mod's name is often not its file's) and Nexus's own names with a letter in the version (`…-1-0a-…`), and still not another mod's file of the same name.
- **A collection's summary after a reload:** Pause at 10 of 53, reload the page, Resume, Stop at 35 ended with "25 downloaded": the page that attached to the running download after the reload knew only what came after it. It now starts from what the download had already done.
- **A large file's page that never finishes loading:** a large file's automatic start waited for the page's load event, which ads held back for over two minutes on Fallout 4 mod 318, with only the file's name on screen. It now waits for Nexus's own download card, at most 15 seconds, and never starts a large file without Nexus's standard-or-resumable question. With *Hide ads and Premium panels* on, Nexus's *Slow download*, a free account's only button, is hidden with the Free/Premium panels: the file's line now has a **Download** button of its own that presses it, so a file can always be downloaded by hand.
- **Standard download in Nexus's question is the extension's again:** Nexus now draws its standard-or-resumable question outside the file's card, where a click on *Standard download* went to Nexus's own download, in the browser's folder and without a `.meta`. It goes through the extension again, for the file whose card asked.
- **An archived file's version in its `.meta`:** an archived file's `.meta` could have no version, when the download started before the official API had listed the mod's files. A download now waits for that list when the `.meta` needs a version the page does not show.
- **Nexus's download status in the extension's look:** the panel Nexus shows once a download is under way (*Your download is starting*, with its direct link, and the resumable download's progress) is drawn in the extension's style, with its name on it.
- **Collection menus for screen readers:** the collection panel's menu button and the mod picker's options button have names, and a closed menu is out of the keyboard's and screen readers' reach instead of only being transparent.

<a id="release-3-3-7"></a>

## 3.3.7 — 2026-10-31

- **Removed collection mods reported as Cloudflare:** a removed-mod page can echo the requested `nmm=1` URL in canonical/share links. The classifier mistook that URL for a file offer, ignored the explicit site removal notice and reached the download generator; a later Cloudflare response then hid the real removal reason. Nexus's explicit replacement notice now takes priority over broad offer markers. Both collection paths stop after the page and skip the unavailable mod without a generator request. Tests reproduce the original failure and preserve actual Cloudflare challenge handling, rendered mod pages and adult-content notices. Existing pacing remains unchanged; no Cloudflare verification is bypassed.

<a id="release-3-3-6"></a>

## 3.3.6 — 2026-10-31

- **Recovery without duplicate transfers:** when a saved download-start marker is being recovered, a failed browser download-list read now retains the marker and schedules a recheck. A later readable list can adopt the existing transfer instead of starting another copy.
- **A readable state after Stop:** a successful cancellation callback is no longer treated as proof that an unreadable download record has disappeared. The retirement barrier remains until the browser can confirm the transfer's state.
- **Retrying duplicate archive names:** collection summaries use queue position and file identity, rather than the archive's display name, to choose the failed file for Retry and its page link. A reconnected queue cannot fabricate a retry target from this tab's unrelated list.
- **Separate Wabbajack histories:** titles with non-Latin letters and the same year, or long names sharing a truncated prefix, no longer collapse to the same history key. Ordinary ASCII identifiers remain unchanged and equivalent Unicode spellings match. Previously ambiguous titles receive separate keys and may need history reimport; existing stored history is not deleted or migrated.
- **Definitive API fallback errors:** when v2 answered with an error instead of usable data, a router HTTP 403, Cloudflare verification or access-denied response is no longer replaced by the earlier HTTP 200 wrapper.

<a id="release-3-3-5"></a>

## 3.3.5 — 2026-10-30

- **Download identity in nested metadata:** a link nested under JSON or HTML metadata for another file no longer becomes a fallback for the requested file. The parser keeps the file ownership of each nested object while checking its links.
- **Leaving a mod page during link resolution:** unresolved single-file attempts are invalidated when the page changes or is hidden for navigation. A late signed Vortex or browser link no longer launches a download from the page the user already left. Deliberate clicks for different files on the same page remain independent.
- **API cancellation and cooldowns:** cancelling while the final sign-in confirmation is pending now stops cleanly without reporting a misleading sign-in failure. HTTP 429 responses from that confirmation now extend the shared API cooldown, so the next query respects its `Retry-After`.
- **Queue restart after Stop:** removing an old download's entry is not enough to start another run if the browser cannot confirm that the entry is gone. An unreadable follow-up download list keeps the retirement barrier; a later readable list can release it normally.
- **Downloads owned by another extension:** even when its Nexus host and file path match, a download explicitly owned by a different extension is not adopted as this extension's completed file or cancelled by Stop. This also protects older saved queues that have no stored download path.
- **Imported archive names:** Greek, Japanese, Korean and other Unicode letters are preserved when matching local archives to a collection. Previously, names such as `Άλφα-1234.7z` and `Βήτα-1234.7z` both became `1234`, so importing one could mark both downloaded and skip a missing file. Canonically equivalent spellings of an accented name now match as well.

<a id="release-3-3-4"></a>

## 3.3.4 — 2026-10-30

- **Download routes that returned no link:** when the generator returns an empty list, Vortex clicks can use the verified Nexus route for the requested game and file. Single-file automatic Vortex starts can attempt that route once per file for five minutes in the tab; returning to the page leaves native controls available instead of causing a reload loop. Collection browser downloads can probe up to two verified routes, accept only an actual file destination and cancel binary probe bodies without buffering the mod.
- **Queue restart messages:** a previous download that cannot yet be retired still prevents a replacement run. This expected refusal now has recovery advice in all 13 languages and no longer creates a critical background-crash report. Browser antivirus/security blocks remain terminal and are never automatically retried.
- **Slow-rendering mod pages:** when only Nexus's shell is visible, the page checker allows one additional six-second render check. Persistent missing content still reports a failure.
- **Report relay:** deployed the current relay with baseline 3.3.4, preserving existing secrets, KV and the diagnostics service binding. Earlier GitHub jobs had skipped Worker deployment because the repository token was unset, leaving the live relay at 3.3.2. Health and extension CORS checks passed after deployment.
- **Firefox startup on a page without a body:** Firefox can run the content scripts in a loaded Nexus document that has no `<body>`. Startup then stopped at *document.body is null* and sent an automatic report (`E-1vrmg48`), so a body the page added later never got the extension. Startup now waits for a body, and *Skip requirements* listens on the document, which always exists. A browser test checks that a real click on the requirements tab still opens the files tab.
- **Cloudflare errors on removed collection mods:** a collection run that skipped a file, or could not get one, asked Nexus about the next file at once. A download spaces those requests out, but a skip did not. Downloading a collection again leaves mostly the mods that were removed from Nexus, so the run asked about them back to back, and Cloudflare began answering with its check: the run reported Cloudflare where the mods were simply gone (two store reviews). Both queues now wait 2 seconds after such a file, and 10 seconds after a Cloudflare answer, so its check can lapse before the next file.
- **A collection that would not start again (Firefox):** Stop cancels the download in progress and starting the collection again waits until that is done. Firefox refuses to cancel a download it no longer lists, because the user cleared it from its list or a browser restart numbered the downloads afresh. That download could never be retired, and every later start of the collection failed with `previous_download_not_retired`. A download the browser confirms it no longer has now counts as retired; an unreadable download list still blocks. The error now names the state of the download that blocks a start (for example *complete, file still there*), never its file, so a report says why.
- **Reports on missing Vortex and download links:** since about 24 October Nexus answers the link generator with an empty list for some files and accounts, and the download route on their file page leads back to that page. A report could not show what the page wanted instead. It now also says, by kind only, whether a page carried a captcha (Cloudflare Turnstile, reCAPTCHA, hCaptcha), a form to a download route (and whether it posts) or an automatic reload, and which kind of page the download route sent the request on to. The privacy policy lists these.

<a id="release-3-3-3"></a>

## 3.3.3 — 2026-10-27

- **Longer diagnostics sign-in:** the live Cloudflare Access application, its MFA session and the team's global sign-in session now last 30 days instead of 24 hours. The next sign-in in the same browser or installed app receives the longer session; Safari and Home Screen apps may keep separate cookies. Owner-only access, MFA and protected API validation remain enforced. These are account-side settings, independent of the extension update.
- **Retry and navigation fixes:** cancelled, erased or deleted downloads can be retried immediately without duplicate starts; stopped or disposed collection panels cannot resume delayed startup work or overwrite a newer run; archived-file metadata stays tied to its game and mod; automatic reports retain a server cooldown even when the last retry is exhausted.
- **Setup and modlists:** late setup defaults preserve fields already edited, importing downloaded filenames selects only missing files, and Wabbajack manifests accept escaped JSON property names. Live page checks recognize Nexus notices without reporting a site change.
- **Diagnostics recovery:** an accepted push keeps its reservation if database completion fails, avoiding an immediate duplicate; reconnecting retries unavailable Store data immediately while fresh data keeps its normal polling interval.
- **DOM test reliability:** late archived-file checks wait for their download controls instead of assuming a fixed rendering delay.
- **Downloads and Nexus API:** resumed browser queues restore the correct controls, active downloads remain protected from duplicate starts, concurrent API calls keep independent cancellation and respect the longest rate-limit cooldown, and response-text rate limits retain Nexus's `Retry-After`.
- **Settings and reports:** rapid popup changes save in order and recover the last saved value after failure; switching to browser downloads retries only after the setting saves; report actions retain their own snapshot during edits; clearing debug logs waits for pending writes. Relay retries share one delivery deadline and expose `Retry-After` to extension clients.
- **Wabbajack:** accept the official `Nexus` download-state alias and stop archive identification cleanly when cancelled during a file read.
- **Diagnostics dashboard:** issue, review and test notifications share the outstanding badge total; empty release pages retain navigation; refreshed reviews preserve expanded text and keyboard focus.
- **Repository layout:** the extension's unit tests and saved Nexus pages moved from `tools/` to `tests/unit/` and `tests/fixtures/`, so `tools/` holds only the build and CI scripts, and the scripts every extension page shares moved from `src/` to `src/lib/`. The store listing, its artwork and the release notes moved from `internal/` to `docs/store/` (the licence's exclusion of the store artwork follows them), and `CONTRIBUTING.md` and `SECURITY.md` moved into `.github/`, where GitHub still finds them. The two Cloudflare Workers live together in `workers/` (`workers/diagnostics/`, `workers/relay/`). The relay's tests live beside it in `relay/test/`, and a test-only change there no longer redeploys the relay. Relay tests that checked the same thing twice were folded together, and finished planning documents, the diagnostics phase write-ups, an unused example client, an unused icon draft and the note files of releases already published (their text stays on the GitHub release pages) were removed. Error references for faults in the moved scripts change once, because they include the script's path.
- **Development setup:** one lockfile at the repository root now covers the extension's tooling, the diagnostics Worker and the relay (npm workspaces): `npm ci` installs all three, and each CI job installs only its own part (`--workspaces=false`, `-w diagnostics`, `-w relay`). The relay pins its own Wrangler, the same version the diagnostics Worker uses, instead of borrowing it. Every package kept the version it had.
- **Faster test gate:** every unit suite is an ES module, the 3,700-line worker suite is four suites by area, and the package builder runs up to four suites at a time with their output kept in order, so its checks take about half as long (66 s to 34 s locally).
- **One report contract:** `tests/fixtures/relay-reports.json` holds one report of each kind the extension sends the relay, and `tests/fixtures/report-schemas.json` the JSON Schema of what the diagnostics Worker accepts, exported from its Zod schemas. The extension's tests check that what it builds has exactly the contract's fields, the relay's tests check its dashboard copies against the schema, and a diagnostics test fails when the export falls behind the Zod schemas. Diagnostics tests also share one Worker fixture.

<a id="release-3-3-2"></a>

## 3.3.2 — 2026-10-25

- **Store listing overview:** the private dashboard now shows aggregate Google Analytics 4 listing visitors alongside public Chrome Web Store users, ratings and written reviews, with the Store version compared against the latest GitHub release. Unavailable or saved data is labelled. This adds no analytics code or tracking requests to the extension.
- **New Store reviews:** a scheduled check identifies new written reviews and sends Web Push notifications without alerting on the initial historical scan. The dashboard refreshes while visible and online, shows the latest three reviews with expandable history, and opens the matching review from a notification. Only **Mark as read** clears its unread state; a late refresh cannot restore a confirmed unread badge.
- **Compact iPhone diagnostics:** an opaque sticky header and docked bottom tabs respect the iPhone safe areas. Overview uses compact stat grids and release rows; Issues puts diagnostic reports first, keeps secondary filters in a disclosure, and opens details in a bottom sheet on phones. Notification settings distinguish this device from all devices, and removing a registration requires a second tap. Keyboard focus, the skip link and reduced-motion behavior are improved.
- **Dashboard assets:** shared local UI builders and a smaller stylesheet reduce repeated front-end code, and the browser Tailwind CDN runtime is removed. The content security policy no longer allows that script source. Freshness checks update badges in place while refreshed data loads, preserving focused review controls.
- **Repository cleanup:** removed 38 unused README graphics left behind by earlier documentation redesigns.
- **Diagnostics dependency security:** updated Miniflare's HTTP client to `undici` 7.30.1 to fix a denial-of-service flaw when reading malformed server responses (<a href="https://github.com/nodejs/undici/security/advisories/GHSA-xjj6-f33q-929c"><kbd>GHSA-xjj6-f33q-929c</kbd></a>).
- **iPhone diagnostics issues:** the Issues screen also lists open public GitHub issues and recent Discussions, separately from opted-in diagnostic reports. Each source loads independently and uses fixed repository links with text-only content. Default date ranges advance when the app resumes after UTC midnight so recent reports remain visible. The complete mobile browser suite now runs in WebKit as well as Chromium.
- **Automatic error reports in the iPhone app:** the relay also copies each automatic error report from the Discord path to the private diagnostics app, so it lists them even with *Private diagnostics dashboard* off. Copies carry no installation identifier or OS, never count as installations, are not posted to Discord a second time, and a retried report is stored once. The privacy policy and that setting's short description now say so. The relay and diagnostics Workers must both be deployed.
- **Automatic Worker deployment:** pushes to `main` deploy the diagnostics and relay Workers whose folders changed, after their checks pass, once the repository has a `CLOUDFLARE_API_TOKEN` secret. A manual run of the Release gate deploys on demand.
- **iPhone diagnostics: GitHub issues and Discussions load.** The Worker asked GitHub with the `error` redirect mode, which the Workers runtime rejects before sending, so both lists always showed as temporarily unavailable; the tests ran in Node, which accepts it. Both requests now use `manual`, and a new test runs both feeds in workerd, the Workers runtime itself. A feed of about twenty discussions also exceeded the XML parser's 10,000-expansion cap, because GitHub sends each body as escaped HTML; references are now bounded by the 2 MiB body limit. Behind Cloudflare Access the Cache API stores nothing, so the last good list is kept in the Worker's memory for the five-minute refresh and the marked stale fallback. An optional `GITHUB_TOKEN` secret gives the issue list its own GitHub rate limit; once the token expires, reads continue anonymously. On small screens the GitHub links sit in their card headings. The diagnostics Worker must be redeployed for these to take effect.
- **Automatic report durability:** transient extension-storage read failures no longer discard pending automatic reports or masquerade as reporting opt-out.
- **Development dependency security:** the Firefox package check now calls Mozilla's `addons-linter` directly, preserving the existing validation settings and removing an unused Android runner dependency that pulled in vulnerable `node-forge`.
- **Browser download folder (<a href="https://github.com/thomasthanos/nexusmods-bypass/issues/34"><kbd>#34</kbd></a>):** with the folder left empty, the browser places each file as it places its own downloads, so *Ask where to save each file* opens the folder chosen last. On Opera, files meant for `D:\mods` landed in `C:\Users\…\Downloads`: a file the extension names always goes to the browser's download location. A folder name, a link without a usable file name and *Write Mod Organizer 2 .meta files* still save there.
- **Narrow screens:** in the collection's **Select mods** list, a window or phone narrower than 560 px shows each mod on two lines (name and type, then file and size). Its five fixed columns used to squeeze the mod and file names to nothing at 320–430 px and cut off the type. The report page's tabs, category choices, switches and export buttons are at least 44 px tall on a phone, and the setup page, the debug log and the deck's menus follow the visible height when a phone's toolbar collapses. Tested at 320, 390 and 430 px. The private dashboard's tests now also check that the last content always ends above its opaque bottom tabs.
- **Error reports group by function, in every browser:** an automatic report now names the function a fault happened in (for example `readRevisionMods@content/ndc.js`), without the receiver and `async` markers Chrome and Firefox write differently, and its reference no longer includes the column the two engines count differently. The same fault from Chrome and Firefox is now one Discord message and one dashboard issue, and two faults in one script are two issues; existing dashboard issues are grouped afresh once. A fault in a script at the top of the package (`background.js`, `shared.js`) no longer shows its stack as `[REDACTED]` on the dashboard, and a NUL character in an error message no longer makes the private dashboard refuse a report, which the extension then deleted. The relay and diagnostics Workers must both be deployed.
- **Errors on the extension's own pages:** the popup, report, debug-log and setup pages now record their uncaught errors and unhandled promises like a Nexus page does; a thrown string keeps where it was thrown; and a report about an extension page carries its path, never the extension's installation id. Debug lines from the page check, the download fallbacks and the API reach the debug log again (the function they called was never exported), and lines from Nexus pages that are neither mods nor collections now reach the extended report about them.
- **Large Wabbajack modlists:** the modlist inside a `.wabbajack` is now read in 1 MiB pieces and inflated as it streams, straight into one buffer with a running checksum, instead of loading the packed entry whole and copying the unpacked one twice; a list that unpacks to more than it declares is refused at once. Reading a modlist of hundreds of megabytes gives the Nexus page its turn every megabyte instead of freezing it. ZIP64 archives keep working as before, now also tested with a deflated ZIP64 entry and one written with a data descriptor.
- **Wabbajack import details:** escaped characters in a modlist's name, author or version (an accented letter written as `\u00e9`, or quotes) are decoded; game names are matched whatever their case; a modlist whose name has no Latin letters or digits (Greek, Japanese) gets its own download history instead of sharing `wj-modlist` with every such list. The summary no longer calls every skipped archive "not a Nexus download": files listed twice, or for a game this version cannot map, are counted separately, duplicates are logged as information rather than errors, and the "+N" after a shortened list counts the right number of hidden names (two new strings in all 13 languages). Opening the mod picker on an imported list no longer sends up to 200 requests whose results it never shows.
- **Collection queue survives outages and worker restarts:** a Nexus outage (HTTP 502, 503, 504 or a Cloudflare 520–524 on the mod page) and a request that times out are now waited out on the same file, like a lost connection, instead of failing every queued file after three quick tries; when the waits run out the run stops with the outage as its reason. If the browser stops the extension's background worker between starting a file and recording it, the restarted worker takes over that download instead of starting the file a second time; it only takes over a download this extension started, from the same host, so the same file downloaded by hand is never mistaken for it. One collection whose recovery check fails no longer stops recovery for the others, and that failure is now recorded.
- **Download history and rate limits across tabs:** importing files into a collection's history while its queue runs no longer drops a file the queue recorded meanwhile (the worker merges the import); a rate limit met in a tab can no longer shorten a longer wait the queue already had. A history at its size cap is answered as such, not reported as a crash.
- **Mod Organizer 2 `.meta` for small files:** a single file that finished before its `.meta` details were saved got no `.meta`; it now waits for them.
- **A full path is not a folder name:** `D:\mods` typed as the folder became `Downloads\D mods`. It is no longer saved; the settings and the setup page say to choose it as the browser's download location instead, in all 13 languages.
- **#34, the rest of it:** new installs leave **Browser download folder** empty, so out of the box every browser places files where it places its own downloads (the folder was `NexusMods`, which kept every download named and so, on Opera, in `C:\Users\…\Downloads\NexusMods`). Existing settings are kept. A full path saved by an older version no longer becomes a `D mods` folder for collection and modlist downloads either, and finishing an edit to a full path in the settings now empties the field, as its warning asks, instead of silently keeping the previous folder. On Opera the folder field and the setup page note, in all 13 languages, that a folder there means the system `Downloads` folder.

<a id="release-3-3-1"></a>

## 3.3.1 — 2026-10-23

- **Safari notification setup:** protected POST requests now retain their real origin under the dashboard's `no-referrer` policy. WebKit previously sent `Origin: null`, so registering or testing notifications returned `403` and incorrectly cleared the dashboard as if the Access session had expired. A blocked operation now keeps the session available; real authentication failures still clear private data.
- **Mobile diagnostics UI:** bounded date/select fields, clearer filter grids, full-width actions and safe-area-aware bottom navigation improve the dashboard on small screens. Returning to the app refreshes the current view; cancelled requests cannot invalidate a newer session, and an authenticated session check provides recovery without bypassing Access.
- **Private diagnostics integration:** a separate **Private diagnostics dashboard** opt-in (`PrivateDiagnostics`, off by default and requiring automatic reports) sends future redacted faults through the existing relay to the private service. A random installation seed's SHA-256 hash and browser/OS information support grouping. Extra debug lines still require extra diagnostics. Existing reporting users keep their current choice; no heartbeat/attempt telemetry or historical Discord import is enabled.
- **Private diagnostics deployed:** the independent maintainer service runs on Cloudflare with a custom HTTPS domain, an EU D1 database and owner-only Access login with MFA. Deployment configuration and mobile PWA installation guidance are documented in the <a href="https://github.com/thomasthanos/nexusmods-bypass/blob/main/diagnostics/README.md"><kbd>diagnostics README</kbd></a>.
- **Discussions:** Ideas and Q&A forms have clearer prompts, topic choices and submission checklists; General Discussion and Show and Tell have dedicated forms.
- **Documentation and repository:** refreshed contribution and security guidance, compact documentation links, navigable release history, responsive badges and SVG assets, and a new project social preview.
- **Development dependencies:** upgraded `web-ext` and updated its dependency tree, including `adm-zip`, `tmp` and `shell-quote`; the older transitive `uuid` dependency is removed.
- **Relay bridge:** exact diagnostics and heartbeat paths use a fixed `DIAGNOSTICS` Worker service binding; the legacy reporting endpoint stays available. Both Workers must be updated separately from GitHub package publication. The relay baseline is 3.3.1.
- **Same-version refresh:** deliberate publication replaces both validated 3.3.1 ZIPs, notes and source tag in the existing release without posting its Discord announcement again. Existing installations need the refreshed ZIP. Download behavior and manifest permissions are unchanged.

<a id="release-3-3-0"></a>

## 3.3.0 — 2026-10-22

- **Ideas and questions in GitHub Discussions:** in the popup's **Report on GitHub** menu, *Idea or suggestion* and *Question* start a new discussion in *Ideas* or *Q&A* instead of an issue; a bug report is still an issue with the diagnostic report. The in-page settings have a **Suggest an idea** link beside **Report a bug**, in all 13 languages.
- **Repository:** the feature request and question issue forms became discussion forms, the issue chooser links to them, and a new discussion is announced on Discord like a new issue.
- **Private diagnostics source:** the independent `diagnostics/` package contains the Cloudflare Hono API, D1 schema and mobile PWA dashboard. Reports are validated, sanitized and grouped by fingerprint; rules identify site changes and regressions, and eligible events can reach Discord and Web Push. The Access-protected dashboard includes issue workflow, release-health comparisons, report timelines, copyable AI debug context and push-device management.
- **Diagnostics setup:** the new service has not been deployed or connected to the extension. It requires a separately configured domain, Cloudflare Access application, D1 database, secrets and deployment. Existing extension reporting continues through `relay/`; heartbeat telemetry requires separate client integration and consent.
- **Relay baseline:** 3.3.0, so 3.2.0 and older clients no longer ping once the existing relay Worker is separately redeployed.
- **Packages:** Chrome/Edge and Firefox use 3.3.0 with unchanged permissions and opt-in reporting behavior.

<a id="release-3-2-0"></a>

## 3.2.0 — 2026-10-21

- **Archived files (<a href="https://github.com/thomasthanos/nexusmods-bypass/issues/33"><kbd>#33</kbd></a>):** every file in a mod's file archive gets its own *Mod manager download* and *Manual download* buttons; only the top one did, because each file's box was looked for in the whole list. A file Nexus draws after the page has loaded gets its buttons too, and a file Nexus holds back or its virus scan flagged keeps what Nexus shows.
- **Mod Organizer 2 `.meta` files for single mods:** *Write Mod Organizer 2 .meta files* now also covers a file downloaded from a mod page in the browser, not only collection files, so MO2 shows the mod's description and its Nexus link opens the mod's page. The setting moves from **Collections** to **Downloads**, the `.meta` also names the mod (`modName`), and games go by MO2's own names (`newvegas` is `FalloutNV`, `enderalspecialedition` is `EnderalSE`).
- **Relay baseline:** 3.2.0, so 3.1.9 and older clients no longer ping once the Worker is redeployed.
- **Packages:** Chrome/Edge and Firefox use 3.2.0 with unchanged permissions.

<a id="release-3-1-9"></a>

## 3.1.9 — 2026-10-20

- **Vortex downloads that ended as a lost connection (<a href="https://github.com/thomasthanos/nexusmods-bypass/issues/30"><kbd>#30</kbd></a>):** a *Mod Manager Download* whose `/api/files/<uid>/download` route a fetch cannot read, while Nexus answers the other requests, is opened the way the click itself opens it, and the browser takes it to Vortex. A definitive answer from Nexus (sign-in, access denied, file not found, rate limit, Cloudflare check) is shown as it is and never opened (<a href="https://github.com/thomasthanos/nexusmods-bypass/pull/32"><kbd>#32</kbd></a>). A collection run fails such a file at once instead of waiting about 17 minutes for a connection that works.
- **Fewer false reports:** Cloudflare and bare error pages at a mod's address, and Nexus notices in place of the download control, are no longer reported as site changes. A collection's Vortex run reports how each file ended, not every attempt, and a request Firefox cancels as the page navigates is not reported. A "no link" report names the kind of link or notice Nexus answered with, and whether the ad-timer cookie was off.
- **Collection file names:** collection files get the same name as single-mod downloads: the name in the download link, otherwise `<mod name>-<file id>`.
- **Mod Organizer 2 `.meta` files:** new setting *Write Mod Organizer 2 .meta files* (`WriteMo2Meta`, off by default, under Collections, in all 13 languages). After a collection file is saved in the browser, a `.meta` file with its Nexus mod id, file id and version is saved beside it.
- **Busy download buttons:** *Download all mods* (and the mandatory and optional ones) show a spinner and stay disabled until the progress deck opens or the start is refused.
- **Saved data survives a failed read:** a storage read that feeds a write fails instead of returning the empty default, so it can no longer overwrite settings, history, queue jobs or claims.
- **Relay:** besides 10 reports per IP an hour, the relay refuses reports once all clients together reach 500 an hour, and the tests check that its baseline matches the manifest version. This needs `npx wrangler deploy` from `relay/`.
- **Releases:** the live Nexus schema check no longer blocks a release; the weekly schema watch still reports problems.
- **Relay baseline:** 3.1.9, so 3.1.8 and older clients no longer ping once the Worker is redeployed.
- **Packages:** Chrome/Edge and Firefox use 3.1.9 with unchanged permissions.
- The collection file names, `.meta` files, busy buttons, storage reads, relay limit and release check were contributed by <a href="https://github.com/kxgcayh"><kbd>@kxgcayh</kbd></a> in <a href="https://github.com/thomasthanos/nexusmods-bypass/pull/31"><kbd>#31</kbd></a>. Thank you!

## 3.1.8 — 2026-10-18

- **Requirements in view (<a href="https://github.com/thomasthanos/nexusmods-bypass/issues/29"><kbd>#29</kbd></a>):** new setting *Open the Requirements section* (`ExpandRequirements`, off by default, under Appearance & language, in all 13 languages). Nexus's accordion keeps its state in the DOM and its toggle listens for a "tap" a scripted click does not make, so the section is opened the way Nexus opens one it marks `expand-default`; Nexus's own toggle then closes it as usual. Each section is opened once: one the user closed stays closed.
- **Dropped downloads retried:** Chrome's `downloads.cancel` does nothing to an interrupted download and still reports success, so a collection file cut off by a lost connection stayed resumable and failed as "NETWORK_FAILED [transient] cleanup_failed" instead of being retried. The queue now erases its own resumable record and retries once the record is confirmed gone; if the erase cannot be confirmed the file fails as before, so no second copy runs. Firefox's confirmed cancel leads to the retry too, and Stop retires such a download again.
- **Vortex links in collection runs:** the collection deck loads its file pages without `X-Requested-With`, as 3.1.7 did for single files; it passed the tab fragment, which has no `nxm://` link, to the link resolver as the page already loaded.
- **Report on GitHub menu:** the popup button opens a menu (WAI-ARIA menu pattern) of the bug report (with the diagnostic report), feature request and new question forms, labelled `bug`, `enhancement` and `question`.
- **Fixes:** the review ask under a finished run and in the popup wraps instead of squeezing its text to one letter per line. A Quick setup preset is saved as one settings patch, never half applied; a failed save rolls back every setting it changed that the user has not changed since.
- **Repository:** issue notices post once per issue, on the label (`bug`, `enhancement`, `question`), named by kind; a form's "opened" and "labeled" events posted every issue twice. Release titles come from the notes' `## <version> — <subtitle>` heading instead of a hard-coded one, and the publish job announces its own release on Discord, since a release published with the workflow's token starts no other workflow.
- **Relay baseline:** 3.1.8, so 3.1.7 and older clients no longer ping once the Worker is redeployed.
- **Packages:** Chrome/Edge and Firefox use 3.1.8 with unchanged permissions.

## 3.1.7 — 2026-10-18

- **The right file for Vortex and Mod Organizer 2:** Nexus's download dialog now names a file by its uid (the game id × 2³² plus the file id) and links to `/api/files/<uid>/download`. That uid was read as the file id, so the link search lost its scope, the download generator was asked for a file that does not exist, and the correct `nxm://` link was then refused as another file's. This was the most frequent report from 3.1.5 and 3.1.6 ("the nxm link names another file"). Clicks, dialogs, the API route, the collection deck and the final Vortex check now read either form.
- **Pages fetched as a click loads them:** the Vortex page, the requirements page and the API route are requested without `X-Requested-With`. With it, Nexus answers with the tab fragment, which has no `nxm://` link.
- **Leaving a page is a cancel:** a request cut off by closing or navigating the tab is no longer reported as a network fault, and a cancel is not logged. Connection failures of the mod-files list, mod details and game lookup, which the page works without, go to the debug log instead of a report.
- **Unavailable collections:** a collection that Nexus is moderating, has hidden or cannot find says so (local only, in all 13 languages) instead of "Unexpected response · Refresh the page".
- **Readable reports:** report text no longer masks every word after "mod", "file", "game" or "collection" ("Loading mod files" arrived as "Loading mod [id]"); ids, game domains and slugs are still masked. A "missing: page content region" warning now describes what the page has (layout, landmarks, custom elements, fixed test hooks, amount of text, kind of title; never text or ids), and Next.js's own 404 page is not counted as a site change. PRIVACY.md lists the new fields.
- **Fewer pings:** the relay pings the maintainer only for manual reports and for automatic errors from 3.1.7 or newer. Warnings and older clients' reports are still posted, without a ping. This needs `npx wrangler deploy` from `relay/`; until then the deployed Worker keeps accepting this release's reports and pings as it does now.
- **Packages:** Chrome/Edge and Firefox use 3.1.7 with unchanged permissions.

## 3.1.6 — 2026-10-16

- **Compact reports:** automatic errors and warnings use one short Discord embed plus an allowlisted JSON attachment with its preview hidden. Manual reports retain the JSON the user reviewed. Errors are red; page/schema and network warnings are amber.
- **Optional extra diagnostics:** a separate, off-by-default choice adds up to 20 redacted log lines of the same page type from the two minutes before the error, plus public file IDs when available. It does not start debug recording, attach page content or expand existing reporting consent. The choice is available in all 13 languages.
- **Consent and limits:** disabling basic reports also revokes extra diagnostics. Pending payloads are cleared without resetting daily quotas or duplicate-suppression history; enabling basic reporting cannot revive old extra-diagnostics consent.
- **Accurate incidents:** grouped errors retain the latest file-ID pair and use the incident time for the log window. Reports identify older clients against the relay's configured version without claiming those errors are fixed; different client versions remain separate.
- **Packages:** Chrome/Edge and Firefox use 3.1.6 with unchanged permissions. The Cloudflare relay retains its existing URL, Discord destination and RATE_LIMIT binding.

## 3.1.5 — 2026-10-16

- **Lost connections:** a collection run (browser queue or Vortex) waits on the same file when Nexus cannot be reached, with a countdown that names the connection (30 s growing to 5 min, about 17 minutes in all), and stops with one error only when every wait has run out. A short Wi-Fi drop used to fail every remaining file within seconds, each with its own dialog.
- **Downloads that are not the queue's:** Firefox numbers downloads afresh after a restart, so a saved id could name an unrelated download. The queue now keeps the link path of its own download and never counts, cancels or deletes a download that came from another link (Stop could delete an unrelated file).
- **Full disk:** a download refused with `FILE_NO_SPACE` or `FILE_ACCESS_DENIED` stops the run on that file with a clear message (local only) instead of asking Nexus for every remaining file. Download paths drop the characters Chrome refuses (control and format characters, a dot, space or tilde at either end), which failed files as "Invalid filename".
- **Vortex hand-off, checked against Vortex's own source:** a link is only handed to Vortex when it names the file that was asked for, since Vortex matches it by game, mod and file id. Silence is no longer counted as "Vortex did not open": with Vortex's *Bring to foreground* setting off, or the browser prompt allowed for good, every hand-off used to count as a failure and offer browser downloads. A hand-off from a background tab is reported as unknown instead of closing the tab. The second file of a run waits for a Vortex the first link may have started, and the "Vortex didn't open?" hint asks for the same Nexus account in Vortex and the browser.
- **Test Vortex:** a "No" no longer counts as a failed hand-off, and the dialog explains that a Vortex that is already open cannot come to the front for this test.
- **Page fixes:** the click the hint asks for is no longer swallowed as a duplicate; a failed Vortex link no longer hands the same file's Manual download to Nexus's slow flow; overlapping downloads keep their own error details and "Sent to Vortex" state; Pause holds a Vortex run after a skipped or failed file; "Retry failed" works after a stopped or blocked run; a deck that Nexus re-renders mid-run gets its Stop and Pause back; a run shows one error dialog instead of one per file.
- **Reports:** a download that ends without a link says what each Nexus request answered (status, time, shape of the answer, never its content); a bug in the extension is no longer reported as a network error; two different unhandled rejections are kept apart; report URL fields never carry secrets.
- **Packages:** Chrome and Firefox use 3.1.5 with the same permissions. Two relay titles changed (`no_nmm_link`, `popup_error`) and need `npx wrangler deploy` from `relay/`; the deployed Worker keeps working with this release until then.

## 3.1.4 — 2026-10-15

- **Relay resilience:** the Worker answers every failure with CORS headers instead of an opaque 500. KV read/write failures (daily write cap, one write per key per second) fall back to memory instead of refusing reports, and post-delivery bookkeeping can no longer trigger a duplicate Discord post. Bodies without a `Content-Length` are capped while streaming. Needs `npx wrangler deploy`.
- **Discord delivery:** one shared dispatcher (`relay/discord.js`) for the Worker and the GitHub workflows waits out 429s using Discord's `retry_after` plus jitter, retries 502/503/504 and network errors with bounded exponential backoff, and never retries a payload Discord rejected. A long upstream limit reaches the extension as `429` + `Retry-After`, so its queue pauses for that long. Embed text is clipped without splitting emoji, lone surrogates are repaired, and empty fields are dropped.
- **Severity colours:** crashes and manual bug reports are red (`#ED4245`), other automatic faults amber (`#E8B339`), releases green (`#57F287`); neutral GitHub notices stay blue.
- **Fallback log:** an undeliverable report, KV failure or e-mail failure is written to the Worker log as one secret-free JSON line; the e-mail copy remains the fallback destination when configured.
- **Error pipeline:** report sanitizing scans a bounded head of each text (100 KB without whitespace used to block for 15–28 s) and drops a token cut at the boundary. User messages in the error log are redacted and bounded too. A fault repeating in a loop reaches the worker once per two seconds and at most 20 entries a minute from one page or the worker. The report page no longer reads every 503 as "server not set up", and HTTP-date `Retry-After` values are understood.
- **Workflows:** release, issue, manifest and schema notices post with `node tools/discord-notification.mjs … --send` instead of `curl`, keeping the webhook off the command line.
- **Packages:** Chrome and Firefox use 3.1.4 with the same permissions. The relay changes need a separate `npx wrangler deploy` from `relay/`; until then the deployed 3.1.2 Worker keeps working with this release.

## 3.1.3 — 2026-10-15

- **Download UI conflicts:** Chrome's “Another extension has disabled the download UI” response when restoring the popup no longer produces a false background-error report. Our restriction is released and the other extension's preference is respected.
- **Reliable cleanup:** the restoration alarm is cleared in that case, repeated queue events do not repeat the request, and later collection runs can still hide and release the popup normally. Unexpected failures remain reportable and retryable.
- **Regression coverage:** tests cover the reported conflict at idle, after a collection and after a worker restart, plus alarm cleanup, recovery from unexpected failures and browsers without the optional UI API.
- **Packages:** Chrome and Firefox use 3.1.3. No additional permissions or Cloudflare Worker changes are required.

## 3.1.2 — 2026-10-15

- **Download recovery:** an unreadable `/api/files/` response can fall back to the existing download generator. Authentication, browser verification, access denials and rate limits still stop the attempt. Only the final failure is recorded; successful recovery does not send an error report.
- **Accurate page checks:** missing account controls mean unknown sign-in state. Rendered mod content and JSON-backed download components are recognised without the legacy `#section` / `file-id` attributes; loading pages are skipped.
- **Collection layouts:** the download panel can mount in rendered main content without Nexus's old `next-container` classes and recover after a page re-render. Mount retries and collection initialisation are distinguished from an actual missing mount point.
- **Quieter diagnostics:** repeated errors are summarised hourly, and network/timeout failures every six hours. The deployed Worker applies the same limits to older clients and mentions the maintainer once per fault/version per 24 hours; manual reports continue to notify normally.
- **Clearer causes:** failed requests identify the method, route category and response phase without sending URLs or credentials. Security-blocked files get an explicit explanation and keep browser/antivirus protection intact.
- **Deployment:** Chrome and Firefox packages use 3.1.2. The Worker was deployed separately on 2026-10-15 with the server-side cooldowns and revised Discord messages, preserving existing bindings. Source read-back, live health, extension-origin preflights and invalid-report CORS checks passed.

## 3.1.1 — 2026-10-14

- **One-click technical reports:** a one-time invitation on Nexus Mods lets users opt in directly, without an extra browser permission. No thanks, Escape or no action keeps reports off. Greek/English copy, keyboard and screen-reader support, larger controls and scrolling improve accessibility.
- **Reliable error delivery:** background and collection failures join the same persistent queue, with timeouts, retries and grouped repetitions. Distinct new faults can send immediately within daily limits; ordinary login/offline/cancellation/rate-limit conditions stay local. Opting out clears pending reports.
- **Selected-incident reports:** Add details opens the error the user selected, with a stable reference shared by the dialog and diagnostics; manual reports retain their reviewed JSON attachment.
- **Release aligned:** the latest release tag, banner and both ZIPs use 3.1.1. Both packages are rebuilt from the corrected source, including the refreshed onboarding page and custom Vortex test dialog.
- **Onboarding release gate fixed:** the five Vortex-dialog messages are defined in all 13 languages. The browser regression follows the actual dialog flow, checks Cancel and the final confirmation, and brings the setup section into view before checking its layout.
- **Relay deployed:** the Cloudflare Worker was updated on 2026-10-14 with richer Discord embeds and separate manual/automatic report allowances. Health, JSON preflight, real Edge/Firefox CORS requests and one clearly marked Discord delivery test passed. The existing destination, secret and KV binding were retained; automatic reports remain opt-in.

## 2026-10-13 — v3.1.0

### Settings polish and stability
- **Info explanations** smoothly expand and collapse, including rapid reversals. Reduced motion remains instant, and settled explanations can wrap naturally after resizing.
- **No background button flicker** — the NexusMods shortcut stays hidden while extension dialogs are open and returns when they close. Info clicks no longer restart its placement checks.
- **Stable shortcut on scroll** — overlap checks calculate the final position without temporarily resetting the visible button or measuring it halfway through a transition. Unchanged obstacles no longer restart its position, and real download controls and Nexus menus remain accessible.
- **Regression coverage** — targeted checks for opening/closing information, keyboard and reduced motion, rapid clicks, stable scrolling and menu/download-control overlap at higher zoom.

### Friendlier setup and errors (feat/ux-friendly)
- **First-run setup** — the welcome page asks three questions (Vortex or browser downloads, download folder, close the extra tab) and saves them. A **Test Vortex** button sends the harmless `nxm://premium` link and checks whether Vortex opened, asking "Did Vortex open?" when it cannot tell.
- **Settings presets** — "Quick setup" offers *Vortex user*, *Browser downloads* and *Minimal*; a mix shows as *Custom*. Technical settings (timeouts, Vortex speed/pause, official API, browser check) sit under **Advanced**. Presets never change pacing.
- **Error dialogs with actions** — *Sign in*, *Open file page*, *Retry in m:ss* (counts down on a rate limit, then *Retry now*) and *Use browser download*, chosen from the error.
- **Run summary** — a collection run ends with a card: sent, skipped (with reasons) and failed, plus *Retry failed*, *Copy list*, *Open failed pages* (up to 10) and the Nexus account the links were signed for.
- **Collection download history** — a deck menu entry shows *Sent to Vortex* / *Downloaded* / *Not downloaded yet*, with *Resend missing* and *Clear history*.
- **Vortex keeps failing** — after two hand-offs in a row with no sign of Vortex, a toast offers browser downloads and the Vortex install guide.
- **"Did Vortex open?" is remembered** — a yes (or Vortex visibly opening) is stored per browser profile; the question comes back only after a no or a failed hand-off.
- **Browser runs get the summary card too** — sent, skipped (including files already downloaded) and failed, built from the background queue's per-file events; *Retry failed* queues only the failed files.
- **Quick setup follows changes live** — changing a setting updates the highlighted preset and the "Custom" note at once.
- **Missing files** — a file page Nexus shows as "Object not found" (removed, hidden or a wrong link) gets a notice with *Open the Files tab* instead of a page-change warning; the page-check warning for a real change is a plain sentence, with the selector list kept for the report.
- **Collection menu actions** run after the menu closes, and a failure to open the mod picker or the update check shows an error instead of nothing.
- **Plain language** — settings and messages no longer say hand-off, NMM or fallback; descriptions are one plain sentence or two. All 13 languages updated.

### Fixed
- **"Vortex didn't open?" never appeared after cancelling Chrome's "Open Vortex?" prompt** — Chrome does not always fire a window `focus` event when its own dialog closes, so the blur looked permanent and counted as "opened". The watcher now also polls `document.hasFocus()` and treats a click or key press in the page as "back here"; a blur only counts as opened when focus has not come back for 20 s (or the page is hidden), so a prompt left open past 8 s and then cancelled is still "not opened". A failed hand-off also cancels the pending auto-close, so the hint and the button stay.
- **Stress and edge tests** — 2000-item queue ETA/summary/history timing, 2×2000 history entries against the storage quota, German and Russian popup and deck at 380 px, rapid double/triple clicks (one request), and a worker restart mid-run restoring the collection progress UI.
- **"Vortex hand-off:" debug lines were lost** — the debug log was batched for 2 s, so a tab that closed or left right after the hand-off dropped them. Hand-off lines and errors are now written at once, and the batch is flushed on `pagehide` / when the page is hidden.

## 2026-10-13 — v3.0.1

### Vortex hand-off (feat/vortex-handoff)
- **"Sent to Vortex" history** — Vortex hand-offs are recorded in a separate `vortexSent_<type>` list instead of as downloaded, so they are never skipped forever: the next run sends them again (logged as a re-send). Vortex itself skips files it already has, so a re-send is harmless. Redownload and a clean finish clear both lists.
- **First hand-off is confirmed** — after the first file, the run waits for the page to lose focus or go hidden (the OS opening Vortex). If that does not happen within 4 s, it asks once, "Did Vortex open?"; "No, stop" ends the run instead of sending the rest into the void. Pacing between files is unchanged.
- **Expired links are not sent** — the `expires` time of an nxm:// link is checked (with a 30 s margin) before the hand-off; an expired link is logged ("Link expired, fetching a new one") and fetched again once.
- **Account check** — the Nexus account a link is signed for (`user_id`) is named once per run, with a reminder that Vortex must be signed into the same account. When the page shows a different signed-in member id, a warning appears instead.
- **Clearer end-of-run message** — explains that sent files are kept as "sent", so running again only fetches what Vortex is missing.
- **Collection guidance** — the Vortex prompt and the run log recommend starting a whole collection in Vortex ("Download collection in Vortex") and using the extension to send the files Vortex asks for.
- **Live retest fixes**:
  - **"Sending to Vortex…" now shows on Nexus's real "Mod manager download" button.** The state text used to go into the first `<span>`, which on the real button is the icon wrapper. The label is a bare text node (sometimes inside the control's own shadow root), and a re-render put it back. The state is now written into the actual label text node, the icon is kept, and the state is re-applied if the framework re-renders. It also shows in a short `role=status` toast that reads "Sending to Vortex…", then "Sent to Vortex" for 2.5 s; a failed send removes the toast.
  - **"Did Vortex open?" no longer counts a cancelled prompt as success.** Chrome's own "Open xdg-open?" prompt blurs the page, and both of its answers hand the focus back. So only the page going hidden, or losing focus and staying unfocused for 15 s, counts as Vortex opening. A blur followed by focus coming back counts as unknown, and the question is asked once. As a result, a user who accepts the prompt may also be asked once per run.
  - **Single-file page (final live test).** A "Mod manager download" click that lands on `?file_id=…&nmm=1` runs the page's auto-start path ("Auto NMM"), which has no button. The new toast was only shown when there was a button, and the first-hand-off check only existed in the collection runner. Every Vortex hand-off now shows the "Sending to Vortex…" → "Sent to Vortex" toast. When there's no sign Vortex opened (the prompt was cancelled or nothing took focus), a single file gets a hint instead of a question: "Vortex didn't open? Check it's installed and set to handle nxm:// links". The toast, the sent state and the hint are written to the debug log. Clicks on the extension's own toasts and dialogs are no longer inspected by the download click interceptor.
  - **The settings button hides while a Nexus menu or popover covers it.** This covers the account menu with Sign out at 150 %. Open menus are found by role/state attributes, including inside open shadow roots and through `aria-expanded` + `aria-controls`. They are watched with a throttled MutationObserver and re-checked after pointerdown, click and key presses, so menus that open on pointerdown or animate in are caught.

### Fixed
- **Collection ETA** — the remaining time is now human-readable (`7d 8h`, `3h 12m`, `45m`, `30s`, units localized via `Intl`) and sane: per-file latency and large-file throughput are measured separately with a smoothed average, with the configured download speed as fallback. A 1975-file run that showed `17645:01:37` now estimates about half an hour.

### Added
- **Activity log** — `Completed` lines show the file size (`Completed: X (12.4 MB)`), and a date line appears when a run crosses midnight.
- **Hide browser download popup during collection downloads** (default on, Chrome/Edge) — uses `chrome.downloads.setUiOptions` while a run is active and restores it when the run ends, stops or fails; new `downloads.ui` permission, omitted from the Firefox build.

### Fixed (review and live testing)
- **Vortex skip on the real files tab** (second live test): Nexus's buttons sit in nested shadow roots of `<mod-file-download file='{"id":…}'>` / `<mod-download-buttons main-file=…>` / `<mod-download-modal file=…>` and carry the file as JSON, not `file-id`; the file id and the component's signed Vortex API link are now read from there.
- **Settings button vs. Nexus menus**: re-checked after every click, so an account menu (Sign out) that drops under it at 150 % makes it step aside, and it returns when the menu closes.
- **Skip requirement screens now covers Vortex**: a *Mod manager download* rendered as a plain button (no link) is handled like a link, so Nexus's requirements modal no longer opens (live: SkyUI 12604).
- **Nexus's requirements modal can be closed again**: its Close/Cancel buttons were taken as a download click; dismiss controls are now never intercepted, and the extension's overlay guard leaves Nexus dialogs (pointer and Escape) alone.
- **Faster Vortex hand-off with feedback**: the button says *Sending to Vortex…* at once, and the nxm link is asked from GenerateDownloadUrl first instead of after loading the whole file page.
- **Settings button**: smaller, icon-only below 1500 px width (label on hover/focus), moves above any page control it would cover and shrinks into the corner when there is no room (live: covered *Download all mods* at 150 %).
- **Popup Page settings** opens the panel on the active Nexus tab, or a Nexus tab with `#nxtk-settings`, which opens it on load (it used to open the bare home page).
- Popup Help buttons: invalid `font` shorthand fixed; the second button is now an honest *Report on GitHub* (it copies only an over-long report).
- Collection log: sizes come from the worker for the file it finished (wrong on an adopted run before), no ETA on an adopted run, date line in the UI language.
- Download bubble: not hidden for Vortex runs, checks coalesced (one storage pass per 0.5 s), restored after an extension update/reload.
- `nmm=0` no longer counts as Vortex; Vortex selectors and words moved to `selectors.js` (13 languages).
- Rate limit: *Backing off* is logged only when the run really waits, and Retry-After survives the resolve path.
- A Vortex run ends by saying how many files were handed off and that Vortex must confirm them.
- High zoom: fixed `min-width`s on menus and selects shrink with the viewport; menus open above the settings button.
- The retry line is translated; unused locale keys and dead popup CSS removed.

### Changed
- **Popup Help & Bugs** — one solid primary *Send bug report* button and a two-column row of *Copy error report* / *Debug log* with icons, sentence case, tooltips and focus rings; 13 locales.

## 2026-10-12

**Versions / tags:** tag `3.0.0` · **3.0.0** · **2.10.3** · **2.10.2** · tag `2.10.1` · **2.10.1** · **2.10.0** · **2.9.0** · **2.8.1** · **2.8.0**

### Added

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/4d19f8c1737c7559c8731ab0d97c732410a227be"><kbd><code>4d19f8c</code></kbd></a> feat(diagnostics): severity embeds, embed limits, auto-error dedupe, page field, labelled GitHub issues
  - 5 files (+128 / −15): `tools/`, `CHANGELOG.md`, `relay/`, `src/report.js`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/53fac74aeac309416f22d992832ddceab3a7bb01"><kbd><code>53fac74</code></kbd></a> feat(ui): themed scrollbars, accessible custom selects, focus/hover states, reduced motion; report-page Playwright check
  - 5 files (+190 / −2): `src/content/`, `CHANGELOG.md`, `src/popup/`, `tests/`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/9cbf697cc80d8af231ff19f0ef3f75f16d0f0d10"><kbd><code>9cbf697</code></kbd></a> feat: confirm before downloading more than 50 mods
  - 14 files (+196 / −3): `src/content/`, `locales`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/8a94099c0f5c1d75a7394c3a4c10f267c346535c"><kbd><code>8a94099</code></kbd></a> P2/P3 UI: new-revision and update badges, click-only endorse/track, archive identification by MD5; locales; Playwright
  - 18 files (+1173 / −5): `src/content/`, `tests/`, `locales`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/0a07f6c284233354739cdf612a4705c372a406b5"><kbd><code>0a07f6c</code></kbd></a> Add Playwright layout tests at 4 viewports x 3 zoom levels; release 2.8.1 — version → **2.8.1**
  - tests/visual/layout.spec.mjs loads the unpacked extension in Chromium against local fixtures (collection API canned) and asserts no horizontal overflow and that the FAB, settings modal, collection deck, mod picker, page-change not…
  - 11 files (+283 / −9): `tools/`, `.github/`, `.gitignore`, `CHANGELOG.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/11cbeb97774aee782a54e898f86e12313a85774f"><kbd><code>11cbeb9</code></kbd></a> Add package.json dev tooling, ESLint, jsdom fixture tests and web-ext lint in CI
  - package.json (dev-only: jsdom, eslint, web-ext) with test/lint scripts. - eslint.config.mjs focused on real mistakes; the codebase lints clean.
  - 13 files (+5068 / −3): `tools/`, `.github/`, `.gitignore`, `eslint.config.mjs`

### Changed

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/b74e5f009f0d1faa5aa7545daddfcd6905f0c3ce"><kbd><code>b74e5f0</code></kbd></a> chore: prepare 3.0.0 major release with complete 47-commit history — version → **3.0.0**, tagged `3.0.0`
  - 9 files (+175 / −29): `.github/`, `internal/`, `CHANGELOG.md`, `README.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/d300b5e94b5b7bf36b6c8e7b02ca3d0846fb7749"><kbd><code>d300b5e</code></kbd></a> Debug log page: live view, level filter, search, clear, export (#18) (<a href="https://github.com/thomasthanos/nexusmods-bypass/pull/18"><kbd>#18</kbd></a>)
  - feat(debug): debug log page with live view, level filter, search, clear and export; PRIVACY relay host fix
  - fix(i18n): keep original locale file formatting (line endings) when adding debug keys
  - 25 files (+976 / −27): `src/debug-page/`, `tools/`, `src/popup/`, `CHANGELOG.md`, `locales`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/6a5654f3b07a824e49bfca09a5f953b34ec70a4a"><kbd><code>6a5654f</code></kbd></a> Complete diagnostics rollout with shared page paths and relay KV
  - Use one redacted Nexus page-path helper in manual and automatic reports. Bind the deployed relay to shared KV rate-limit and dedupe storage and document the rollout.
  - 6 files (+26 / −24): `relay/`, `CHANGELOG.md`, `src/background.js`, `src/report.js`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/ea3599fbd3d676e518fcfe5b934da86104492f03"><kbd><code>ea3599f</code></kbd></a> Redesign report flow and relay payloads
  - This change upgrades the manual report UI into a responsive workspace with summary/category fields, reproduction details, validation, inline guidance, send protection, and a reviewed JSON preview.
  - On the relay side, Discord reports now include a JSON attachment alongside the summary, and the GitHub fallback preserves the human description while excluding the reply e-mail.
  - 23 files (+1964 / −117): `src/report-page/`, `relay/`, `tools/`, `CHANGELOG.md`, `locales`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/ed27cb91b4cce4577765a8a831b66c4e7a3309bc"><kbd><code>ed27cb9</code></kbd></a> Enable deployed Cloudflare report relay
  - Point optional relay access at the deployed mariosthanos3 Worker and enable report sending after live health and Discord delivery verification. Document the deployment and keep package permission checks in sync.
  - 5 files (+18 / −9): `README.md`, `relay/`, `src/manifest.json`, `src/shared.js`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/cba153725c6c86b6700a42b9a70d69f9c383c64e"><kbd><code>cba1537</code></kbd></a> chore: 2.10.2 — version → **2.10.2**
  - 4 files (+32 / −4): `CHANGELOG.md`, `package-lock.json`, `package.json`, `src/manifest.json`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/287f280b6ef3e420f74e6f9f9ba428e78a17bd39"><kbd><code>287f280</code></kbd></a> chore(release): publish 2.10.1 (<a href="https://github.com/thomasthanos/nexusmods-bypass/pull/14"><kbd>#14</kbd></a>) — tagged `2.10.1`
  - Merge pull request #14: official Nexus API and reliability fixes
  - Publish the Chrome/Edge and Firefox packages after regression, lint, Chromium layout and live-schema checks.
  - 39 files (+2556 / −24): `src/content/`, `tools/`, `.github/`, `CHANGELOG.md`, `locales`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/6bb627e0b8f81ed69ad862ec5f770c0b02125b34"><kbd><code>6bb627e</code></kbd></a> P1/P2: collections, revisions, game id and file list via official API with legacy fallback; batched details; update policy — version → **2.10.0**
  - 5 files (+217 / −9): `src/content/`, `src/manifest.json`, `src/shared.js`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/a9b5097eb44bdee915e472f50ffe64c6315d5ccc"><kbd><code>a9b5097</code></kbd></a> Phase 0: official Nexus API module (throttle, 429 backoff, caching), schema watch CI, tests
  - 8 files (+889 / −4): `tools/`, `.github/`, `package-lock.json`, `package.json`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/9ce3474abef41b610351ceae923d612c1c484256"><kbd><code>9ce3474</code></kbd></a> CI: manifest-watch permission diff with PR comment and Discord summary; optional Discord notify for releases and bug issues
  - 4 files (+214 / −0): `.github/`, `tools/`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/b2a9d3fc91c4e995be5ffb1b751e3e905f94f4e7"><kbd><code>b2a9d3f</code></kbd></a> Opt-in report system: redaction, debug ring buffer, report page with preview, relay send
  - Extends the existing report builder (report.js) and Help tab instead of adding a parallel system: - shared.js: redactPersonalData (e-mails, home paths, Nexus profile names, cookies, bearer/JWT, long tokens) is now part of sanitize…
  - 38 files (+1684 / −21): `tools/`, `relay/`, `src/content/`, `src/report-page/`, `locales`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/5e6000332425c9f271b0b254d776819168242a1f"><kbd><code>5e60003</code></kbd></a> Responsive layer for all injected UI (720p..4K, zoom 100-150%)
  - clamp()-based fluid sizing and gutters, viewport-bounded max-widths, modals capped to 100dvh with internal scrolling, wrapping headers/footers/button rows, 40px touch targets, viewport-relative list heights, narrow-viewport FAB th…
  - 3 files (+91 / −0): `src/content/`, `src/onboarding/`, `src/popup/`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/5ac7d976871dde0c1ab30a7d62da0db1c2f6feca"><kbd><code>5ac7d97</code></kbd></a> Classify browser-download interrupts and retry with backoff
  - NXTK.classifyDownloadInterrupt maps chrome.downloads interrupt reasons to transient (2 retries), expired/refused link (1 retry with a fresh link), size check (1), unknown (1, as before), and disk/blocked/user (no retry).
  - 3 files (+49 / −1): `src/background.js`, `src/shared.js`, `tools/`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/0ef75e2275f6481d55b041108fa9d80e7b7e05c9"><kbd><code>0ef75e2</code></kbd></a> Translate the updated pause-between-mods description into all locales
  - 12 files (+12 / −12): `locales`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/e4b2c17747a3983b4ad67bd4738ad48a1b9b4e7d"><kbd><code>e4b2c17</code></kbd></a> Translate the page-change notice strings into all 13 locales
  - 13 files (+117 / −0): `locales`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/088643091b3a7de1e7d85d439620941e922eed22"><kbd><code>0886430</code></kbd></a> Tell the user once per tab when a Nexus page change disables a feature
  - When the page check finds the download control or the collection deck spot missing, a dismissible notice explains that Nexus changed the page, that Nexus's own buttons still work, and how to report it. Adds UI.showNotice.
  - 2 files (+51 / −0): `src/content/`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/b777774de13acf8f7a52e68a81375171bb77c619"><kbd><code>b777774</code></kbd></a> Render log markup through an allowlist instead of raw innerHTML
  - NXTK.setSafeHtml parses markup inertly and rebuilds only a, span, strong, b, em, i, code, br and small with class/title/target/rel and http(s) href; everything else becomes text.
  - 2 files (+39 / −1): `src/content/`, `src/shared.js`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/855e88f0f73a1881d01cdb2f5c25d866ac758f2b"><kbd><code>855e88f</code></kbd></a> Tighten isTrustedSender: a sender with no URL is accepted only outside a tab
  - Content scripts always report their page URL; a tab-attached sender without one is now refused. Adds unit tests for the sender policy.
  - 2 files (+14 / −3): `src/background.js`, `tools/`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/dc46125993f20e1fe13348023e7d53056185d3d0"><kbd><code>dc46125</code></kbd></a> Retry link resolution with exponential backoff and jitter; keep a minimum hand-off gap
  - NXTK.retryDelayMs (equal-jitter exponential backoff) replaces the fixed 1.5s retry; link resolution now gets 3 attempts (1.5s..15s).
  - 6 files (+46 / −14): `src/content/`, `src/background.js`, `src/shared.js`, `tools/`, `locales`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/d21a19cab9bb8c1f6188dc0751a1c799f15a914e"><kbd><code>d21a19c</code></kbd></a> Mount the collection deck reliably after SPA navigation and late hydration
  - ensureControlDeckMounted gave up silently when the deck spot was not in the DOM yet, so the deck appeared only after a reload.
  - 1 file (+43 / −4): `src/content/`

### Fixed

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/4af0278de686babb098bd3866b35de2519a83da9"><kbd><code>4af0278</code></kbd></a> fix(report): request relay permission synchronously in the click; debug-page toggle; 2.10.3 (#19) (<a href="https://github.com/thomasthanos/nexusmods-bypass/pull/19"><kbd>#19</kbd></a>) — version → **2.10.3**
  - 22 files (+167 / −17): `src/debug-page/`, `CHANGELOG.md`, `package-lock.json`, `package.json`, `locales`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/578273501927f9c8a451983fe0557698131eae80"><kbd><code>5782735</code></kbd></a> Fix popup sizing and test compatibility
  - Chromium can collapse browser-action popups when a viewport-relative width cap is applied during measurement, so the popup root now keeps its declared panel width while allowing wrapping.
  - 4 files (+43 / −5): `tools/`, `src/popup/`, `tests/`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/a87b830f9229d9c07c9e5cf4ee23b0bfc6a9305b"><kbd><code>a87b830</code></kbd></a> feat(report): relay health check, specific errors, retry, GitHub fallback, relay build flag; relay fixes
  - 25 files (+836 / −74): `tools/`, `src/report-page/`, `relay/`, `src/background.js`, `locales`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/4df0bab21aff04d556917ef9288919c58e63b2e4"><kbd><code>4df0bab</code></kbd></a> fix: quiet API attempt errors, session-checked login errors, page-check variants
  - 5 files (+597 / −432): `src/content/`, `tools/`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/ed40f44a83c49c6520fe5c3862b0ad994d96c234"><kbd><code>ed40f44</code></kbd></a> fix: one owner per download click; pin modal to clicked file; background dedupe
  - 4 files (+325 / −43): `tools/`, `src/background.js`, `src/content/`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/8cb94a871ff918cf6220f373dc7b89949f743db1"><kbd><code>8cb94a8</code></kbd></a> Dedupe downloads per file_id and stop double-binding the slow-download button
  - A re-rendered download card could lose its data-nxtk-slow-bound marker and get a second click listener, and an automatic start could race a manual click; both started the same browser download twice.
  - Adds src/selectors.js, a central selector/text registry with ordered fallbacks and non-English slow-download labels;
  - 5 files (+212 / −17): `src/content/`, `src/manifest.json`, `src/selectors.js`

### Docs

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/80ebbd71f7d7d0af16c87f6b1a27249994e21abf"><kbd><code>80ebbd7</code></kbd></a> Update README.md
  - 1 file (+0 / −7): `README.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/80f60ee68fa23c4426ce03427dd5b23b2b94614c"><kbd><code>80f60ee</code></kbd></a> docs(readme): SVG pill links under Download, richer details summaries
  - 7 files (+44 / −8): `docs/`, `README.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/fbdfa2a26ad66eab4ad21adc68a38721fd7521bc"><kbd><code>fbdfa2a</code></kbd></a> docs: restyle README and all Markdown docs in the MYLE style (#21) (<a href="https://github.com/thomasthanos/nexusmods-bypass/pull/21"><kbd>#21</kbd></a>)
  - docs: restyle README and all Markdown docs in the MYLE style with shared SVG assets
  - docs: leaner README header and text, text-link nav in docs, CHANGELOG rewritten by date from the full history
  - 24 files (+546 / −1254): `docs/`, `CHANGELOG.md`, `CONTRIBUTING.md`, `PRIVACY.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/9224b37330339dfde6b5b3e61b987b9f5d94bb66"><kbd><code>9224b37</code></kbd></a> revert: restore README before redesign and remove its SVG assets
  - 84 files (+96 / −1966): `.github/`, `README.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/3908a059ae07d9a08f0f200afcd817a4f0388794"><kbd><code>3908a05</code></kbd></a> docs: compact README visuals and group licences and support links
  - 1 file (+18 / −19): `README.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/3f1fa859de9cf1de8a87bda852ef67580cfb0cf8"><kbd><code>3f1fa85</code></kbd></a> docs: add animated glass README and expose both licence scopes and support links
  - 65 files (+1487 / −16): `.github/`, `README.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/84bb5d7a042d5c23f200bb20e086db7e845dcbab"><kbd><code>84bb5d7</code></kbd></a> docs: add animated SVG README navigation, release cards and footer
  - 20 files (+331 / −9): `.github/`, `README.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/7711b6c0abf5a72afa474631eb957f46a92cc8d9"><kbd><code>7711b6c</code></kbd></a> docs: redesign README for 3.0.0 with clear installation and support guides
  - 1 file (+177 / −99): `README.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/92bd618f2a0b38bc287d907ee47e31740a7a8b26"><kbd><code>92bd618</code></kbd></a> docs: polish 3.0.0 release with SVG banner and collapsible sections
  - 2 files (+110 / −7): `.github/`, `internal/`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/b5906a95b7a996caa052df7eecd68bd07fafb3dc"><kbd><code>b5906a9</code></kbd></a> Fix API fallback limits and stale viewer cache; prepare 2.10.1 release — version → **2.10.1**
  - Count router requests in the shared limiter and honour router 429s. Share cache initialization, invalidate viewer state after successful actions, preserve unknown update policies, and distinguish failed file lookups from empty lis…
  - 11 files (+270 / −31): `.github/`, `src/content/`, `tools/`, `CHANGELOG.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/04ad47aa1bf81a06be08dd232c10bce769d2fc1c"><kbd><code>04ad47a</code></kbd></a> Release 2.10.0: changelog, docs status, README and privacy
  - 4 files (+33 / −1): `CHANGELOG.md`, `PRIVACY.md`, `README.md`, `docs/`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/91bdeee21bad806495d94d978915ac44a71c2a6c"><kbd><code>91bdeee</code></kbd></a> docs: Nexus site map and official API study with migration plan
  - 1 file (+205 / −0): `docs/`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/b39bb18974c5d9fcca38f824b0f5b2b171ccbb05"><kbd><code>b39bb18</code></kbd></a> Release 2.9.0: version bump, changelog, privacy and README for reports and relay — version → **2.9.0**
  - 8 files (+31 / −10): `tools/`, `CHANGELOG.md`, `PRIVACY.md`, `README.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/90a89399fea4b6151925fcac1078e1cf9dbcfc6e"><kbd><code>90a8939</code></kbd></a> README: drop unverified ToS link
  - 1 file (+1 / −1): `README.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/3b98b1e5ab37bbb15f6712e0dee62cb331605213"><kbd><code>3b98b1e</code></kbd></a> Release 2.8.0: changelog, version bump and README ToS disclaimer — version → **2.8.0**
  - 3 files (+44 / −1): `CHANGELOG.md`, `README.md`, `src/manifest.json`

### Merged

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/0de791a95e99fd84c8ca2318342abadce9a68543"><kbd><code>0de791a</code></kbd></a> Merge pull request #16 from thomasthanos/fix/live-test-2.10.1 (<a href="https://github.com/thomasthanos/nexusmods-bypass/pull/16"><kbd>#16</kbd></a>)
  - 2.10.2: live-test fixes (duplicate downloads, false errors), large-run confirm, report sending, UI polish
  - 40 files (+2176 / −558): `tools/`, `src/content/`, `src/report-page/`, `relay/`, `locales`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/e808141a8c8cf337517817be30af461ef9130556"><kbd><code>e808141</code></kbd></a> Merge pull request #13: robustness, responsive UI and diagnostics (<a href="https://github.com/thomasthanos/nexusmods-bypass/pull/13"><kbd>#13</kbd></a>) — version → **2.9.0**
  - Robustness fixes and review follow-ups (2.8.0)
  - 68 files (+8187 / −80): `tools/`, `src/content/`, `relay/`, `.github/`, `locales`

## 2026-10-04

**Versions / tags:** **2.7.4**

### Changed

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/c6e75638b443d13bd45b4e74cb21cca0e3e24680"><kbd><code>c6e7563</code></kbd></a> Release 2.7.4 — version → **2.7.4**
  - Smallest files first, removed mods skipped without stopping the run, a lone Cloudflare answer skipped, and the Nexus page and API check. Bump to 2.7.4: manifest, changelog, banner and spec badges, store notes.
  - 5 files (+10 / −8): `.github/`, `CHANGELOG.md`, `internal/`, `src/manifest.json`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/7f293148a3fa924046bcfdb6c6e22b146ae2ce55"><kbd><code>7f29314</code></kbd></a> Name a skipped file's reason without the error advice
  - Run end to end in Chromium, a skipped mod logged as "Skipped: Medium (This mod has been hidden or removed. The mod is no longer available on Nexus Mods.
  - 2 files (+9 / −5): `src/content/`, `tools/`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/672e030a0794fc3f5144b5af864acd0c6094fbd2"><kbd><code>672e030</code></kbd></a> Check Nexus pages for what the extension relies on, and name API changes
  - A Nexus redesign showed only as a feature quietly doing nothing: the deck not mounting when findCollectionHost found no spot, the game id coming back empty, a file page with no download control.
  - content/page-check.js runs on mod, file and collection pages after the page settles, and again before calling anything missing.
  - 25 files (+750 / −8): `src/content/`, `tools/`, `CHANGELOG.md`, `src/manifest.json`, `locales`

### Merged

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/80c9beba6f5f9a986f1c8e254818f443e6afb631"><kbd><code>80c9beb</code></kbd></a> Merge pull request #11 from torkelicious/main (<a href="https://github.com/thomasthanos/nexusmods-bypass/pull/11"><kbd>#11</kbd></a>)
  - improvements to how game IDs are detected and how requirements tab links are intercepted
  - 1 file (+63 / −38): `src/content/`

## 2026-09-30

### Added

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/843ea8c6a1d21553774b4e5dd0362226bb071573"><kbd><code>843ea8c</code></kbd></a> [game-id] support
  - both [data-game-id] and [game-id] are valid depending on context, they must both be scanned for
  - 1 file (+50 / −30): `src/content/`

### Changed

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/20bcdcfaeabb78b9459e0917f6ae757ecee4f256"><kbd><code>20bcdcf</code></kbd></a> #action-vortex detetction
  - 1 file (+1 / −1): `src/content/`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/11b207b70ce0f6bb792c84c41b05c67a6e35f0b3"><kbd><code>11b207b</code></kbd></a> requirements via composedpath
  - works better through shadow dom , and will ignore already handled events.
  - 1 file (+12 / −7): `src/content/`

### Fixed

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/95e5351cb9370e090c55860f2a719f6b7ef63abe"><kbd><code>95e5351</code></kbd></a> Skip removed mods, survive a lone Cloudflare answer, download smallest first
  - A collection run treated a single Cloudflare answer as a site-wide block and stopped, and a removed mod got a pointless second attempt and was reported as a failure.
  - shared.js holds the queue policy both queues use: queueSkipReason names a gone mod (mod_unavailable, file_not_found, moderation_hold) as a skip, and a Cloudflare answer as one while fewer than CLOUDFLARE_SKIP_LIMIT (3) came in a r…
  - 21 files (+974 / −13): `src/content/`, `tools/`, `CHANGELOG.md`, `README.md`, `locales`

## 2026-09-29

**Versions / tags:** tag `2.7.3` · **2.7.3**

### Fixed

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/645aa9201a8dcf125c98ee6285825cc23bfe1612"><kbd><code>645aa92</code></kbd></a> Ignore Cloudflare's passive bot check and release 2.7.3 — version → **2.7.3**
  - Cloudflare adds /cdn-cgi/challenge-platform/scripts/jsd/main.js to ordinary pages as a passive bot check.
  - response-classifier.js only takes a challenge's own challenge-platform/h/&lt;v&gt;/orchestrate/ path as a marker; the Cf-Mitigated header, _cf_chl_opt and the other markers are unchanged.
  - 10 files (+56 / −13): `.github/`, `tools/`, `CHANGELOG.md`, `README.md`

### Docs

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/03d6b490815745bb4d6a72ad2ddd09554b79835a"><kbd><code>03d6b49</code></kbd></a> Make README and animated SVGs more compact — tagged `2.7.3`
  - 4 files (+168 / −314): `.github/`, `README.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/0b036b3d04f83f67001862ee1ea9b58dae813131"><kbd><code>0b036b3</code></kbd></a> Redesign README with animated SVG hero and source map
  - 5 files (+463 / −344): `.github/`, `README.md`

## 2026-09-27

**Versions / tags:** tag `2.7.2` · **2.7.2**

### Changed

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/1bd1a222e583d110038ea513a63ee7ad5810f1bf"><kbd><code>1bd1a22</code></kbd></a> Read Vortex links on older Chromium and release 2.7.2 — version → **2.7.2**, tagged `2.7.2`
  - Chromium before 130 parsed a URL of a scheme it did not know as an opaque path: nxm://game/mods/1/files/2 had an empty hostname and the pathname //game/mods/1/files/2.
  - download-url-parser.js splits an nxm:// link by hand instead of through URL. The authority must be a bare game domain, which also rules out credentials and a port; the path, key, expiry and user checks are unchanged.
  - 25 files (+163 / −45): `tools/`, `.github/`, `CHANGELOG.md`, `README.md`, `locales`

## 2026-09-17

**Versions / tags:** **2.7.1**

### Fixed

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/a9e104a80a7dc757c6937cad135128d660ca547c"><kbd><code>a9e104a</code></kbd></a> Recognise removed-mod notices and release 2.7.1 — version → **2.7.1**
  - Nexus serves a removed, hidden, unpublished or missing mod as a single site notice where the mod page was.
  - response-classifier.js reads the notice title from its markup (Removed by author, Removed by staff, Hidden mod, Not published, Not found) and returns mod_unavailable.
  - 25 files (+260 / −31): `tools/`, `.github/`, `src/content/`, `CHANGELOG.md`, `locales`

## 2026-09-14

**Versions / tags:** **2.7.0**

### Fixed

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/8f4ee29ddc9009d4d2bed2c7e8149cb7ce6d63af"><kbd><code>8f4ee29</code></kbd></a> Fix Wabbajack deck placement and release 2.7.0 — version → **2.7.0**
  - This release fixes imported Wabbajack modlists replacing a collection deck and leaving the page in a broken state by mounting the deck once, restoring the collection deck correctly on close, and keeping it in the content column wh…
  - 12 files (+132 / −40): `src/content/`, `.github/`, `tools/`, `CHANGELOG.md`

### Docs

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/6829a96cbf6e33cadb3def4db2eb80f44062e913"><kbd><code>6829a96</code></kbd></a> Refresh store listing and app descriptions
  - This update aligns the extension copy with the current download workflow: auto-starting Nexus Mods downloads, queueing full collections to Vortex or the browser, and skipping files already present.
  - 15 files (+26 / −44): `.gitignore`, `internal/`, `locales`

## 2026-09-13

### Added

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/0ba1fcd9790a1d8c5816c1989c63cd7d42eb129e"><kbd><code>0ba1fcd</code></kbd></a> Add release gate, worker refactor & tests
  - Add CI release-gate workflow and a build script; centralise shared logic and tighten worker/page interactions.
  - 27 files (+898 / −1024): `src/content/`, `src/popup/`, `.github/`, `.gitignore`, `locales`

### Changed

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/b783a49d9c04ee12b9978c79cafd6a8aace1a9fd"><kbd><code>b783a49</code></kbd></a> Load page features on demand and drop downloads.ui
  - The collection deck, settings dialog, Wabbajack importer and bug report builder are bundles the worker injects with chrome.scripting when a page first needs them, so every Nexus page loads 174 KB of script instead of 368 KB.
  - 20 files (+3249 / −2724): `src/content/`, `tools/`, `CHANGELOG.md`, `PRIVACY.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/0387ab55d10012f13a89520130980bd3ce44bce4"><kbd><code>0387ab5</code></kbd></a> Share one download-link parser and track the release tools
  - Move link parsing out of nnw.js into src/download-url-parser.js, original code under the main licence, loaded by the content scripts and the worker.
  - 23 files (+5635 / −340): `tools/`, `src/content/`, `.gitignore`, `CHANGELOG.md`

## 2026-09-12

### Docs

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/d90fc0380e1f44be002a47875de285977abe57dc"><kbd><code>d90fc03</code></kbd></a> Update README SVG version to 2.6.4
  - 3 files (+3 / −3): `.github/`, `README.md`

## 2026-09-11

**Versions / tags:** tag `2.6.4` · **2.6.4**

### Changed

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/642ffe59170dcacb8e8d491ed15390418466ef39"><kbd><code>642ffe5</code></kbd></a> Remove development tools from repository — tagged `2.6.4`
  - Keep the local test and packaging utilities ignored while removing them from the published source tree.
  - 9 files (+2 / −4939): `tools/`, `.gitignore`

### Fixed

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/c9b869e6921111bc0e13a15e9d74a7246117b3db"><kbd><code>c9b869e</code></kbd></a> Fix Firefox duplicate collection downloads — version → **2.6.4**
  - Serialize terminal download handling, retire exact browser download IDs before retrying, and guard queue state transitions against Stop/Restart races.
  - 30 files (+6481 / −253): `tools/`, `src/content/`, `.gitignore`, `CHANGELOG.md`, `locales`

## 2026-09-07

**Versions / tags:** **2.6.2**

### Fixed

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/cc1f46951f525b1c7f5a48324eac997caa00108d"><kbd><code>cc1f469</code></kbd></a> Fix download validation and history — version → **2.6.2**
  - This release fixes several NDC download issues: transfers are validated against the server Content-Length instead of Nexus's often-wrong listing, selected downloads and collection updates now record history so Skip Downloaded stop…
  - 6 files (+122 / −34): `.github/`, `CHANGELOG.md`, `README.md`, `src/background.js`

## 2026-09-06

**Versions / tags:** **2.6.1**

### Added

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/dabba8bee3228d86c76b030262fceb15cffd539a"><kbd><code>dabba8b</code></kbd></a> Add queue ETA, improve Wabbajack import & rating
  - Measure and show a remaining-time ETA for queue runs (measured from finished files). Add UI/CSS for ETA and a decorated rating prompt; rating link now chosen by extension listing id (getStoreListing) rather than user agent.
  - 24 files (+536 / −45): `src/content/`, `src/popup/`, `CHANGELOG.md`, `README.md`, `locales`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/b29a797647e30e2b74d5d5a6888000d94863a043"><kbd><code>b29a797</code></kbd></a> Remove DebugLogs setting and add activity trail
  - Remove the DebugLogs UI option and its translations, and replace noisy verbose logging with a small recorded activity trail included in bug reports.
  - 17 files (+81 / −107): `src/content/`, `CHANGELOG.md`, `src/shared.js`, `locales`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/d7c776f19ff0f5f422c2c1b7771ad66ec4bec43b"><kbd><code>d7c776f</code></kbd></a> Add review prompt, improve NDC handling & UI
  - Introduce a one‑time review prompt in the deck (shown after ≥5 finished files) with store‑specific review URLs and storage helpers (wasRatingPrompted/markRatingPrompted). Update onboarding, popup and many locale strings;
  - 26 files (+712 / −354): `src/content/`, `src/onboarding/`, `.github/`, `CHANGELOG.md`, `locales`

### Changed

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/a3e0baf9ece0754b60219164f36957b79ec5748f"><kbd><code>a3e0baf</code></kbd></a> Make rating prompts milestone-based
  - Replace the old one-time rating prompt with a milestone-driven flow. Add persistent rating state (RATING_STATE_KEY) and milestones ([25,120,500,1500]) with a 21-day gap.
  - 22 files (+351 / −192): `src/content/`, `src/popup/`, `CHANGELOG.md`, `README.md`, `locales`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/6ae045cdbd960e1fdac37bfede871c2a9a4c8599"><kbd><code>6ae045c</code></kbd></a> patch
  - 2 files (+18 / −0): `CHANGELOG.md`, `src/content/`

### Fixed

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/2f2c7e0c897d35d4b60cfbf080a771b7291849bf"><kbd><code>2f2c7e0</code></kbd></a> Wabbajack import, error-reporting and UI fixes
  - Enhance Wabbajack import, diagnostics and UI behavior.
  - Key changes: - Wabbajack importer: parse only the Archives array (much lower memory), raised modlist limit to 256MiB, added archive-size safeguards and downloader labels; improved error handling.
  - 24 files (+1087 / −178): `src/content/`, `.github/`, `CHANGELOG.md`, `README.md`, `locales`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/4bb95ac99826c56d9bfc805d11caea632644dad8"><kbd><code>4bb95ac</code></kbd></a> Deeper Download Fallbacks for Legacy URLs (fix for issue #3)
  - 1 file (+69 / −12): `src/content/`

### Docs

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/4c3cdd254f435429c99d379c9f84853d88d47435"><kbd><code>4c3cdd2</code></kbd></a> Release 2.6.1 — update manifest, docs & privacy — version → **2.6.1**
  - Bump extension version to 2.6.1 and mark the release in CHANGELOG. Clarify ad-timer cookie behavior and collection-run requirements, add a short in-memory action list and expand the bug-reporter description in PRIVACY.md.
  - 5 files (+42 / −22): `CHANGELOG.md`, `PRIVACY.md`, `README.md`, `internal/`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/5279ed17fcd40314f4d98472bd88e75ecee787d4"><kbd><code>5279ed1</code></kbd></a> Refresh contributors cache

## 2026-09-05

### Added

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/560c8bf09454348c4050d4408e16e3b165b9a75f"><kbd><code>560c8bf</code></kbd></a> Implement DeepSeek architectural review recommendations
  - 1. Add 5-minute periodic reconcile alarm to resume stuck jobs
  - 2. Add memory cleanup for stale pending terminal downloads (1 hour TTL)
  - 2 files (+19 / −3): `src/background.js`, `src/content/`

### Changed

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/de10710ac64a89a1fc3094f2d242943a39048a37"><kbd><code>de10710</code></kbd></a> Optimize background resilience: implement dead-man's switch for reconcile alarm
  - This eliminates idle CPU usage. The 5-minute alarm is now pushed forward dynamically during active downloads. If the queue is completely idle, the alarm is completely cleared.
  - 1 file (+20 / −3): `src/background.js`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/4420858ae0cd6ba3996188a434f03be959f83287"><kbd><code>4420858</code></kbd></a> Harden download URL parser: scope to fileId, segregate NMM/browser flows, reject ambiguous matches
  - The download-URL parser now threads the requested fileId through every extraction
  - strategy (JSON traversal, embedded attributes, bare CDN scanning) so that multi-file
  - 3 files (+289 / −130): `src/content/`, `CHANGELOG.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/e332ef402152b262b062af360ea1434c20c60b6e"><kbd><code>e332ef4</code></kbd></a> Refactor Wabbajack modlist importing
  - 8 files (+610 / −351): `src/content/`, `CHANGELOG.md`, `src/background.js`, `src/manifest.json`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/d65eb5f987b5d1272a8def25cffc03374acb51c7"><kbd><code>d65eb5f</code></kbd></a> notes
  - 9 files (+17 / −2): `src/content/`, `src/background.js`, `src/shared.js`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/0bbe1d29e74840ccf198bcbde6bc392c8fcd64c1"><kbd><code>0bbe1d2</code></kbd></a> Refine retry logic and remove debug clutter
  - This change removes a large amount of explanatory inline comments that were no longer useful, while keeping the actual behavior intact.
  - 15 files (+3 / −256): `src/content/`, `src/popup/`, `src/onboarding/`, `.gitignore`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/83187e0e152f65e1c24f8d4d063f69b92745f14f"><kbd><code>83187e0</code></kbd></a> patch
  - 6 files (+3 / −998): `tools/`, `.gitignore`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/d096a6a1b5e8aa800f2511de79da76f79ad99582"><kbd><code>d096a6a</code></kbd></a> Updated Extension Internals and Localization
  - ## Changelog
  - ### Localization - Updated translations across multiple languages (de, el, en, es, fr, it, ja, ko, pl, pt_BR, ru, tr, zh_CN) to improve accuracy and add missing strings.
  - 16 files (+15990 / −15980): `src/content/`, `src/background.js`, `locales`

### Docs

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/613d655b510eabfa82293a1e64755765f8e5ee61"><kbd><code>613d655</code></kbd></a> Refresh repository cache
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/c70fe3362d8ff03a455a8015c5ad86cd0671a90f"><kbd><code>c70fe33</code></kbd></a> Add GPL-3.0-or-later license for nnw.js
  - Mark src/content/nnw.js as GPL-3.0-or-later and include the full GPLv3 text (src/LICENSE-GPL-3.0-or-later.txt). Update nnw.js header with SPDX and upstream attribution (Nexus No Wait ++).
  - 7 files (+742 / −19): `CONTRIBUTING.md`, `LICENSE`, `README.md`, `THIRD-PARTY-NOTICES.md`

## 2026-08-30

**Versions / tags:** **2.6.0**

### Added

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/e5adc3708833909dfc3f1144251635d9dc80d313"><kbd><code>e5adc37</code></kbd></a> Give the Wabbajack import its own info dialog
  - Matches the info button that already sits beside "Import downloaded mods", so the two imports in the Actions row read the same way.
  - The dialog announces itself as a dialog, takes focus on open and restores it on close, which the older info dialog it is modelled on does not yet do. It is registered with the deck-bound modals so teardown settles it.
  - 14 files (+265 / −1): `src/content/`, `locales`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/11c8961de88ae13a33dc39e19bce16ea1395ced4"><kbd><code>11c8961</code></kbd></a> Offer the Wabbajack import from the collection deck as well
  - The settings dialog reaches every Nexus page, but when a collection deck is already open that is where the user is looking, and its Actions row is where the other import lives.
  - NDC carries the flag, set on both init paths and refreshed by applySettings, so the deck renders against it rather than reading storage while it builds.
  - 3 files (+15 / −3): `src/content/`, `CHANGELOG.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/8fb8948db22c58d51c7aa592a81b9ed6be7c3831"><kbd><code>8fb8948</code></kbd></a> Add the Wabbajack import UI behind a beta switch, off by default
  - Turning on "Wabbajack modlist import (beta)" in the page settings adds an Import Wabbajack modlist button to that dialog.
  - Picking a file parses it, reports how many of its archives were queued and how many were left out, and mounts the normal collection deck with the result.
  - 18 files (+360 / −2): `src/content/`, `CHANGELOG.md`, `src/background.js`, `src/shared.js`, `locales`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/4aa398a80c91f144dabf1f51c44d09cc00806d69"><kbd><code>4aa398a</code></kbd></a> Add a dependency-free .wabbajack modlist reader
  - Foundation for importing a Wabbajack modlist as a download queue. No UI yet — this is the parsing layer plus its tests.
  - The userscript this comes from pulls zip.js from a CDN, which Manifest V3 blocks outright, so the ZIP reading is ours: end-of-central-directory scan, ZIP64 for the multi-gigabyte archives real modlists produce, central directory w…
  - 4 files (+518 / −0): `tools/`, `src/content/`, `src/manifest.json`

### Changed

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/186d148d0505887650c8109b3c9e0397d298f424"><kbd><code>186d148</code></kbd></a> Remove unused folder
  - 2 files (+0 / −2050): `you need to add this (gitgnore this folder)/`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/20614f9b28be2069c9f8950a0e979308840cb463"><kbd><code>20614f9</code></kbd></a> Update manifest.json — version → **2.6.0**
  - 1 file (+2 / −2): `src/manifest.json`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/30c83209ce201ced36251691b3db3aa108a6eb90"><kbd><code>30c8320</code></kbd></a> Name every skipped archive, guard the import, and see Cloudflare in the worker
  - A feature-by-feature audit of the userscript against the port turned up 133 capabilities: 76 ported, 31 already covered by the extension, 5 deliberately excluded, and 18 genuinely missing. These are the ones worth fixing now.
  - The worst was self-inflicted. wabbajack.js records a reason for every archive it cannot queue, and the info dialog promised those entries are named - but the summary printed only a count, so a user importing a list with thirty non…
  - 17 files (+148 / −36): `CHANGELOG.md`, `src/background.js`, `src/content/`, `tools/`, `locales`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/f23619852e3cf2aa4aa793b802b66dd9cc16d898"><kbd><code>f236198</code></kbd></a> update
  - 14 files (+40 / −39): `.gitignore`, `locales`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/523e819b93c0774043ab2e10fa78deb199b35e3a"><kbd><code>523e819</code></kbd></a> Skip the Nexus ad timer, and map a modlist onto the existing queue
  - Ad timer: Nexus decides whether a download's ad countdown has elapsed from a first-party "ab" cookie shaped &lt;group&gt;|&lt;unix seconds&gt;.
  - The cookie is first-party, expires by itself after five minutes and is never read back. PRIVACY.md said the extension makes only the requests the browser would make on its own;
  - 19 files (+172 / −63): `src/content/`, `PRIVACY.md`, `tools/`, `locales`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/7b7959cd830e5f031658ad1d0c62ea52f7cb7e09"><kbd><code>7b7959c</code></kbd></a> Harden the collection queue, cut steady-state cost, close a11y and i18n gaps
  - Queue and worker state: - Job state was persisted by writing a whole job object back, but callers held that snapshot across several awaits.
  - Manual downloads: - The capture-phase click interceptor cancelled Nexus's own Manual and Slow download buttons and substituted its own resolution.
  - 31 files (+773 / −208): `src/content/`, `src/popup/`, `tools/`, `.gitignore`, `locales`

### Fixed

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/b17379d802a063d9abf574a8e7daec3647b3541b"><kbd><code>b17379d</code></kbd></a> resolve stuck manual downloads and missing Vortex imports in collections
  - fix(downloads): resolve click interceptor locks and manual import issues for collections
  - Release failed downloads back to native Nexus handlers on specific resolution errors (no_download_url, no_nmm_link, unsafe_download_url) - Bypass click interception when modifier keys (Ctrl, Shift, Alt) or middle-click are used -…
  - 28 files (+2462 / −154): `src/content/`, `tools/`, `you need to add this (gitgnore this folder)/`, `CHANGELOG.md`, `locales`

### Docs

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/9ef54df23986f7cd1665f1e3d8bd172d67511907"><kbd><code>9ef54df</code></kbd></a> Bump cache for text position fix
  - 1 file (+1 / −1): `README.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/74ae5512120a8a8ff6b5a78aab50ec63f1b66cf0"><kbd><code>74ae551</code></kbd></a> Adjust text positioning in spec-nexus-v2.svg
  - 1 file (+2 / −2): `.github/`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/79d5610c740573c995b2c711a659bffc32dce544"><kbd><code>79d5610</code></kbd></a> Bust cache for spec-nexus-v2.svg
  - 1 file (+1 / −1): `README.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/584d5e55811dafef4c489b64357aa1592335029c"><kbd><code>584d5e5</code></kbd></a> Fix 2.4.2 to 2.6.0 in spec-nexus-v2.svg
  - 1 file (+1 / −1): `.github/`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/9bb904ecae7d89ebab037351444f23444a96c11e"><kbd><code>9bb904e</code></kbd></a> Rename SVGs to force github cache invalidation
  - 3 files (+2 / −2): `.github/`, `README.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/702cd0e46424c7548b343d237a93053f5c9eb2f1"><kbd><code>702cd0e</code></kbd></a> Bust camo cache for spec-nexus.svg again
  - 1 file (+224 / −224): `README.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/3cbc183066bb1f37d94d78df58998faa409b10c8"><kbd><code>3cbc183</code></kbd></a> Update spec-nexus.svg lines count to 12.8k
  - 1 file (+2 / −2): `.github/`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/de9c125686b0d5a4e00fd2c44faf81c58698d822"><kbd><code>de9c125</code></kbd></a> Update spec-nexus.svg to 2.6.0
  - 1 file (+1 / −0): `.github/`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/4c58a9ac53d0860224040958a597e936bf84169b"><kbd><code>4c58a9a</code></kbd></a> Bust camo cache for SVG assets
  - 1 file (+2 / −2): `README.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/428a7ef8d17b0be6c20ad0133e33d65e67cb807a"><kbd><code>428a7ef</code></kbd></a> Update version to v2.6.0 in banner
  - 1 file (+1 / −1): `.github/`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/955481d985c2aa4e1fe93911e9ea8fc63934a1db"><kbd><code>955481d</code></kbd></a> Update README.md with Wabbajack modlist import feature
  - 1 file (+2 / −1): `README.md`

## 2026-08-28

**Versions / tags:** tag `2.5.2` · **2.5.2** · **2.5.1**

### Changed

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/03118e0eb5c9d05e9a9c41190951fff77d456968"><kbd><code>03118e0</code></kbd></a> patch
  - 3 files (+11 / −9): `.github/`, `README.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/be104911137ebb1100f577e861435e6303fa788d"><kbd><code>be10491</code></kbd></a> patch
  - 5 files (+74 / −4): `.github/`, `README.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/d128a0c5af065dfde862b7caa8de417d89d23346"><kbd><code>d128a0c</code></kbd></a> patch
  - 4 files (+66 / −11): `.github/`, `README.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/1227314587a0a2fcd09c381b0405b00a1d3c5583"><kbd><code>1227314</code></kbd></a> patch
  - 2 files (+13 / −2): `.gitignore`, `README.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/eaece6ee510c048c20c0f88ece5a2c68562569f4"><kbd><code>eaece6e</code></kbd></a> Release v2.5.2 — Popup and page settings redesign — version → **2.5.2**
  - 2 files (+3 / −1): `CHANGELOG.md`, `src/manifest.json`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/4179e47f8996418ccb307efb118c50c719ef25ae"><kbd><code>4179e47</code></kbd></a> Redesign popup and page settings layout
  - Popup: one stable height across both tabs (Controls and Help & Bugs differed by ~170px, so the window jumped on every switch), 380px wide, version moved into a header pill, sliding tab indicator, and the Help tab shows the three s…
  - Page settings: two proportioned columns instead of grid areas with a row span, which had stretched Language, Files & Pacing and Advanced past their content and left the dead space inside those cards.
  - 7 files (+441 / −284): `src/popup/`, `src/content/`, `CHANGELOG.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/4f4f3361a0ec97688b735d75fcafff2cceea9ab2"><kbd><code>4f4f336</code></kbd></a> Update .gitignore
  - 1 file (+1 / −0): `.gitignore`

### Fixed

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/e807883198f9fc983069782cbb7bd7ae8bcc2b1d"><kbd><code>e807883</code></kbd></a> Fix Vortex preflight and compact settings UI — version → **2.5.1**
  - This update tightens the Vortex download flow by confirming the app is running before collection links are sent, honoring browser fallback choice, and showing explicit 'Sent to Vortex' status instead of claiming a file downloaded.…
  - 10 files (+426 / −20): `src/content/`, `src/popup/`, `tools/`, `CHANGELOG.md`

### Docs

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/dc5a224d758fdfeab45a576233681cd30da314ca"><kbd><code>dc5a224</code></kbd></a> Update README.md
  - 1 file (+3 / −3): `README.md`

### Merged

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/dc24d7793632ad20b69fda2aa704a414e6c8b58a"><kbd><code>dc24d77</code></kbd></a> Merge branch 'main' of https://github.com/thomasthanos/nexusmods-bypass — tagged `2.5.2`
  - 1 file (+1 / −0): `.gitignore`

## 2026-08-27

**Versions / tags:** tag `v2.5.0` · **2.5.0** · **2.4.5**

### Changed

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/c7f70f063591920a7d7c488297c48ebda7f0caa3"><kbd><code>c7f70f0</code></kbd></a> Release v2.5.0 — Tabbed popup UX & donation options — tagged `v2.5.0`
  - 2 files (+8 / −1): `CHANGELOG.md`, `src/popup/`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/21f3b723f03b24d99385662f5bf47967ab468e1d"><kbd><code>21f3b72</code></kbd></a> patch
  - 13 files (+156 / −195): `locales`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/a8f6f8f2f1cd719f81532c6951f6baaeaafe1418"><kbd><code>a8f6f8f</code></kbd></a> Update manifest.json — version → **2.5.0**
  - 1 file (+8 / −4): `src/manifest.json`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/eff7731719dfb2c3048caed7b63a3ff5ac381868"><kbd><code>eff7731</code></kbd></a> Refresh onboarding and popup UX
  - This commit modernizes the onboarding page with a richer hero layout, SVG iconography, responsive scaling, and stronger visual polish.
  - 5 files (+633 / −189): `src/popup/`, `src/onboarding/`

### Fixed

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/d0856ad0f65c8b75d25f01c275b723eb49d0a1c0"><kbd><code>d0856ad</code></kbd></a> Release 2.4.5 — Cloudflare fallback & fixes — version → **2.4.5**
  - Bump version to 2.4.5 and add Cloudflare fallback UX and controls. Introduces a CloudflareFallback setting, watchdog/deadline for native fallback, activity tracking (setActivity/describeActivity), and richer session info in bug re…
  - 28 files (+1343 / −90): `src/content/`, `src/popup/`, `CHANGELOG.md`, `README.md`, `locales`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/1cd42ca46a46884b92eee2f9d978727bdc85ffe3"><kbd><code>1cd42ca</code></kbd></a> Handle Cloudflare fallback and close-tab races
  - When Cloudflare challenges a hidden download request, the flow now falls back to Nexus's native download control or opens the file page for verification instead of retrying a request that cannot complete the challenge.
  - 3 files (+323 / −11): `src/content/`, `CHANGELOG.md`

### Docs

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/3c18558dc6126668d477dde216e6b56c447df728"><kbd><code>3c18558</code></kbd></a> docs: Add official extension store links
  - 1 file (+3 / −3): `README.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/a5065df72507e1eb25b138e92116e628c92f3c5e"><kbd><code>a5065df</code></kbd></a> docs: Emphasize official store installation and hide manual methods
  - 1 file (+15 / −9): `README.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/c465955742760c1134f2c63eb10a765a8c4b7cf4"><kbd><code>c465955</code></kbd></a> docs: Update installation guide to use GitHub Releases
  - 1 file (+11 / −14): `README.md`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/c2e42858959d1186e80f70d489e8f99a70f418ea"><kbd><code>c2e4285</code></kbd></a> Add SECURITY.md
  - 1 file (+24 / −0): `SECURITY.md`

## 2026-08-24

**Versions / tags:** **2.4.4**

### Added

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/cf0a3c985da0e60c707487bede52d9d5b8d4946f"><kbd><code>cf0a3c9</code></kbd></a> Restructure repo, add Firefox build & bump v2.4.4 — version → **2.4.4**
  - Move extension sources into src/ and internal assets/docs into internal/; update .gitignore accordingly. Bump manifest version to 2.4.4 and update README/CHANGELOG with Firefox packaging and fixes.
  - 50 files (+258 / −1477): `nexus.mods.bypass/`, `.gitignore`

### Changed

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/2246c8667f7512e73027915b519f8fa0a4928d7d"><kbd><code>2246c86</code></kbd></a> refactor: make NexusMods Bypass a standalone repository
  - 258 files (+220 / −55292): `An1me_tracker/`, `.github/`, `{nexus.mods.bypass/`, `auto-liker-extension/`
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/727b706e1c13488d9e42c943bd781c4b14ffe771"><kbd><code>727b706</code></kbd></a> Restore store-assets to version control
  - e8911bd untracked nexus.mods.bypass/internal/store-assets on a misread request; promo was the intended target and has never been tracked at all. The nine listing assets and their .gitignore entry are back exactly as they were.
  - The LICENSE path corrections from that commit stand — they fixed references broken by the src//internal/ restructure and are unrelated to what is tracked.
  - 11 files (+53 / −6): `nexus.mods.bypass/`, `.gitignore`

### Docs

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/e8911bd69fb998da77ab65c3eca0c4f43d14e4e1"><kbd><code>e8911bd</code></kbd></a> Stop tracking store-assets; fix stale paths in LICENSE
  - The 3.3 MB of screenshots, promo tiles and marquee art under nexus.mods.bypass/internal/store-assets are listing artwork: no build step reads them, the packager's allowlist has never included them, and every clone was carrying the…
  - LICENSE section 3 still pointed at nexus.mods.bypass/icons/ and nexus.mods.bypass/store-assets/, both moved by the src//internal/ restructure in the previous commit.
  - 12 files (+10 / −56): `nexus.mods.bypass/`, `.gitignore`, `LICENSE`

## 2026-08-23

<details>
<summary><sub>4 commits for other extensions that shared the repository before the split (not part of NexusMods Bypass)</sub></summary>

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/fa07b1d5bbb283115c67f4d8e9699fdf5f6c81b6"><kbd><code>fa07b1d</code></kbd></a> patch
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/073792bc04fafdd2dcbd36a82ff240cde4bb9bba"><kbd><code>073792b</code></kbd></a> Add an1me gateway, auto-resume & metadata fixes
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/0c9fa81ab5b0d69675a3561c1d8105816249197e"><kbd><code>0c9fa81</code></kbd></a> Update manifest.json
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/edb0886748ee989f40888d4a4620eaabe9a0b19c"><kbd><code>edb0886</code></kbd></a> Auto-pick premium server variants

</details>

## 2026-08-22

<details>
<summary><sub>4 commits for other extensions that shared the repository before the split (not part of NexusMods Bypass)</sub></summary>

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/78016d6b6623ee889d11accfc10f41744ac788f3"><kbd><code>78016d6</code></kbd></a> Update manifest.json
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/6ac18ebb4ee1b9e4dc98d90b413239da7848803d"><kbd><code>6ac18eb</code></kbd></a> Add in-page bridge for an1me fetches
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/5f7089b392ad31dd72e79a165a0e3385d17f6611"><kbd><code>5f7089b</code></kbd></a> Revert "patch"
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/992dccbf523662527f1c46c128bd07b14bf52fda"><kbd><code>992dccb</code></kbd></a> patch

</details>

## 2026-08-17

<details>
<summary><sub>4 commits for other extensions that shared the repository before the split (not part of NexusMods Bypass)</sub></summary>

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/e54972ffc7bece82f526577da493a9ba07faaaf6"><kbd><code>e54972f</code></kbd></a> adblcoker
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/932010a461b38f421864cfb97a1874523272dcab"><kbd><code>932010a</code></kbd></a> patch
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/7efc1d56b6a50f2e5df26857519fa566aead9c77"><kbd><code>7efc1d5</code></kbd></a> Update manifest.json
- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/ad814ad461dcc1903aaf6232c4141810ba677d75"><kbd><code>ad814ad</code></kbd></a> patch

</details>

## 2026-08-16

<details>
<summary><sub>1 commit for other extensions that shared the repository before the split (not part of NexusMods Bypass)</sub></summary>

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/e8974d62c3be3ebb61677ea92d34928a9a081506"><kbd><code>e8974d6</code></kbd></a> Improve caching, UI, AniList episode placeholders

</details>

## 2026-08-10

**Versions / tags:** **2.4.3**

### Changed

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/f46b3d0cacce086c6b6f09f586c1f5db6282fb49"><kbd><code>f46b3d0</code></kbd></a> nexus.mods.bypass: v2.4.3 — remove HideDownloadBar — version → **2.4.3**
  - Bumps nexus.mods.bypass to 2.4.3 and removes the profile‑wide HideDownloadBar feature.
  - 28 files (+417 / −255): `nexus.mods.bypass/`, `.github/`, `.gitignore`, `PRIVACY.md`

## 2026-08-06

<details>
<summary><sub>1 commit for other extensions that shared the repository before the split (not part of NexusMods Bypass)</sub></summary>

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/0fb77e2f4d7c2965e711a1cfe80157ee583af577"><kbd><code>0fb77e2</code></kbd></a> Update .gitignore

</details>

## 2026-08-04

### Changed

- <a href="https://github.com/thomasthanos/nexusmods-bypass/commit/05b827a99196733d82f7f36bc23cb77a0e3541bf"><kbd><code>05b827a</code></kbd></a> patch
  - 283 files (+84861 / −0): `.github/`, `An1me_tracker/`, `nexus.mods.bypass/`, `auto-liker-extension/`

<img src="docs/assets/divider.svg" alt="" width="100%" />

<p align="center">
  <a href="https://github.com/thomasthanos"><img src="docs/assets/footer.svg?v=3.3.7" alt="Built with care by ThomasT. Not affiliated with, endorsed by, or connected to Nexus Mods." width="100%" /></a>
</p>
