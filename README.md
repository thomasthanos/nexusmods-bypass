<p align="center">
  <img src="docs/assets/hero.svg" alt="NexusMods Bypass: queue Nexus Mods collections, skip repetitive steps, and resume your queue" width="100%" />
</p>

<p align="center">
  <a href="https://github.com/thomasthanos/nexusmods-bypass/releases/latest" title="Latest stable release"><img alt="Latest release" height="24" src="https://img.shields.io/github/v/release/thomasthanos/nexusmods-bypass?display_name=tag&amp;style=flat&amp;label=release&amp;color=f0a24d&amp;labelColor=151c31&amp;logo=github&amp;logoColor=white" /></a>
  <a href="https://github.com/thomasthanos/nexusmods-bypass/releases" title="Total GitHub release asset downloads"><img alt="GitHub release downloads" height="24" src="https://img.shields.io/github/downloads/thomasthanos/nexusmods-bypass/total?style=flat&amp;label=downloads&amp;color=8b83ff&amp;labelColor=151c31&amp;logo=github&amp;logoColor=white" /></a>
  <a href="#manual-install" title="Supported browsers"><img alt="Chrome, Edge and Firefox — Manifest V3" height="24" src="https://img.shields.io/badge/Chrome%20%7C%20Edge%20%7C%20Firefox-MV3-45c8e6?style=flat&amp;labelColor=151c31" /></a>
  <a href="LICENSE" title="Read the source-available licence"><img alt="Licence: source-available" height="24" src="https://img.shields.io/badge/licence-source--available-f0b86e?style=flat&amp;labelColor=151c31" /></a>
</p>

<p align="center">
  <a href="https://github.com/thomasthanos/nexusmods-bypass/releases/latest"><img src="docs/assets/download.svg" alt="Download the latest release" width="380" /></a>
  <br /><br />
  <a href="https://chromewebstore.google.com/detail/nexusmods-bypass/chfghiknjhpcncpcjopglefnckckdlpj"><img src="docs/assets/pill-chrome.svg" alt="Chrome Web Store" height="28" /></a> <a href="https://addons.mozilla.org/en-US/firefox/addon/nexusmods-bypass/"><img src="docs/assets/pill-firefox.svg" alt="Firefox Add-ons" height="28" /></a> <a href="https://microsoftedge.microsoft.com/addons/detail/hcjpcnajmkanhodhpkoinodjbkeolgaa"><img src="docs/assets/pill-edge.svg" alt="Edge Add-ons" height="28" /></a> &nbsp;&nbsp; <a href="CHANGELOG.md"><img src="docs/assets/pill-changelog.svg" alt="Changelog" height="28" /></a> <a href="PRIVACY.md"><img src="docs/assets/pill-privacy.svg" alt="Privacy" height="28" /></a> <a href="#bugs"><img src="docs/assets/pill-bug.svg" alt="Report a bug" height="28" /></a>
</p>

<img src="docs/assets/divider.svg" alt="" width="100%" />

<p align="center">
  <img src="docs/assets/features.svg" alt="Fewer clicks, collection queue, resume, official Nexus API, Wabbajack (beta), safer Vortex handoff, reports and debug log, 13 languages" width="100%" />
</p>

<h3 align="center">NexusMods Bypass · Video Showcase</h3>

<p align="center">
  <sub>See how NexusMods Bypass simplifies downloads and collection queues.</sub>
</p>

https://github.com/user-attachments/assets/6803d806-376c-4f35-87ad-aab8d87935e2

<p align="center">
  <sub>Play the showcase directly in GitHub. If playback is unavailable in the mobile app, open this README in your browser.</sub>
</p>

<p align="center">
  <img src="docs/assets/install-steps.svg" alt="Download the ZIP, load it, sign in to Nexus Mods" width="100%" />
</p>

<a id="manual-install"></a>

<details>
<summary><strong>Manual install</strong> — Install from a ZIP</summary>

<blockquote>

#### Chrome, Edge, Brave, Opera

1. Download the latest `nexus.mods.bypass-<version>.zip` from the <a href="https://github.com/thomasthanos/nexusmods-bypass/releases/latest"><kbd>Releases page</kbd></a>.
2. Extract the `.zip` file into a new folder.
3. Open `chrome://extensions` (or `edge://extensions`).
4. Enable **Developer mode** in the top right.
5. Click **Load unpacked** and select the folder you just extracted.

</blockquote>

<blockquote>

#### Firefox 140 or newer

1. Download the latest `nexus.mods.bypass-<version>-firefox.zip` from the <a href="https://github.com/thomasthanos/nexusmods-bypass/releases/latest"><kbd>Releases page</kbd></a>.
2. Open `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on** and select the `.zip` file directly (no need to extract it).

**Temporary installation:** A temporary add-on is unloaded when Firefox closes. Installing it permanently requires downloading from the official AMO store.

</blockquote>
</details>

> In **Vortex mode**, keep Vortex running: the browser can confirm a link was sent, not that Vortex finished the download.

## Usage

On first install, the welcome page asks how you download, saves your answers and has a **Test Vortex** button. Sign in to Nexus Mods. On a mod's **Files** tab, download as usual. On a **collection**, pick Vortex or browser download in the collection panel and start the queue (keep the tab open). The toolbar popup has quick switches, **All settings** and **Help & Bugs**. A collection run ends with a summary (sent / skipped / failed, retry failed, copy list); the collection menu's **Download history** shows the last complete run, what was sent to Vortex, downloaded or is left, and sends the rest.

<img src="docs/assets/divider.svg" alt="" width="100%" />

## Reference

<details>
<summary><strong>Settings</strong> — Preferences and presets</summary>

Open them with **All settings** in the toolbar popup or the settings button on a Nexus page. Changes save by themselves, and a dot marks each setting that is not at its default.

- **Basics:** the presets *Vortex user*, *Browser downloads* and *Minimal* (a mix shows as *Custom*), start downloads automatically, skip requirement screens, hide ads and Premium panels, error popups.
- **Downloads:** buttons for older file versions.
  - **Browser downloads:** send links to JDownloader, the browser download folder, a pause between files. **Use collection name and revision as folder name** (off by default) saves Nexus collections in a folder such as `Collection Name (Rev 54)`, using the revision loaded for that run. It replaces the manual folder for collections while keeping its saved value; single mods, Vortex and Wabbajack keep their folders. Optional `.meta` files for Mod Organizer 2 stay beside each archive, so MO2 shows the mod's description and opens its Nexus page (off by default).
  - **Vortex:** close the extra tab after sending and how long to wait before that, check that Vortex opens (turn off for another mod manager that handles `nxm://` links), download speed shown in Vortex, pause between mods.
- **Collections & modlists:** Wabbajack import, hide the download popups, smallest files first, the collection's file version rules (off), endorse and track buttons (on).
- **Appearance & language:** open the Requirements section, always use English.
- **Privacy & reports:** automatic error reports and the private diagnostics dashboard (both off), report a bug, suggest an idea.
- **Advanced:** how long to wait for a download link (at least 15 seconds), the official Nexus API for collection, mod and file details (on, see <a href="docs/nexus-site-map.md"><kbd>docs/nexus-site-map.md</kbd></a>), open a page when Nexus asks for a browser check (on by default, also for collections; turning it off asks first).
</details>

<details>
<summary><strong>Privacy &amp; permissions</strong> — Local data and access</summary>

Settings, history and logs stay in local extension storage; no analytics or accounts. Reports are opt-in and show the exact redacted JSON first. Details: <a href="PRIVACY.md"><kbd>PRIVACY.md</kbd></a>.

| Permission | Used for |
|---|---|
| `storage` | Settings and local download history. |
| `downloads` | Starting and tracking browser downloads. |
| `downloads.ui` | Chrome/Edge only: hides the download bubble while a collection run is active (setting, on by default), restored when the run ends. |
| `scripting` | Injecting the extension's packaged UI on Nexus pages as needed. |
| `alarms` | Pacing the background queue. |
| `https://www.nexusmods.com/*` | The only site the extension operates on. |
</details>

<a id="bugs"></a>
<details>
<summary><strong>Bug reports &amp; debug log</strong> — Reports and diagnostics</summary>

- **Send bug report** (popup → Help & Bugs, or **Add details** on an error): describe it, review the redacted JSON, then send through the <a href="workers/relay/README.md"><kbd>relay</kbd></a>, save/copy it, or open a prefilled <a href="https://github.com/thomasthanos/nexusmods-bypass/issues/new/choose"><kbd>GitHub issue</kbd></a>.
- **Ideas and questions** (Help & Bugs → **Report on GitHub** → *Idea or suggestion* or *Question*, or **Suggest an idea** in the settings): open a new <a href="https://github.com/thomasthanos/nexusmods-bypass/discussions"><kbd>GitHub discussion</kbd></a> in *Ideas* or *Q&A*, where others can upvote and answer. Bug reports stay issues.
- **Debug log** (Help & Bugs → Debug log): recent problems in plain words with what to do about them, and an opt-in log of each step with filters, search, copy and export.
- **Automatic error reports**: off by default. A one-time, keyboard-accessible invitation on Nexus Mods after an update lets you opt in with one click, without another browser permission. New extension faults send minimal technical diagnostics; repeated faults are grouped, failed sends retry, and you can switch reporting off at any time.
</details>

<a name="troubleshooting"></a>
<a name="-troubleshooting"></a>
<details open>
<summary><strong>Quick fixes</strong> — Common download problems</summary>

<blockquote>

<details>
<summary><b>Downloads do not start</b></summary>

Sign in to Nexus Mods and turn on **Start downloads automatically** in the toolbar popup.
</details>

<details>
<summary><b>Vortex does not receive the file</b></summary>

Start Vortex first, and sign it in to the same Nexus account as this browser: Vortex refuses links made for another account. In Vortex, **Settings → Download → Handle Mod Manager Download buttons on nexusmods.com** must be on (on Linux, whichever mod manager registered for `nxm://` last receives the links). If Vortex stays in the background, look in its Downloads tab: the file may already be there.

If the browser asks whether to open the link, tick **Always allow** and then open it. Otherwise it asks again for every file, and a collection waits for each answer.
</details>

<details>
<summary><b>The collection queue pauses or runs slowly</b></summary>

Rate limits pause the queue temporarily; it resumes automatically. Keep the collection tab open and **Hide ads and Premium panels** enabled, so its ad-timer cookie stays current for the background queue.
</details>

<details>
<summary><b>Already downloaded files start again</b></summary>

Choose **Skip Downloaded** when the history dialog appears. Cleared history cannot identify files already on disk.
</details>

<details>
<summary><b>Files are saved in the wrong folder</b></summary>

**Browser download folder** (All settings → Downloads → Browser downloads) is a folder *inside* the browser's download location, such as `NexusMods`; a browser lets an extension save nowhere else, so a full path like `D:\mods` cannot go there. To save to `D:\mods`, choose it as the download location in the browser's own settings and leave **Browser download folder** empty (the default since 3.3.2). Vortex keeps its own download folder.

**Opera:** a file in a folder set here goes inside the system `Downloads` folder, not the location chosen in Opera's settings. Leave **Browser download folder** empty and Opera saves each file where it saves its own downloads.

**Collection folders:** in All settings → Downloads → Browser downloads, turn on **Use collection name and revision as folder name** to separate collection revisions automatically. These are subfolders of the browser's download location; Opera uses the system `Downloads` folder. To let Opera choose its own location, keep this option off and **Browser download folder** empty.
</details>

</blockquote>
</details>

<details>
<summary><strong>For developers</strong> — Build and test</summary>

```sh
npm ci && npm run lint
npm run build          # regression checks, then Chrome and Firefox zips
npm run test:visual    # Playwright tests
```

See <a href=".github/CONTRIBUTING.md"><kbd>CONTRIBUTING.md</kbd></a>, <a href="docs/nexus-site-map.md"><kbd>docs/nexus-site-map.md</kbd></a> and <a href=".github/SECURITY.md"><kbd>SECURITY.md</kbd></a>.

The independent <a href="workers/diagnostics/README.md"><kbd>private diagnostics service and mobile dashboard</kbd></a> live in `workers/diagnostics/`, with their own dependencies and tests. Deployment and extension-client integration are separate setup steps; the shipped extension continues to use the existing reporting relay and consent settings.
</details>

<img src="docs/assets/divider.svg" alt="" width="100%" />

<a id="support"></a>

## Support and take part

Everything here is optional. It never unlocks or restricts a feature. The same links are in the toolbar popup, under **Support and take part**.

- **Take part:** <a href="https://github.com/thomasthanos/nexusmods-bypass">star the project on GitHub</a>, <a href="https://github.com/thomasthanos/nexusmods-bypass/issues/new/choose">report a problem</a>, <a href=".github/CONTRIBUTING.md">contribute code or translations</a>, or leave a review on the store you installed from: <a href="https://chromewebstore.google.com/detail/nexusmods-bypass/chfghiknjhpcncpcjopglefnckckdlpj/reviews">Chrome</a>, <a href="https://addons.mozilla.org/en-US/firefox/addon/nexusmods-bypass/reviews/">Firefox</a>, <a href="https://microsoftedge.microsoft.com/addons/detail/hcjpcnajmkanhodhpkoinodjbkeolgaa">Edge</a>.
- **Support with money:** <a href="https://github.com/sponsors/thomasthanos">GitHub Sponsors</a>, <a href="https://patreon.com/ThomasT2873">Patreon</a>, <a href="https://buymeacoffee.com/thomasthan2">Buy Me a Coffee</a>, <a href="https://ko-fi.com/thomasth">Ko-fi</a>, <a href="https://www.paypal.com/paypalme/Thomasthanos">PayPal</a>, <a href="https://revolut.me/thomas2873">Revolut</a>.

<img src="docs/assets/divider.svg" alt="" width="100%" />

## Licence

Source-available under the repository <a href="LICENSE"><kbd>licence</kbd></a>; the name, `src/icons/` and `docs/store/` are excluded. `src/content/nnw.js` is <a href="src/LICENSE-GPL-3.0-or-later.txt"><kbd>GPL-3.0-or-later</kbd></a>, based on <a href="https://github.com/torkelicious/nexus-no-wait-pp"><kbd>Nexus No Wait ++</kbd></a> — see <a href="THIRD-PARTY-NOTICES.md"><kbd>third-party notices</kbd></a>.

<p align="center">
  <a href="https://github.com/thomasthanos"><img src="docs/assets/footer.svg?v=3.3.7" alt="Built with care by ThomasT. Not affiliated with, endorsed by, or connected to Nexus Mods." width="100%" /></a>
</p>
