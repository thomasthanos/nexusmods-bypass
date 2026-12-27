// The collection download deck and its dialogs, loaded with ndc.js the first time a page needs them.
// content/main.js asks for them on a collection page, and the Wabbajack importer builds on them.
(function () {
  'use strict';

  const kit = window.NexusExt?.UIKit;
  if (!kit || kit.collection || !window.NexusExt.NDC_CONSTANTS) return;

  const {
    svgIcon, escapeHtml, L, runUiTask, prepareToolkitSurface, openModal, nxtkAlert, syncOverlayScrollLock
  } = kit;
  const { NDC_CONSTANTS } = NexusExt;
  const { DOWNLOAD_METHOD_VORTEX, DOWNLOAD_METHOD_BROWSER, STATUS_DOWNLOADING, STATUS_PAUSED, STATUS_FINISHED, STATUS_STOPPED, STATUS_TEXT, convertSize, formatDuration } = NDC_CONSTANTS;

  kit.registerIcons({
    chevronDown: '<svg viewBox="0 0 24 24"><path d="M7.41,8.58L12,13.17L16.59,8.58L18,10L12,16L6,10L7.41,8.58Z"/></svg>',
    chevronRight: '<svg viewBox="0 0 24 24"><path d="M8.59,16.58L13.17,12L8.59,7.41L10,6L16,12L10,18L8.59,16.58Z"/></svg>',
    play: '<svg viewBox="0 0 24 24"><path d="M8,5.14V19.14L19,12.14L8,5.14Z"/></svg>',
    pause: '<svg viewBox="0 0 24 24"><path d="M14,19H18V5H14M6,19H10V5H6V19Z"/></svg>',
    stop: '<svg viewBox="0 0 24 24"><path d="M18,18H6V6H18V18Z"/></svg>',
    download: '<svg viewBox="0 0 24 24"><path d="M5,20H19V18H5M19,9H15V3H9V9H5L12,16L19,9Z"/></svg>',
    vortex: '<svg viewBox="0 0 24 24"><path d="M6.83,19C6.92,19.13 7.13,19.39 7.49,19.57C7.81,19.73 8.1,19.75 8.26,19.75L6.32,19.96ZM7.11,17.65L7.12,17.67C7.24,17.84 8.17,19.02 10.29,18.83C10.29,18.83 9.23,19.71 8.01,19.04C6.94,18.45 7.11,17.65 7.11,17.65ZM6.52,15.91C6.52,15.91 8.08,17.28 10.79,17.28C12.57,17.28 12.88,17 12.9,16.98C12.9,16.98 12.56,18.13 10.19,18.13C7.83,18.13 6.52,16.47 6.52,15.91ZM16.01,13.8C16.01,13.8 17.15,16.3 11.03,16.3C6.23,16.3 5.16,13.96 5.16,13.96L5.18,13.98C5.36,14.11 7.04,15.3 10.73,15.3C14.65,15.3 16.01,13.8 16.01,13.8ZM20.39,9.56C20.55,9.78 20.64,10.03 20.64,10.31C20.62,12.12 15.75,14.33 10.01,14.28C4.27,14.23 3.23,12.19 3.23,12.19C3.23,12.19 5.35,13.09 8.41,13.12C11.61,13.15 17.72,12.07 18.58,10.35C19.27,10.09 19.87,9.82 20.39,9.56ZM13.36,7.63C14.69,7.64 16.06,7.76 17.25,8C16.82,8.17 16.31,8.34 15.72,8.51C13.24,8.09 9.67,8.05 6.96,8.66L6.96,8.76L7.68,9.65C7.06,9.4 6.15,9.26 5.45,9.23C6,8.81 6.65,8.18 7,7.63L6.96,8.63C8.26,8.25 10.88,7.61 13.36,7.63ZM12.7,9.66C4.21,11.39 2.68,9.66 2.57,9.1C2.46,8.54 3.92,6.46 11.36,5.04C18.79,3.62 20.97,4.89 21.08,5.45C21.19,6 21.19,7.93 12.7,9.66ZM22.91,5.25C22.72,4.3 19.98,1.92 11.18,3.57C2.38,5.23 0.83,8.62 1.02,9.57C1.21,10.53 3.23,13.63 13.26,11.55C23.29,9.53 23.09,6.54 22.91,5.25Z"/></svg>',
    browser: '<svg viewBox="0 0 24 24"><path d="M16 10L12 14L8 10H10.5V6H13.5V10H16M12 2C17.5 2 22 6.5 22 12C22 17.5 17.5 22 12 22C6.5 22 2 17.5 2 12C2 6.5 6.5 2 12 2M12 4C7.58 4 4 7.58 4 12C4 16.42 7.58 20 12 20C16.42 20 20 16.42 20 12C20 7.58 16.42 4 12 4Z"/></svg>',
    dots: '<svg viewBox="0 0 24 24"><path d="M12,16A2,2 0 0,1 14,18A2,2 0 0,1 12,20A2,2 0 0,1 10,18A2,2 0 0,1 12,16M12,10A2,2 0 0,1 14,12A2,2 0 0,1 12,14A2,2 0 0,1 10,12A2,2 0 0,1 12,10M12,4A2,2 0 0,1 14,6A2,2 0 0,1 12,8A2,2 0 0,1 10,6A2,2 0 0,1 12,4Z"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="M9,16.17L4.83,12L3.41,13.41L9,19L21,7L19.59,5.59L9,16.17Z"/></svg>',
    checkAll: '<svg viewBox="0 0 24 24"><path d="M0.41,13.41L6,19L7.41,17.58L1.83,12M22.24,5.58L11.66,16.17L7.5,12L6.07,13.41L11.66,19L23.66,7M18,7L16.59,5.58L10.24,11.93L11.66,13.34L18,7Z"/></svg>',
    close: '<svg viewBox="0 0 24 24"><path d="M19,6.41L17.59,5L12,10.59L6.41,5L5,6.41L10.59,12L5,17.59L6.41,19L12,13.41L17.59,19L19,17.59L13.41,12L19,6.41Z"/></svg>',
    invert: '<svg viewBox="0 0 24 24"><path d="M12 2C6.5 2 2 6.5 2 12S6.5 22 12 22 22 17.5 22 12 17.5 2 12 2M6.5 9L10 5.5L13.5 9H11V13H9V9H6.5M17.5 15L14 18.5L10.5 15H13V11H15V15H17.5Z"/></svg>',
    exportIcon: '<svg viewBox="0 0 24 24"><path d="M9,16V10H5L12,3L19,10H15V16H9M5,20V18H19V20H5Z"/></svg>',
    importIcon: '<svg viewBox="0 0 24 24"><path d="M5,20H19V18H5M19,9H15V3H9V9H5L12,16L19,9Z"/></svg>',
    spinner: '<svg viewBox="0 0 24 24"><path d="M12,4V2A10,10 0 0,0 2,12H4A8,8 0 0,1 12,4Z"/></svg>'
  });

  const nameCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

  const foldName = (value) => String(value || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
    .trim();
  const foldFileName = (value) => foldName(String(value || '').replace(/(?:\.tar)?\.[a-z0-9]{1,8}$/i, ''));
  // "Name (1).zip", the second copy a browser saves, is the same file as "Name.zip".
  const withoutCopyMark = (name) => name.replace(/ ?\(\d{1,3}\)(?=(?:\.[a-z0-9]{1,8})?$)/i, '');

  // The names a collection file can be on disk under. Its API uri is the archive's name for an older
  // file, and a content address for a newer one (d6/87/9c/<uuid>, seen 2026-11-01). Nexus names a newer
  // file's archive "<file name>-<mod id>-<version>-<time>", or "<file name> <mod id> <version>
  // <2026-08-12T12-51Z> <code>" (issue #62). 3.3.7 and older saved a file whose link had no name as
  // "<mod name>-<file id>"; a mod's name is often not its file's. 4.0.0 and 4.0.1 in Firefox
  // saved it as the <uuid> of its content address, with no extension (issue #42: 163 of a collection's 350
  // files, all of them the uuid in a file's uri, checked on 2026-11-03).
  function importKeys(mod) {
    const file = mod?.file || {};
    const fileId = String(mod?.fileId || file.fileId || '');
    const modId = String(file.mod?.modId || '');
    const modName = foldName(file.mod?.name);
    const uri = String(file.uri || '');
    const name = foldName(file.name);
    const whole = [
      foldFileName(uri),
      uri.includes('/') ? foldFileName(uri.split('/').pop()) : '',
      name,
      modName && /^\d+$/.test(fileId) ? `${modName} ${fileId}` : ''
    ];
    return {
      whole: whole.filter((text) => text.length >= 4),
      // The extension's own names hold 120 characters of a longer one (nexusArchiveBase).
      byMod: name && /^\d+$/.test(modId)
        ? [...new Set([name, foldName(String(file.name).slice(0, 120))])].map((text) => `${text} ${modId}`)
        : [],
      version: foldName(file.version),
      date: Number(file.date) || 0
    };
  }

  // rest: what follows "<file name> <mod id>" in a name. One mod often uploads several files under one name,
  // so it has to be this upload: an older version on disk does not stand in for the collection's file. The
  // time in a name is the API's date, or a second less (12 of 802 collection files, 2026-12-23), and in the
  // newer names it is cut to the minute. Vortex adds a number to a second copy, ".1" or the time in ms.
  function isSameUpload(rest, { version, date }) {
    if (!rest || rest === version) return true;
    const minute = /(?:^| )(\d{4}) (\d\d) (\d\d)t(\d\d) (\d\d)z(?: |$)/.exec(rest);
    const second = /(?:^| )(\d{10})(?: \d{1,3}| \d{13})?$/.exec(rest);
    if (date && minute) {
      const since = date - Date.UTC(minute[1], minute[2] - 1, minute[3], minute[4], minute[5]) / 1000;
      return since >= -1 && since <= 61;
    }
    if (date && second) return Math.abs(second[1] - date) <= 2;
    return !version || (!!(minute || second) && rest.startsWith(`${version} `));
  }

  const IMPORT_FILE_PATTERN = new RegExp(`\\.(?:${NXTK.ARCHIVE_FILE_EXTENSIONS.join('|')})$`, 'i');
  // A newer file Firefox saved under the uuid in its link: no extension, a "(1)" copy included.
  const CONTENT_ADDRESS_NAME = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?: ?\(\d+\))?$/i;

  // The picker lists every file: a list of archive types would hide the files Firefox saved with no
  // extension, which Import now recognizes (issue #42). What is not an archive is left out here.
  function createImportFileInput() {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    return input;
  }

  // An empty archive is what Firefox leaves when it is closed during a download. A listed name has no size.
  function collectImportFileNames(files) {
    const picked = Array.from(files || []);
    const archives = picked.filter(({ name, size }) => size !== 0 && (IMPORT_FILE_PATTERN.test(name) || CONTENT_ADDRESS_NAME.test(name)));
    return { names: archives.map(({ name }) => name), skipped: picked.length - archives.length };
  }

  // A text file with one file name on each line stands in for a folder too full to pick from (discussion #63).
  const IMPORT_LIST_PATTERN = /^[^.]+$|\.(?:txt|csv|log|lst|list)$/i;
  const IMPORT_LIST_MAX_BYTES = 16 * 1024 * 1024;

  // Lines can be whole paths, quoted, or have the spaces escaped ("ls -b").
  const listedFiles = (text) => text.split(/[\r\n]+/).map((line) => ({
    name: line.trim().replace(/^["']+|["']+$/g, '').replace(/\\ /g, ' ').split(/[\\/]/).pop().trim()
  }));

  // PowerShell writes UTF-16 with a byte order mark.
  async function readListText(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const encoding = bytes[0] === 0xFF && bytes[1] === 0xFE ? 'utf-16le'
      : bytes[0] === 0xFE && bytes[1] === 0xFF ? 'utf-16be' : 'utf-8';
    return new TextDecoder(encoding).decode(bytes);
  }

  // What was picked: the archives, and those named in a text list. A text file that names none is skipped
  // like any other file, and so is one that cannot be read.
  async function readImportSelection(files) {
    const picked = collectImportFileNames(files);
    const names = new Set(picked.names);
    let skipped = picked.skipped;
    for (const file of Array.from(files || [])) {
      if (names.has(file.name) || !IMPORT_LIST_PATTERN.test(file.name) || !(file.size <= IMPORT_LIST_MAX_BYTES)) continue;
      const listed = collectImportFileNames(listedFiles(await readListText(file).catch(() => ''))).names;
      if (!listed.length) continue;
      listed.forEach((name) => names.add(name));
      skipped -= 1;
    }
    return { names: [...names], skipped };
  }

  const importSkippedNotice = () => NXTK.t('alertImportSkippedFiles', null,
    'Files that are not mod archives were skipped.');

  function matchModsToFileNames(mods, fileNames) {
    // Sorted, so a name is looked up instead of compared with every file: a game's whole folder can be thousands.
    const candidates = fileNames
      .flatMap((name, index) => [...new Set([name, withoutCopyMark(name)])]
        .map((form) => ({ index, text: foldFileName(form) })))
      .filter(({ text }) => text)
      .sort((a, b) => (a.text < b.text ? -1 : Number(a.text > b.text)));
    const firstFrom = (prefix) => {
      let low = 0;
      let high = candidates.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (candidates[middle].text < prefix) low = middle + 1;
        else high = middle;
      }
      return low;
    };
    const matchedIndexes = new Set();
    const matched = mods.filter((mod) => {
      const keys = importKeys(mod);
      let hit = false;
      const take = (prefix, accepts) => {
        for (let i = firstFrom(prefix); candidates[i]?.text.startsWith(prefix); i += 1) {
          if (!accepts(candidates[i].text.slice(prefix.length))) continue;
          matchedIndexes.add(candidates[i].index);
          hit = true;
        }
      };
      keys.whole.forEach((name) => take(name, (rest) => !rest));
      keys.byMod.forEach((name) => take(name, (rest) => !rest || (rest[0] === ' ' && isSameUpload(rest.slice(1), keys))));
      return hit;
    });
    return { matched, unmatchedCount: fileNames.length - matchedIndexes.size };
  }

  let dropdownInteractionBlockerBound = false;

  const openDropdownMenuSet = new Set();
  const dropdownTriggers = new WeakMap();

  function getOpenDropdownMenus() {
    const menus = [];
    openDropdownMenuSet.forEach((menu) => {
      if (menu.isConnected && menu.classList.contains('nxtk-open')) menus.push(menu);
      else openDropdownMenuSet.delete(menu);
    });
    return menus;
  }

  function findDropdownTrigger(menu) {
    const cached = dropdownTriggers.get(menu);
    if (cached?.isConnected) return cached;
    if (!menu.id) return null;
    return Array.from(document.querySelectorAll('[aria-controls]'))
      .find((trigger) => trigger.getAttribute('aria-controls') === menu.id) || null;
  }

  const dropdownPortals = new Map();
  const dropdownControllers = new WeakMap();

  function getDropdownSurface(menu) {
    return dropdownPortals.get(menu)?.surface
      || menu.closest('.nxtk-deck, .nxtk-modal');
  }

  function getDropdownPortalRoot() {
    let root = document.getElementById('nxtk-dropdown-portal');
    if (!root) {
      root = document.createElement('div');
      root.id = 'nxtk-dropdown-portal';
      root.dataset.nxtkOwned = '1';
      document.body.appendChild(root);
    }
    return root;
  }

  function positionDropdownPortal(menu) {
    const state = dropdownPortals.get(menu);
    if (!state || !state.trigger.isConnected) return;

    const triggerRect = state.trigger.getBoundingClientRect();
    const margin = 12;
    const gap = 8;
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
    const menuWidth = menu.offsetWidth;
    const menuHeight = menu.offsetHeight;
    const maxLeft = Math.max(margin, viewportWidth - menuWidth - margin);
    const left = Math.min(Math.max(margin, triggerRect.right - menuWidth), maxLeft);
    const below = triggerRect.bottom + gap;
    const above = triggerRect.top - menuHeight - gap;
    const maxTop = Math.max(margin, viewportHeight - menuHeight - margin);
    const top = below + menuHeight <= viewportHeight - margin || above < margin
      ? Math.min(below, maxTop)
      : above;

    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
  }

  function mountDropdownPortal(menu, trigger, surface) {
    const existing = dropdownPortals.get(menu);
    if (existing) {
      existing.updatePosition();
      return true;
    }

    const owner = menu.parentElement;
    if (!owner || !document.body) return false;

    const placeholder = document.createComment('nxtk-dropdown-anchor');
    const state = {
      owner,
      placeholder,
      surface,
      trigger,
      root: getDropdownPortalRoot(),
      left: menu.style.left,
      top: menu.style.top,
      frame: 0,
      updatePosition: null,
      resizeObserver: null
    };

    state.updatePosition = () => {
      if (state.frame) return;
      state.frame = requestAnimationFrame(() => {
        state.frame = 0;
        positionDropdownPortal(menu);
      });
    };

    owner.replaceChild(placeholder, menu);
    dropdownPortals.set(menu, state);
    menu.classList.add('nxtk-dropdown-portaled');
    state.root.appendChild(menu);

    window.addEventListener('resize', state.updatePosition);
    window.addEventListener('scroll', state.updatePosition, true);
    document.addEventListener('scroll', state.updatePosition, true);
    window.visualViewport?.addEventListener('resize', state.updatePosition);
    window.visualViewport?.addEventListener('scroll', state.updatePosition);

    if (window.ResizeObserver) {
      state.resizeObserver = new window.ResizeObserver(state.updatePosition);
      state.resizeObserver.observe(trigger);
      state.resizeObserver.observe(menu);
    }

    positionDropdownPortal(menu);
    return true;
  }

  function restoreDropdownPortal(menu) {
    const state = dropdownPortals.get(menu);
    if (!state) return;

    window.removeEventListener('resize', state.updatePosition);
    window.removeEventListener('scroll', state.updatePosition, true);
    document.removeEventListener('scroll', state.updatePosition, true);
    window.visualViewport?.removeEventListener('resize', state.updatePosition);
    window.visualViewport?.removeEventListener('scroll', state.updatePosition);
    state.resizeObserver?.disconnect();
    if (state.frame) cancelAnimationFrame(state.frame);

    if (state.placeholder.parentNode) {
      state.placeholder.replaceWith(menu);
    } else if (state.owner.isConnected) {
      state.owner.appendChild(menu);
    } else {
      menu.remove();
    }

    menu.classList.remove('nxtk-dropdown-portaled');
    menu.style.left = state.left;
    menu.style.top = state.top;
    dropdownPortals.delete(menu);
    if (!state.root.childElementCount) state.root.remove();
  }

  function closeDropdownMenu(menu) {
    const controller = dropdownControllers.get(menu);
    if (controller) {
      controller.close();
      return;
    }

    menu.classList.remove('nxtk-open');
    menu.setAttribute('inert', '');
    openDropdownMenuSet.delete(menu);
    menu.parentElement?.classList.remove('nxtk-dropdown-active');
    findDropdownTrigger(menu)?.setAttribute('aria-expanded', 'false');
    restoreDropdownPortal(menu);
  }

  function disposeDropdownMenu(menu) {
    const controller = dropdownControllers.get(menu);
    if (controller) controller.dispose();
    else closeDropdownMenu(menu);
  }

  function isDropdownUiTarget(target, openMenus = getOpenDropdownMenus()) {
    if (!target) return false;
    if (target.closest?.('.nxtk-dropdown, .nxtk-custom-select')) return true;
    return openMenus.some((menu) => menu.contains(target) || findDropdownTrigger(menu)?.contains(target));
  }

  const liftedAncestors = new Map();

  function releaseAllLifts() {
    for (const [node, original] of liftedAncestors) {
      node.style.zIndex = original.zIndex;
      node.style.position = original.position;
    }
    liftedAncestors.clear();
  }

  function setDeckLift(deck, lift) {
    if (!lift) {
      releaseAllLifts();
      return;
    }
    let node = deck?.parentElement || null;
    while (node && node !== document.body && node !== document.documentElement) {
      if (!liftedAncestors.has(node)) {
        liftedAncestors.set(node, {
          zIndex: node.style.zIndex,
          position: node.style.position
        });
        if (getComputedStyle(node).position === 'static') {
          node.style.position = 'relative';
        }
        node.style.zIndex = '9999';
      }
      node = node.parentElement;
    }
  }

  function syncDropdownSurfaces() {
    syncOverlayScrollLock();
    document.querySelectorAll('.nxtk-deck, .nxtk-modal').forEach((surface) => {
      const active = getOpenDropdownMenus().some((menu) => (
        !dropdownPortals.has(menu) && getDropdownSurface(menu) === surface
      ));
      surface.classList.toggle('nxtk-dropdown-active', active);
      if (surface.classList.contains('nxtk-deck')) setDeckLift(surface, active);
    });
  }

  // Each deck and the run behind it, so removing a deck also ends what it was showing.
  const deckOwners = new WeakMap();

  // A deck whose run is still going: replacing it would leave that run with no Stop button.
  function deckRunIsActive(deck) {
    return !!deck && !!deckOwners.get(deck)?.running;
  }

  function disposeControlDeck(deck) {
    if (!deck) return;
    deckOwners.get(deck)?.dispose?.();
    deckOwners.delete(deck);

    const menus = new Set([
      ...deck.querySelectorAll('.nxtk-dropdown-menu'),
      ...getOpenDropdownMenus().filter((menu) => getDropdownSurface(menu) === deck)
    ]);
    menus.forEach(disposeDropdownMenu);
    deck.classList.remove('nxtk-dropdown-active');
    setDeckLift(deck, false);
  }

  function closeAllDropdownMenus() {
    getOpenDropdownMenus().forEach(closeDropdownMenu);
    syncDropdownSurfaces();
  }

  function cleanupOrphanedPortals() {
    Array.from(dropdownPortals.keys()).forEach((menu) => {
      const state = dropdownPortals.get(menu);
      if (!state?.trigger?.isConnected) disposeDropdownMenu(menu);
    });
  }

  function ensureDropdownInteractionBlocker() {
    if (dropdownInteractionBlockerBound) return;
    dropdownInteractionBlockerBound = true;

    document.addEventListener('pointerdown', (event) => {
      const openMenus = getOpenDropdownMenus();
      if (!openMenus.length || isDropdownUiTarget(event.target, openMenus)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      closeAllDropdownMenus();
    }, true);
  }

  function syncDropdownPageLock() {
    ensureDropdownInteractionBlocker();
    syncDropdownSurfaces();
  }

  function applyDropdownScrollBlock(event) {
    const openMenus = getOpenDropdownMenus();
    if (!openMenus.length || isDropdownUiTarget(event.target, openMenus)) return;
    event.preventDefault();
    event.stopPropagation();
  }

  // A button and the menu it opens. The keyboard: Enter, Space or an arrow on the button opens it and goes to
  // its first item (ArrowUp: the last; a list of options: the chosen one), arrows, Home and End move, and
  // Escape, Tab or a choice closes it and gives the focus back to the button.
  function bindDropdownToggle(button, menu, { portal = false } = {}) {
    if (!button || !menu) return null;

    if (!menu.hasAttribute('role')) {
      menu.setAttribute('role', 'menu');
      menu.querySelectorAll('button').forEach((item) => {
        item.setAttribute('role', 'menuitem');
        item.tabIndex = -1;
      });
      menu.querySelectorAll('.nxtk-dropdown-sep').forEach((line) => line.setAttribute('role', 'separator'));
    }
    if (button.id) menu.setAttribute('aria-labelledby', button.id);
    const items = () => [...menu.querySelectorAll('[role="menuitem"], [role="option"]')].filter((item) => !item.hidden && !item.disabled);
    const focusItem = (index) => {
      const list = items();
      if (list.length) list[(index + list.length) % list.length].focus();
    };

    let pointerHandled = false;
    const surface = menu.closest('.nxtk-deck, .nxtk-modal');
    const menuHost = menu.parentElement;
    const syncSurfaceState = () => {
      const hasOpenMenu = getOpenDropdownMenus().some((otherMenu) => (
        !dropdownPortals.has(otherMenu) && getDropdownSurface(otherMenu) === surface
      ));
      surface?.classList.toggle('nxtk-dropdown-active', hasOpenMenu);
      syncDropdownPageLock();
    };
    const closeOtherMenus = () => {
      getOpenDropdownMenus().forEach((otherMenu) => {
        if (otherMenu === menu) return;
        if (getDropdownSurface(otherMenu) === surface) closeDropdownMenu(otherMenu);
      });
    };
    const setMenuOpen = (open) => {
      const shouldOpen = !!open && document.contains(menu);
      if (shouldOpen) {
        closeOtherMenus();
        if (portal) mountDropdownPortal(menu, button, surface);
        menu.classList.add('nxtk-open');
        openDropdownMenuSet.add(menu);
        menuHost?.classList.add('nxtk-dropdown-active');
        dropdownPortals.get(menu)?.updatePosition();
      } else {
        // Read first: closing moves the menu and makes it inert, and either takes the focus from its item.
        const hadFocus = menu.contains(document.activeElement);
        menu.classList.remove('nxtk-open');
        openDropdownMenuSet.delete(menu);
        menuHost?.classList.remove('nxtk-dropdown-active');
        restoreDropdownPortal(menu);
        if (hadFocus) button.focus({ preventScroll: true });
      }
      syncExpandedState();
      syncSurfaceState();
    };
    const closeMenu = () => {
      setMenuOpen(false);
    };
    // A closed menu is only made transparent (so it can fade), which left its items in the accessibility
    // tree and in Tab order (QA 2026-11-01): inert takes it out of both until it opens.
    const syncExpandedState = () => {
      const open = menu.classList.contains('nxtk-open');
      button.setAttribute('aria-expanded', open ? 'true' : 'false');
      menu.toggleAttribute('inert', !open);
    };

    const toggleMenu = (e) => {
      if (e.type === 'pointerdown' && e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      setMenuOpen(!menu.classList.contains('nxtk-open'));
    };

    button.setAttribute('type', 'button');
    button.setAttribute('aria-haspopup', menu.getAttribute('role'));
    if (menu.id) button.setAttribute('aria-controls', menu.id);
    dropdownTriggers.set(menu, button);
    syncExpandedState();

    button.addEventListener('pointerdown', (e) => {
      pointerHandled = true;
      toggleMenu(e);
    });

    button.addEventListener('click', (e) => {
      if (pointerHandled) {
        pointerHandled = false;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      toggleMenu(e);
    });

    button.addEventListener('keydown', (e) => {
      const press = e.key === 'Enter' || e.key === ' ';
      if (!press && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      setMenuOpen(!press || !menu.classList.contains('nxtk-open'));
      if (!menu.classList.contains('nxtk-open')) return;
      focusItem(e.key === 'ArrowUp' ? -1 : Math.max(0, items().findIndex((item) => item.getAttribute('aria-selected') === 'true')));
    });

    menu.addEventListener('keydown', (e) => {
      const at = Math.max(0, items().indexOf(document.activeElement));
      const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[e.key];
      if (to !== undefined) {
        e.preventDefault();
        focusItem(to);
      } else if (e.key === 'Tab') {
        // The browser goes on from the button.
        closeMenu();
      }
    });

    menu.addEventListener('pointerdown', (e) => e.stopPropagation());
    menu.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target.closest('button, [role="menuitem"], .nxtk-dropdown-item, .nxtk-selector-item')) {
        closeMenu();
      }
    });
    const onDocPointerDown = (e) => {
      if (!document.contains(menu)) {
        document.removeEventListener('pointerdown', onDocPointerDown, true);
        document.removeEventListener('keydown', onDocKeyDown);
        return;
      }
      if (!button.contains(e.target) && !menu.contains(e.target)) {
        closeMenu();
      }
    };
    const onDocKeyDown = (e) => {
      if (!document.contains(menu)) {
        document.removeEventListener('pointerdown', onDocPointerDown, true);
        document.removeEventListener('keydown', onDocKeyDown);
        return;
      }
      if (e.key === 'Escape') closeMenu();
    };
    document.addEventListener('pointerdown', onDocPointerDown, true);
    document.addEventListener('keydown', onDocKeyDown);

    const controller = {
      close() {
        closeMenu();
      },
      isOpen() {
        return menu.classList.contains('nxtk-open');
      },
      dispose() {
        closeMenu();
        document.removeEventListener('pointerdown', onDocPointerDown, true);
        document.removeEventListener('keydown', onDocKeyDown);
        dropdownControllers.delete(menu);
      }
    };
    dropdownControllers.set(menu, controller);
    return controller;
  }

  function bindCustomSelect({ select, trigger, menu, placeholder = 'Select an option' }) {
    if (!select || !trigger || !menu) return null;

    const label = trigger.querySelector('[data-select-label]');
    menu.setAttribute('role', 'listbox');
    if (!menu.id) menu.id = `${select.id || 'nxtk-select'}-menu`;
    const controller = bindDropdownToggle(trigger, menu);

    const syncLabel = () => {
      const selectedOption = select.options[select.selectedIndex];
      if (label) label.textContent = selectedOption?.textContent || placeholder;
      menu.querySelectorAll('[data-select-value]').forEach((item) => {
        const on = item.dataset.selectValue === select.value;
        item.classList.toggle('nxtk-selected', on);
        item.setAttribute('aria-selected', String(on));
      });
    };

    const renderOptions = () => {
      menu.innerHTML = Array.from(select.options).map((option) => `
        <button type="button" role="option" class="nxtk-dropdown-item nxtk-custom-select-item" data-select-value="${escapeHtml(option.value)}">
          <span>${escapeHtml(option.textContent)}</span>
          <span class="nxtk-custom-select-check">${svgIcon('check')}</span>
        </button>
      `).join('');

      menu.querySelectorAll('[data-select-value]').forEach((item) => {
        item.addEventListener('click', () => {
          select.value = item.dataset.selectValue;
          select.dispatchEvent(new Event('change', { bubbles: true }));
          controller?.close();
          syncLabel();
          trigger.focus();
        });
      });
      syncLabel();
    };

    select.addEventListener('change', syncLabel);
    renderOptions();

    return {
      close: () => controller?.close(),
      refresh: renderOptions
    };
  }

  function showVortexHandoffModal({ browserMayAsk = false } = {}) {
    return new Promise((resolve) => {
      const { modal } = openModal({
        id: 'nxtk-vortex-check-modal',
        className: 'nxtk-modal nxtk-modal-sm nxtk-vortex-check-modal',
        onClose: (choice) => resolve(choice === 'vortex' || choice === 'browser' ? choice : 'cancel'),
        html: `
        <div class="nxtk-modal-header">
          <div>
            <div class="nxtk-modal-title">${L('deckMethodVortex', 'Send to Vortex')}</div>
            <div class="nxtk-modal-subtitle">${L('deckMethodVortexHint', 'Sends each file straight to your Vortex download queue.')}</div>
          </div>
          <button class="nxtk-modal-close" data-close aria-label="${L('ariaClose', 'Close')}">&times;</button>
        </div>
        <div class="nxtk-history-summary">
          <div class="nxtk-history-copy">
            <div class="nxtk-history-lead">${L('logVortexNotice', 'Vortex must be running. Files are recorded once sent to it — the browser cannot see whether Vortex actually received them.')}</div>
            <div class="nxtk-history-text">${L('dlgVortexCollectionTip', 'Downloading a whole collection? First turn off "Install Mods when downloaded" in Vortex (Settings → Interface), or Vortex opens an installer for every mod. When the files have arrived, add the collection to Vortex: it installs them with the choices saved in the collection.')}</div>
            ${browserMayAsk ? `<div class="nxtk-history-text">${L('dlgVortexAlwaysAllowTip', 'If your browser asks to open Vortex, tick "Always allow" first. Otherwise it asks again for every file.')}</div>` : ''}
          </div>
          <div class="nxtk-history-grid">
            <button type="button" class="nxtk-history-option nxtk-history-option-accent" data-close="vortex">
              <span class="nxtk-history-option-title">${L('deckMethodVortex', 'Send to Vortex')}</span>
              <span class="nxtk-history-option-text">${L('deckMethodVortexHint', 'Sends each file straight to your Vortex download queue.')}</span>
            </button>
            <button type="button" class="nxtk-history-option" data-close="browser">
              <span class="nxtk-history-option-title">${L('deckMethodBrowser', 'Browser Download')}</span>
              <span class="nxtk-history-option-text">${L('deckMethodBrowserHint', 'Use native browser downloads when Vortex is not handling links.')}</span>
            </button>
          </div>
        </div>
        <div class="nxtk-modal-footer">
          <button type="button" class="nxtk-btn nxtk-btn-secondary" data-close>${L('btnCancel', 'Cancel')}</button>
        </div>
      `
      });
      modal.querySelector('[data-close="vortex"]')?.focus();
    });
  }

  // Asked once per run when the first nxm:// hand-off did not visibly open Vortex.
  function showVortexOpenedModal() {
    return new Promise((resolve) => {
      const { modal } = openModal({
        id: 'nxtk-vortex-opened-modal',
        className: 'nxtk-modal nxtk-modal-sm',
        onClose: (choice) => resolve(choice === 'yes' ? 'yes' : 'no'),
        html: `
        <div class="nxtk-modal-header">
          <div class="nxtk-modal-title">${L('dlgVortexOpenedTitle', 'Did Vortex open?')}</div>
          <button class="nxtk-modal-close" data-close aria-label="${L('ariaClose', 'Close')}">&times;</button>
        </div>
        <div class="nxtk-history-summary">
          <div class="nxtk-history-copy">
            <div class="nxtk-history-lead">${L('dlgVortexOpenedLead', 'The first file was sent to Vortex. Did it show up in Vortex\'s Downloads?')}</div>
            <div class="nxtk-history-text">${L('dlgVortexOpenedHelp', 'If the browser asked to open Vortex, allow it. If nothing happened, stop here so the rest are not sent into the void.')}</div>
          </div>
        </div>
        <div class="nxtk-modal-footer">
          <button type="button" class="nxtk-btn nxtk-btn-secondary" data-close="no">${L('dlgVortexOpenedNo', 'No, stop')}</button>
          <button type="button" class="nxtk-btn nxtk-btn-primary" data-close="yes" id="nxtk-vortex-opened-yes">${L('dlgVortexOpenedYes', 'Yes, send the rest')}</button>
        </div>
      `
      });
      modal.querySelector('[data-close="yes"]')?.focus();
    });
  }

  // End-of-run card: sent / skipped (with reasons) / failed, the account the links were for, a note about
  // the whole run (summary.note), and Retry failed, Copy list, Open failed pages.
  const MAX_PAGES_OPENED = 10;
  function showRunSummary(summary, { onRetryFailed = null, onAddCollection = null } = {}) {
    const { method = 'vortex', sent = [], skipped = [], failed = [], offNexus = [], account = '', note: runNote = '' } = summary || {};
    const downloaded = method === 'browser';
    const item = (entry, note) => {
      const name = escapeHtml(entry.name);
      const link = entry.pageUrl && NXTK.isSafeNexusPageUrl(entry.pageUrl)
        ? `<a href="${escapeHtml(entry.pageUrl)}" target="_blank" rel="noopener noreferrer">${name}</a>`
        : name;
      return `<li>${link}${note ? ` <span class="nxtk-summary-note">${escapeHtml(note)}</span>` : ''}</li>`;
    };
    const section = (cls, title, entries, note) => entries.length
      ? `<details class="nxtk-summary-section ${cls}" ${cls === 'nxtk-summary-failed' ? 'open' : ''}><summary><span class="nxtk-summary-count">${entries.length}</span> ${escapeHtml(title)}</summary><ul>${entries.map((e) => item(e, note(e))).join('')}</ul></details>`
      : '';
    // Files the collection needs from elsewhere: each says where it comes from, and an off-site one links
    // to its page (NXTK.offNexusResources keeps only web pages; checked again here, as for Nexus pages).
    const offNexusItem = (entry) => {
      const name = escapeHtml(entry.name);
      let link = name;
      try {
        if (entry.kind !== 'bundled' && /^https?:$/.test(new URL(entry.url).protocol)) {
          link = `<a href="${escapeHtml(entry.url)}" target="_blank" rel="noopener noreferrer">${name}</a>`;
        }
      } catch (_) { /* not a web page: the name alone */ }
      const note = entry.kind === 'bundled'
        ? NXTK.t('summaryBundledNote', null, 'inside the collection itself: Vortex adds it when it installs the collection')
        : NXTK.t('summaryOffsiteNote', null, 'download it from its own site');
      return `<li>${link} <span class="nxtk-summary-note">${escapeHtml(note)}</span></li>`;
    };
    const offNexusSection = offNexus.length
      ? `<details class="nxtk-summary-section nxtk-summary-offnexus" open><summary><span class="nxtk-summary-count">${offNexus.length}</span> ${escapeHtml(NXTK.t('summaryOffNexus', null, 'Not on Nexus'))}</summary><ul>${offNexus.map(offNexusItem).join('')}</ul></details>`
      : '';
    const counts = [String(sent.length), String(skipped.length), String(failed.length)];
    const countsLine = downloaded
      ? NXTK.t('summaryCountsDownloaded', counts, `${sent.length} downloaded · ${skipped.length} skipped · ${failed.length} failed`)
      : NXTK.t('summaryCounts', counts, `${sent.length} sent · ${skipped.length} skipped · ${failed.length} failed`);
    const failedPages = failed.map((e) => e.pageUrl).filter((url) => url && NXTK.isSafeNexusPageUrl(url));
    return new Promise((resolve) => {
      const { modal, close } = openModal({
        id: 'nxtk-run-summary-modal',
        className: 'nxtk-modal nxtk-modal-sm nxtk-run-summary-modal',
        onClose: (choice) => resolve(choice || 'close'),
        html: `
        <div class="nxtk-modal-header">
          <div>
            <div class="nxtk-modal-title">${L('summaryTitle', 'Run summary')}</div>
            <div class="nxtk-modal-subtitle">${escapeHtml(countsLine)}</div>
          </div>
          <button class="nxtk-modal-close" data-close aria-label="${L('ariaClose', 'Close')}">&times;</button>
        </div>
        <div class="nxtk-summary-body">
          ${runNote ? `<div class="nxtk-summary-next"><span>${escapeHtml(runNote)}</span></div>` : ''}
          ${section('nxtk-summary-failed', NXTK.t('summaryFailed', null, 'Failed'), failed, (e) => e.code)}
          ${section('nxtk-summary-skipped', NXTK.t('summarySkipped', null, 'Skipped'), skipped, (e) => e.reason)}
          ${offNexusSection}
          ${section('nxtk-summary-sent', downloaded ? NXTK.t('summaryDownloaded', null, 'Downloaded') : NXTK.t('summarySent', null, 'Sent'), sent, () => '')}
          ${account ? `<div class="nxtk-summary-account">${escapeHtml(NXTK.t('summaryAccountLine', [account], `Links were signed for Nexus account #${account}. Vortex must use the same account.`))}</div>` : ''}
          ${onAddCollection ? `<div class="nxtk-summary-next">
            <span>${L('summaryAddCollectionHelp', 'When all the files have arrived in Vortex, add the collection. Vortex then installs them with the choices saved in the collection.')}</span>
            <button type="button" class="nxtk-btn nxtk-btn-secondary" data-summary-collection>${L('summaryAddCollection', 'Add collection to Vortex')}</button>
          </div>` : ''}
        </div>
        <div class="nxtk-modal-footer">
          <button type="button" class="nxtk-btn nxtk-btn-secondary" data-summary-copy>${L('summaryCopy', 'Copy list')}</button>
          ${failedPages.length ? `<button type="button" class="nxtk-btn nxtk-btn-secondary" data-summary-open>${L('summaryOpenFailed', 'Open failed pages')}</button>` : ''}
          ${failed.length && onRetryFailed ? `<button type="button" class="nxtk-btn nxtk-btn-primary" data-summary-retry>${L('summaryRetryFailed', 'Retry failed')}</button>` : `<button type="button" class="nxtk-btn nxtk-btn-primary" data-close>${L('btnDone', 'Done')}</button>`}
        </div>`
      });
      const copyButton = modal.querySelector('[data-summary-copy]');
      copyButton?.addEventListener('click', async () => {
        const text = NXTK.formatRunSummaryText(summary, (key, fallback) => NXTK.t(key, null, fallback));
        try {
          await navigator.clipboard.writeText(text);
          copyButton.textContent = NXTK.t('summaryCopied', null, 'Copied');
        } catch (_) {
          copyButton.textContent = NXTK.t('summaryCopyFailed', null, 'Copy failed');
        }
      });
      modal.querySelector('[data-summary-open]')?.addEventListener('click', () => {
        for (const url of failedPages.slice(0, MAX_PAGES_OPENED)) window.open(url, '_blank', 'noopener');
      });
      modal.querySelector('[data-summary-collection]')?.addEventListener('click', () => onAddCollection());
      modal.querySelector('[data-summary-retry]')?.addEventListener('click', () => {
        close('retry');
        Promise.resolve().then(onRetryFailed).catch(() => undefined);
      });
      modal.querySelector('[data-summary-retry], [data-close].nxtk-btn')?.focus();
    });
  }

  // Per-collection history: every file is downloaded, sent to Vortex or left, and counted once. A run that
  // finished empties its lists and is kept as "last complete run"; idsByType says which files that was.
  async function showHistoryView(ndc, { onResend = null } = {}) {
    const idOf = (mod) => mod.historyId || mod.fileId || mod.file?.fileId;
    const all = ndc.mods?.all || [];
    const idsByType = {};
    for (const type of ['all', 'mandatory', 'optional']) idsByType[type] = (ndc.mods?.[type] || []).map(idOf);
    const summarize = (history) => NXTK.summarizeCollectionHistory(
      history?.[ndc.gameId]?.[ndc.collectionId], 'all', idsByType.all, { includeSubsets: true, idsByType }
    );
    let stats = summarize(await NexusExt.Storage.getHistory());
    // What "Clear history" removed, for "Undo" while the dialog is open.
    let cleared = null;
    return new Promise((resolve) => {
      const { modal, close } = openModal({
        id: 'nxtk-history-view-modal',
        className: 'nxtk-modal nxtk-modal-sm nxtk-history-view-modal',
        onClose: (choice) => resolve(choice || 'close'),
        html: `
        <div class="nxtk-modal-header">
          <div class="nxtk-modal-title">${L('historyViewTitle', 'Download history for this collection')}</div>
          <button class="nxtk-modal-close" data-close aria-label="${L('ariaClose', 'Close')}">&times;</button>
        </div>
        <div class="nxtk-history-stats" role="status">
          <div class="nxtk-history-stat"><span class="nxtk-history-stat-num" id="nxtk-hv-sent"></span><span>${L('historyViewSent', 'Sent to Vortex')}</span></div>
          <div class="nxtk-history-stat"><span class="nxtk-history-stat-num" id="nxtk-hv-downloaded"></span><span>${L('historyViewDownloaded', 'Downloaded')}</span></div>
          <div class="nxtk-history-stat"><span class="nxtk-history-stat-num" id="nxtk-hv-missing"></span><span>${L('historyViewLeft', 'Remaining')}</span></div>
        </div>
        <div class="nxtk-history-text nxtk-history-last"></div>
        <div class="nxtk-history-text nxtk-history-view-help">${L('historyViewHelp', 'The browser cannot see whether Vortex got the files it was sent. Sending them again is safe: Vortex skips the ones it has.')}</div>
        <div class="nxtk-modal-footer">
          <button type="button" class="nxtk-btn nxtk-btn-secondary" data-history-clear></button>
          <button type="button" class="nxtk-btn nxtk-btn-secondary" data-history-resend-unsent title="${L('historyViewResendUnsentHint', 'Skips files already sent to Vortex. Use it when Vortex got them.')}"></button>
          <button type="button" class="nxtk-btn nxtk-btn-primary" data-history-resend></button>
        </div>`
      });
      const $ = (selector) => modal.querySelector(selector);
      const clear = $('[data-history-clear]');
      const resend = $('[data-history-resend]');
      const resendUnsent = $('[data-history-resend-unsent]');
      const show = () => {
        const { sent, downloaded, missing, unsent, lastComplete } = stats;
        $('#nxtk-hv-sent').textContent = String(sent);
        $('#nxtk-hv-downloaded').textContent = String(downloaded);
        $('#nxtk-hv-missing').textContent = String(unsent.length);
        const last = $('.nxtk-history-last');
        last.hidden = !lastComplete;
        if (lastComplete) {
          const date = new Date(lastComplete.at).toLocaleString(NXTK.uiLocale(), { dateStyle: 'medium', timeStyle: 'short' });
          last.textContent = NXTK.t('historyViewLastRun', [date, String(lastComplete.count)],
            `Last complete run: ${date}. Files: ${lastComplete.count}`);
        }
        $('.nxtk-history-view-help').hidden = !sent;
        clear.textContent = cleared ? NXTK.t('historyViewUndo', null, 'Undo') : NXTK.t('historyViewClear', null, 'Clear history');
        resendUnsent.hidden = !sent || !unsent.length;
        resendUnsent.textContent = NXTK.t('historyViewResendUnsent', [String(unsent.length)], `Skip sent, send rest (${unsent.length})`);
        // Files Vortex was sent may have arrived, so sending them again is not "missing" files.
        resend.hidden = !missing.length;
        resend.textContent = sent
          ? NXTK.t('historyViewSendAll', [String(missing.length)], `Send all (${missing.length})`)
          : NXTK.t('historyViewResend', [String(missing.length)], `Resend missing (${missing.length})`);
      };
      show();
      clear.addEventListener('click', () => runUiTask(async () => {
        const collection = { gameId: ndc.gameId, collectionId: ndc.collectionId };
        clear.disabled = resend.disabled = resendUnsent.disabled = true;
        try {
          if (cleared) {
            stats = summarize(await NexusExt.Storage.mergeCollectionHistory({ ...collection, lists: cleared }));
            cleared = null;
          } else {
            const result = await NexusExt.Storage.clearCollectionHistory(collection);
            stats = summarize(result.history);
            cleared = result.cleared;
          }
          show();
        } finally {
          clear.disabled = false;
          resend.disabled = resend.hidden;
          resendUnsent.disabled = resendUnsent.hidden;
          clear.focus();
        }
      }, { context: 'Clearing the download history', title: NXTK.t('dlgCollectionIssue', null, 'Collection download issue') }));
      const sendAgain = (ids) => {
        const wanted = new Set(ids);
        close('resend');
        onResend?.(all.filter((mod) => wanted.has(idOf(mod))));
      };
      resend.addEventListener('click', () => sendAgain(stats.missing));
      resendUnsent.addEventListener('click', () => sendAgain(stats.unsent));
    });
  }

  // A run this big is never started by one stray click (live test: an accidental "Download all mods"
  // queued 2444 files). Above the threshold the user confirms; Cancel is the default.
  const LARGE_RUN_CONFIRM_THRESHOLD = 50;

  function confirmLargeRun(mods) {
    const count = Array.isArray(mods) ? mods.length : 0;
    if (count <= LARGE_RUN_CONFIRM_THRESHOLD) return Promise.resolve(true);
    const totalKb = mods.reduce((sum, mod) => sum + (Number(mod?.file?.size) || 0), 0);
    const size = convertSize(totalKb);
    return new Promise((resolve) => {
      const { modal } = openModal({
        id: 'nxtk-large-run-modal',
        className: 'nxtk-modal nxtk-modal-sm',
        onClose: (choice) => resolve(choice === 'start'),
        html: `
        <div class="nxtk-modal-header">
          <div class="nxtk-modal-title">${L('dlgLargeRunTitle', 'Start a large download?')}</div>
          <button class="nxtk-modal-close" data-close aria-label="${L('ariaClose', 'Close')}">&times;</button>
        </div>
        <div class="nxtk-history-summary">
          <div class="nxtk-history-copy">
            <div class="nxtk-history-lead">${escapeHtml(NXTK.t('dlgLargeRunLead', [String(count), size], `This queues ${count} mods (${size}).`))}</div>
            <div class="nxtk-history-text">${L('dlgLargeRunHelp', 'Downloads run one at a time and can take hours. You can pause or stop at any point.')}</div>
          </div>
        </div>
        <div class="nxtk-modal-footer">
          <button type="button" class="nxtk-btn nxtk-btn-secondary" data-close>${L('btnCancel', 'Cancel')}</button>
          <button type="button" class="nxtk-btn nxtk-btn-primary" data-close="start" id="nxtk-large-run-start">${escapeHtml(NXTK.t('dlgLargeRunStart', [String(count)], `Download ${count} mods`))}</button>
        </div>
      `
      });
      modal.querySelector('[data-close]:not([data-close="start"]).nxtk-btn')?.focus();
    });
  }

  function showHistoryDecisionModal({ downloadedCount, totalCount }) {
    return new Promise((resolve) => {
      const { modal } = openModal({
        id: 'nxtk-history-modal',
        onClose: (choice) => resolve(choice === 'skip' || choice === 'redownload' ? choice : 'cancel'),
        html: `
        <div class="nxtk-modal-header">
          <div class="nxtk-modal-title">${L('dlgHistoryTitle', 'Downloaded Mods Found')}</div>
          <button class="nxtk-modal-close" data-close aria-label="${L('ariaClose', 'Close')}">&times;</button>
        </div>
        <div class="nxtk-history-summary">
          <div class="nxtk-history-copy">
            <div class="nxtk-history-lead">${escapeHtml(NXTK.t('dlgHistoryMarked', [String(downloadedCount), String(totalCount)], `${downloadedCount} of ${totalCount} mods are marked as downloaded.`))}</div>
            <div class="nxtk-history-text">${L('dlgHistoryHelp', 'Choose how you want this collection run to behave before anything starts. If files are missing, pick Re-download All.')}</div>
          </div>
          <div class="nxtk-history-grid">
            <button type="button" class="nxtk-history-option nxtk-history-option-accent" data-close="skip">
              <span class="nxtk-history-option-title">${L('dlgHistorySkip', 'Skip Downloaded')}</span>
              <span class="nxtk-history-option-text">${L('dlgHistorySkipHint', 'Continue with the remaining mods only.')}</span>
            </button>
            <button type="button" class="nxtk-history-option" data-close="redownload">
              <span class="nxtk-history-option-title">${L('dlgHistoryRedownload', 'Re-download All')}</span>
              <span class="nxtk-history-option-text">${L('dlgHistoryRedownloadHint', 'Clear saved history and start the full list again.')}</span>
            </button>
          </div>
        </div>
        <div class="nxtk-modal-footer">
          <button type="button" class="nxtk-btn nxtk-btn-secondary" data-close>${L('btnCancel', 'Cancel')}</button>
        </div>
      `
      });
      modal.querySelector('[data-close="skip"]')?.focus();
    });
  }

  function showImportInfoModal(gameId) {
    openModal({
      id: 'nxtk-import-info-modal',
      className: 'nxtk-modal nxtk-modal-sm nxtk-import-modal',
      html: `
      <div class="nxtk-modal-header">
        <div class="nxtk-modal-title">${L('dlgImportTitle', 'Import Downloaded Mods')}</div>
        <button class="nxtk-modal-close" data-close aria-label="${L('ariaClose', 'Close')}">&times;</button>
      </div>
      <div class="nxtk-import-guide">
        <div class="nxtk-import-hero">
          <span class="nxtk-import-hero-icon">${svgIcon('importIcon')}</span>
          <div class="nxtk-import-hero-copy">
            <div class="nxtk-history-lead">${L('dlgImportLead', 'Skip re-downloading files you already have.')}</div>
            <div class="nxtk-history-text">${L('dlgImportHelp', 'Select all files from your mods folder and the toolkit will match them against this collection history.')}</div>
          </div>
        </div>
        <div class="nxtk-import-path-card">
          <div class="nxtk-import-path-label">${L('dlgImportPathLabel', 'Default Vortex path')}</div>
          <code class="nxtk-import-path-value">C:\\Users\\YourName\\AppData\\Roaming\\Vortex\\downloads\\${escapeHtml(gameId)}</code>
        </div>
        <div class="nxtk-import-path-card">
          <div class="nxtk-import-path-label">${L('dlgImportListLabel', 'Too many files to select?')}</div>
          <div class="nxtk-history-text">${L('dlgImportListHelp', 'Choose a text file with one file name per line instead. To make one, open a terminal in that folder and run:')}</div>
          <code class="nxtk-import-path-value nxtk-import-command">cmd /c dir /b &gt; list.txt <span>Windows</span></code>
          <code class="nxtk-import-path-value nxtk-import-command">ls &gt; list.txt <span>Linux, macOS</span></code>
        </div>
      </div>
      <div class="nxtk-modal-footer">
        <button type="button" class="nxtk-btn nxtk-btn-primary" data-close>${L('btnGotIt', 'Got it')}</button>
      </div>
    `
    });
  }

  function createControlDeck(ndc) {
    const deck = document.createElement('div');
    deck.className = 'nxtk-deck';
    deck.id = 'nxtk-control-deck';

    const state = {
      modsCount: 0,
      progress: 0,
      logHidden: true
    };

    const ui = {
      get progress() { return state.progress; },
      get modsCount() { return state.modsCount; },
      log: null,
      logText: null,
      openLogs: null,
      incrementProgress: null,
      setProgress: null,
      setTimeLeft: null,
      setDownloadMethod: null,
      setDownloadStatus: null,
      startDownload: null,
      endDownload: null
    };

    const modlistLabel = NXTK.t('dlgWabbajackTitle', null, 'Wabbajack Modlist Import');
    const deckHeading = ndc.external
      ? escapeHtml(String(ndc.displayName || modlistLabel).slice(0, 80))
      : L('deckTitle', 'Collection Downloader');
    const deckBadge = ndc.external
      ? escapeHtml(modlistLabel)
      : L('deckReadyQueue', 'Ready Queue');
    const deckSubtitle = ndc.external
      ? L('dlgWabbajackLead', 'Queue every Nexus file a modlist needs.')
      : L('deckSubtitle', 'Queue full collections, import finished downloads, and tune download pacing from one control surface.');

    const vortexMethodRow = ndc.external ? '' : `
            <label class="nxtk-radio-label">
              <input type="radio" name="nxtk-dl-method" value="${DOWNLOAD_METHOD_VORTEX}">
              <span class="nxtk-radio-copy">
                <span class="nxtk-radio-title">${L('deckMethodVortex', 'Send to Vortex')}</span>
                <span class="nxtk-radio-hint">${L('deckMethodVortexHint', 'Sends each file straight to your Vortex download queue.')}</span>
              </span>
              ${svgIcon('vortex')}
            </label>`;

    deck.innerHTML = `
      <div class="nxtk-deck-header">
        <div class="nxtk-deck-heading">
          <div class="nxtk-deck-kicker">NexusMods Bypass</div>
          <div class="nxtk-deck-title">
            <span class="nxtk-deck-title-main">${svgIcon('download')} ${deckHeading} <span class="nxtk-badge nxtk-badge-accent" id="nxtk-total-mods"></span></span>
            <span class="nxtk-badge nxtk-badge-outline">${deckBadge}</span>
          </div>
          <div class="nxtk-deck-subtitle">${deckSubtitle}</div>
        </div>
      </div>

      <div class="nxtk-deck-panels">
        <div class="nxtk-panel nxtk-panel-compact" id="nxtk-download-method-panel">
          <div class="nxtk-panel-label">${L('deckDownloadMethod', 'Download Method')}</div>
          <div class="nxtk-radio-group">${vortexMethodRow}
            <label class="nxtk-radio-label">
              <input type="radio" name="nxtk-dl-method" value="${DOWNLOAD_METHOD_BROWSER}">
              <span class="nxtk-radio-copy">
                <span class="nxtk-radio-title">${L('deckMethodBrowser', 'Browser Download')}</span>
                <span class="nxtk-radio-hint">${L('deckMethodBrowserHint', 'Use native browser downloads when Vortex is not handling links.')}</span>
              </span>
              ${svgIcon('browser')}
            </label>
          </div>
        </div>

        <div class="nxtk-panel" id="nxtk-buttons-area">
          <div class="nxtk-panel-label">${L('deckActions', 'Actions')}</div>
          <div class="nxtk-btn-row nxtk-btn-row-utility">
            <button class="nxtk-btn nxtk-btn-secondary" id="nxtk-import-mods">${L('deckImportMods', 'Import downloaded mods')}</button>
            <button class="nxtk-btn nxtk-btn-ghost nxtk-btn-icon" id="nxtk-import-info" title="${L('tipImportInfo', 'Info about importing')}">${svgIcon('info')}</button>
            <button class="nxtk-btn nxtk-btn-secondary" id="nxtk-wj-deck-import" ${ndc.wabbajackImport ? '' : 'hidden'}>${L('btnImportWabbajack', 'Import Wabbajack modlist')}</button>
            <button class="nxtk-btn nxtk-btn-ghost nxtk-btn-icon" id="nxtk-wj-info" ${ndc.wabbajackImport ? '' : 'hidden'} title="${L('tipWabbajackInfo', 'About Wabbajack import')}" aria-label="${L('tipWabbajackInfo', 'About Wabbajack import')}">${svgIcon('info')}</button>
          </div>
          <div class="nxtk-btn-row">
            <div class="nxtk-btn-split nxtk-grow">
              <button class="nxtk-btn nxtk-btn-primary nxtk-btn-wide nxtk-btn-collection" id="nxtk-dl-all">${L('deckDownloadAll', 'Download all mods')} <span class="nxtk-badge nxtk-badge-outline" id="nxtk-all-count"></span></button>
              <div class="nxtk-dropdown">
                <button type="button" class="nxtk-btn nxtk-btn-primary nxtk-btn-icon nxtk-btn-collection nxtk-btn-collection-toggle" id="nxtk-menu-toggle" aria-label="${L('ariaMoreDownloadOptions', 'More download options')}">${svgIcon('chevronDown')}</button>
                <div class="nxtk-dropdown-menu nxtk-selector-dropdown" id="nxtk-dl-menu">
                  <button class="nxtk-selector-item" id="nxtk-dl-mandatory">
                    <span class="nxtk-selector-copy">
                      <span class="nxtk-selector-title">${L('deckDownloadMandatory', 'Download mandatory')}</span>
                      <span class="nxtk-selector-hint">${L('deckDownloadMandatoryHint', 'Core files only')}</span>
                    </span>
                    <span class="nxtk-badge nxtk-badge-accent" id="nxtk-mand-count"></span>
                  </button>
                  <button class="nxtk-selector-item" id="nxtk-dl-optional">
                    <span class="nxtk-selector-copy">
                      <span class="nxtk-selector-title">${L('deckDownloadOptional', 'Download optional')}</span>
                      <span class="nxtk-selector-hint">${L('deckDownloadOptionalHint', 'Optional extras')}</span>
                    </span>
                    <span class="nxtk-badge nxtk-badge-accent" id="nxtk-opt-count"></span>
                  </button>
                  <button class="nxtk-selector-item" id="nxtk-select-mods">
                    <span class="nxtk-selector-copy">
                      <span class="nxtk-selector-title">${L('deckSelectMods', 'Select mods to download')}</span>
                      <span class="nxtk-selector-hint">${L('deckSelectModsHint', 'Manual pick list')}</span>
                    </span>
                  </button>
                  <button class="nxtk-selector-item" id="nxtk-history-view">
                    <span class="nxtk-selector-copy">
                      <span class="nxtk-selector-title">${L('deckHistoryView', 'Download history')}</span>
                      <span class="nxtk-selector-hint">${L('deckHistoryViewHint', 'Sent, downloaded, resend missing')}</span>
                    </span>
                  </button>
                  <button class="nxtk-selector-item" id="nxtk-update-collection">
                    <span class="nxtk-selector-copy">
                      <span class="nxtk-selector-title">${L('deckUpdateCollection', 'Update collection')}</span>
                      <span class="nxtk-selector-hint">${L('deckUpdateCollectionHint', 'Compare revisions')}</span>
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="nxtk-progress-area" id="nxtk-progress-area">
        <div class="nxtk-progress-head">
          <div class="nxtk-panel-label">${L('deckProgress', 'Progress')}</div>
          <span class="nxtk-badge nxtk-badge-outline">${L('deckAdaptivePacing', 'Adaptive Pacing')}</span>
        </div>
        <div class="nxtk-progress-row">
          <div class="nxtk-progress-bar-wrap" id="nxtk-progress-bar" role="progressbar"
               aria-label="${L('ariaProgress', 'Collection download progress')}"
               aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-valuetext="">
            <div class="nxtk-progress-fill" id="nxtk-progress-fill"></div>
            <div class="nxtk-progress-labels" aria-hidden="true">
              <span class="nxtk-progress-pct" id="nxtk-pct">0%</span>
              <span class="nxtk-progress-status" id="nxtk-status-text">${L('statusDownloading', 'Downloading...')}</span>
              <span class="nxtk-progress-count" id="nxtk-count">0/0</span>
            </div>
          </div>
          <div class="nxtk-progress-controls">
            <button class="nxtk-btn nxtk-btn-icon" id="nxtk-play-pause" title="${L('tipPauseResume', 'Pause/Resume')}" aria-label="${L('ariaPause', 'Pause download')}">${svgIcon('pause')}</button>
            <button class="nxtk-btn nxtk-btn-icon" id="nxtk-stop" title="${L('tipStop', 'Stop')}" aria-label="${L('ariaStop', 'Stop download')}">${svgIcon('stop')}</button>
          </div>
        </div>
        <div class="nxtk-paused-why" id="nxtk-paused-why" role="status" hidden></div>
        <div class="nxtk-sr-only" id="nxtk-progress-announce" role="status" aria-live="polite"></div>
        <div class="nxtk-progress-eta" id="nxtk-eta" hidden></div>
      </div>

      <div class="nxtk-log-wrap">
        <div class="nxtk-log-header">
          <button class="nxtk-log-toggle" id="nxtk-log-toggle" aria-expanded="false" aria-controls="nxtk-log-container">${svgIcon('chevronRight')} ${L('deckLogs', 'Logs')}</button>
          <div class="nxtk-log-caption">${L('deckLogsCaption', 'Live activity feed')}</div>
        </div>
        <div class="nxtk-log-container" id="nxtk-log-container" style="display:none"></div>
      </div>
    `;

    prepareToolkitSurface(deck);
    const $ = (sel) => deck.querySelector(sel);


    $('#nxtk-total-mods').textContent =
      NXTK.tPlural('deckModCount', ndc.mods.all.length, `${ndc.mods.all.length} mods`);
    showNewerRevisionBadge(ndc, deck);
    $('#nxtk-all-count').textContent = `${ndc.mods.all.length}`;
    $('#nxtk-mand-count').textContent = `${ndc.mods.mandatory.length}`;
    $('#nxtk-opt-count').textContent = `${ndc.mods.optional.length}`;

    const syncDownloadMethodUI = () => {
      deck.querySelectorAll('.nxtk-radio-label').forEach(label => {
        const input = label.querySelector('input[name="nxtk-dl-method"]');
        label.classList.toggle('nxtk-selected', !!input?.checked);
      });
    };

    ui.setDownloadMethod = (method) => {
      const normalized = Number(method);
      if (normalized !== DOWNLOAD_METHOD_VORTEX && normalized !== DOWNLOAD_METHOD_BROWSER) return;
      if (ndc.external && normalized === DOWNLOAD_METHOD_VORTEX) return;
      ndc.downloadMethod = normalized;
      deck.querySelectorAll('input[name="nxtk-dl-method"]').forEach((radio) => {
        radio.checked = Number(radio.value) === normalized;
      });
      syncDownloadMethodUI();
    };

    deck.querySelectorAll('input[name="nxtk-dl-method"]').forEach(r => {
      if (parseInt(r.value) === ndc.downloadMethod) r.checked = true;
      r.addEventListener('change', () => {
        ui.setDownloadMethod(parseInt(r.value));
        // A modlist forces its own method; saving it would change what a real collection does.
        if (!ndc.external) NexusExt.Storage.patchSetting('NDC_downloadMethod', ndc.downloadMethod);
      });
    });
    syncDownloadMethodUI();

    $('#nxtk-import-mods').addEventListener('click', () => {
      const input = createImportFileInput();
      input.addEventListener('change', () => runUiTask(async () => {
        const { names: fileNames, skipped } = await readImportSelection(input.files);
        const { matched: downloaded, unmatchedCount } = matchModsToFileNames(ndc.mods.all, fileNames);
        // Added to what is stored by the worker, so an entry a running queue writes meanwhile is kept.
        await NexusExt.Storage.mergeCollectionHistory({
          gameId: ndc.gameId,
          collectionId: ndc.collectionId,
          lists: {
            all: downloaded.map(m => m.historyId || m.fileId),
            mandatory: downloaded.filter(m => !m.optional).map(m => m.historyId || m.fileId),
            optional: downloaded.filter(m => m.optional).map(m => m.historyId || m.fileId)
          }
        });
        const summary = [
          NXTK.t('alertImportedMods', [String(downloaded.length), String(ndc.mods.all.length)],
            `Imported ${downloaded.length} of ${ndc.mods.all.length} collection mods into history.`)
        ];
        // Issue #42's alert said "0 selected files did not match this collection."
        if (unmatchedCount) {
          summary.push(NXTK.tPlural('alertUnmatchedFiles', unmatchedCount,
            `${unmatchedCount} selected file${unmatchedCount === 1 ? '' : 's'} did not match this collection.`));
        }
        if (skipped) summary.push(importSkippedNotice());
        await nxtkAlert(summary.join('\n'));
      }, { context: 'Importing downloaded mods', title: NXTK.t('dlgImportTitle', null, 'Import Downloaded Mods') }));
      input.click();
    });

    $('#nxtk-import-info').addEventListener('click', () => {
      showImportInfoModal(ndc.gameId);
    });

    $('#nxtk-wj-deck-import')?.addEventListener('click', () => kit.withWabbajack((wabbajack) => wabbajack.importModlist()));
    $('#nxtk-wj-info')?.addEventListener('click', () => kit.withWabbajack((wabbajack) => wabbajack.showInfo()));
    // With the import offered, its bundle is fetched now: a file picker only opens while the click still counts.
    if (ndc.wabbajackImport) kit.preloadBundle('wabbajack');

    const menu = $('#nxtk-dl-menu');
    const menuController = bindDropdownToggle($('#nxtk-menu-toggle'), menu, { portal: true });

    // The clicked button stays busy from the click until the progress deck opens, or the start is refused.
    let startingButton = null;
    const setStarting = (button) => {
      if (!button) return;
      startingButton = button;
      button.disabled = true;
      button.classList.add('nxtk-btn-loading');
      button.setAttribute('aria-busy', 'true');
    };
    const endStarting = () => {
      if (!startingButton) return;
      startingButton.disabled = false;
      startingButton.classList.remove('nxtk-btn-loading');
      startingButton.removeAttribute('aria-busy');
      startingButton = null;
    };

    const startCollectionDownload = async (mods, type, button, options = {}) => {
      menuController?.close();
      if (!await confirmLargeRun(mods)) return;
      setStarting(button);
      runUiTask(
        () => ndc.downloadMods(mods, type, options).finally(endStarting),
        { context: 'Starting collection download', title: NXTK.t('dlgCollectionIssue', null, 'Collection download issue') }
      );
    };
    $('#nxtk-dl-all').addEventListener('click', (event) => startCollectionDownload(ndc.mods.all, 'all', event.currentTarget));
    $('#nxtk-dl-mandatory').addEventListener('click', (event) => startCollectionDownload(ndc.mods.mandatory, 'mandatory', event.currentTarget));
    $('#nxtk-dl-optional').addEventListener('click', (event) => startCollectionDownload(ndc.mods.optional, 'optional', event.currentTarget));
    // Menu actions run after the menu has closed and its portal is gone, and a failure is shown
    // instead of leaving the click with no visible result.
    const fromMenu = (label, open) => (event) => {
      event?.preventDefault?.();
      menuController?.close();
      setTimeout(() => {
        try {
          const result = open();
          if (result && typeof result.catch === 'function') result.catch((cause) => menuActionFailed(label, cause));
        } catch (cause) {
          menuActionFailed(label, cause);
        }
      }, 0);
    };
    const menuActionFailed = (label, cause) => {
      NXTK.noteActivity?.('error', [`${label} failed: ${cause?.message || cause}`]);
      NexusExt.UI?.showError?.((NexusExt.Errors?.fromException?.(cause, { context: label }) || { code: 'unknown', message: String(cause?.message || cause) }), { title: NXTK.t('dlgCollectionIssue', null, 'Collection download issue') });
    };
    $('#nxtk-select-mods').addEventListener('click', fromMenu('Opening the mod picker', () => showSelectModsModal(ndc)));
    $('#nxtk-update-collection').addEventListener('click', fromMenu('Opening the update check', () => showUpdateModal(ndc)));
    // Read from storage first: a read that fails (the extension updated meanwhile) is shown, not lost.
    $('#nxtk-history-view').addEventListener('click', fromMenu('Opening the download history', () => showHistoryView(ndc, {
      onResend: (mods) => {
        if (!mods.length) return;
        // Only the missing files are queued, so the "downloaded mods found" question is not asked again.
        ndc.skipHistoryPromptOnce = true;
        startCollectionDownload(mods, 'all', null, { partial: true });
      }
    })));

    $('#nxtk-play-pause').addEventListener('click', () => {
      if (ndc.runStatus === STATUS_STOPPED || ndc.runStatus === STATUS_FINISHED) return;
      const pausing = ndc.runStatus !== STATUS_PAUSED;
      ndc.setPaused?.(pausing);
      ui.setDownloadStatus(pausing ? 'paused' : 'running');
    });
    $('#nxtk-stop').addEventListener('click', () => {
      ndc.stopDownload?.();
      ndc.runStatus = STATUS_STOPPED;
      $('#nxtk-status-text').textContent = statusLabel(STATUS_STOPPED);
      $('#nxtk-progress-area').dataset.runState = 'stopped';
      showPausedWhy();
    });

    const logContainer = $('#nxtk-log-container');
    const logToggle = $('#nxtk-log-toggle');
    const setLogsOpen = (open) => {
      state.logHidden = !open;
      logContainer.style.display = open ? '' : 'none';
      logToggle.classList.toggle('nxtk-expanded', open);
      logToggle.setAttribute('aria-expanded', String(open));
    };
    logToggle.addEventListener('click', () => {
      setLogsOpen(state.logHidden);
    });
    ui.openLogs = () => setLogsOpen(true);

    const MAX_LOG_ROWS = 300;
    let logScrollFrame = 0;
    let lastLogDay = '';
    const appendLogRow = (type, applyMessage) => {
      // A long run crosses midnight; a date line keeps the bare clock times unambiguous.
      const now = new Date();
      const day = now.toDateString();
      if (lastLogDay && day !== lastLogDay) {
        const divider = document.createElement('div');
        divider.className = 'nxtk-log-row nxtk-log-day';
        divider.textContent = `— ${now.toLocaleDateString(NXTK.uiLocale?.() || undefined, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' })} —`;
        logContainer.appendChild(divider);
      }
      lastLogDay = day;
      const row = document.createElement('div');
      row.className = 'nxtk-log-row';
      if (type === 'error') row.classList.add('nxtk-log-error');
      if (type === 'info') row.classList.add('nxtk-log-info');

      const time = document.createElement('span');
      time.className = 'nxtk-log-time';
      time.textContent = `[${now.toLocaleTimeString(NXTK.uiLocale?.() || undefined)}]`;
      const message = document.createElement('span');
      message.className = 'nxtk-log-msg';
      applyMessage(message);
      row.append(time, message);

      logContainer.appendChild(row);
      while (logContainer.childElementCount > MAX_LOG_ROWS) {
        logContainer.firstElementChild.remove();
      }
      if (type === 'error') setLogsOpen(true);
      if (!logScrollFrame) {
        logScrollFrame = requestAnimationFrame(() => {
          logScrollFrame = 0;
          logContainer.scrollTop = logContainer.scrollHeight;
        });
      }
      return row;
    };

    ui.logText = (text, type) => appendLogRow(type, (node) => {
      node.textContent = String(text ?? '');
    });

    ui.log = (message, type) => appendLogRow(type, (node) => {
      NXTK.setSafeHtml(node, message);
    });

    ui.incrementProgress = () => {
      state.progress++;
      renderProgress();
    };

    ui.setProgress = (progress, count = state.modsCount) => {
      const nextCount = Math.max(0, Number(count) || 0);
      const nextProgress = Math.max(0, Number(progress) || 0);
      state.modsCount = nextCount;
      state.progress = nextCount ? Math.min(nextProgress, nextCount) : nextProgress;
      renderProgress();
    };

    // Nothing is shown until a finished file has been timed, so the figure is always
    // something this run actually measured rather than a guess from a setting.
    ui.setTimeLeft = (seconds) => {
      const row = $('#nxtk-eta');
      if (!row) return;
      const value = Math.round(Number(seconds) || 0);
      if (value <= 0) {
        row.hidden = true;
        row.textContent = '';
        return;
      }
      row.hidden = false;
      const label = NXTK.formatEta ? NXTK.formatEta(value) : formatDuration(value);
      row.textContent = NXTK.t('deckTimeLeft', [label], `About ${label} left`);
    };

    const setRunState = (runState) => {
      $('#nxtk-progress-area').dataset.runState = runState;
    };

    const announce = (text) => {
      $('#nxtk-progress-announce').textContent = text;
    };

    // Why a run paused itself, under its progress bar. The run tells the status first and the reason right
    // after it, so this looks when both are there.
    const showPausedWhy = () => queueMicrotask(() => {
      const why = $('#nxtk-paused-why');
      const text = ndc.runStatus === STATUS_PAUSED ? NXTK.pausedReasonText(ndc.pausedFor) : '';
      if (why.textContent !== text) why.textContent = text;
      why.hidden = !text;
    });

    ui.setDownloadStatus = (status) => {
      showPausedWhy();
      const normalized = status === 'paused' || status === STATUS_PAUSED
        ? STATUS_PAUSED
        : STATUS_DOWNLOADING;
      if (ndc.runStatus === normalized) return;
      if (ndc.runStatus === STATUS_STOPPED || ndc.runStatus === STATUS_FINISHED) return;
      ndc.runStatus = normalized;
      const paused = normalized === STATUS_PAUSED;
      const button = $('#nxtk-play-pause');
      button.innerHTML = paused ? svgIcon('play') : svgIcon('pause');
      button.setAttribute('aria-label', paused
        ? NXTK.t('ariaResume', null, 'Resume download')
        : NXTK.t('ariaPause', null, 'Pause download'));
      $('#nxtk-status-text').textContent = statusLabel(normalized);
      setRunState(paused ? 'paused' : 'running');
      announce(paused
        ? NXTK.t('annPaused', null, 'Download paused.')
        : NXTK.t('annResumed', null, 'Download resumed.'));
    };

    // The run waits for the person (the browser's own question about Vortex), or goes on again.
    ui.setWaiting = (waiting) => {
      if (!state.running) return;
      $('#nxtk-status-text').textContent = waiting
        ? NXTK.t('outcomeBlocked', null, 'Action required')
        : statusLabel(ndc.runStatus);
    };

    ui.startDownload = (count, { resumed = false } = {}) => {
      endStarting();
      state.running = true;
      menuController?.close();
      state.modsCount = count;
      state.progress = 0;
      ndc.runStatus = STATUS_DOWNLOADING;
      renderProgress();
      $('#nxtk-buttons-area').style.display = 'none';
      $('#nxtk-download-method-panel').style.display = 'none';
      $('#nxtk-progress-area').classList.add('nxtk-active');
      setRunState('running');
      const button = $('#nxtk-play-pause');
      button.innerHTML = svgIcon('pause');
      button.setAttribute('aria-label', NXTK.t('ariaPause', null, 'Pause download'));
      $('#nxtk-status-text').textContent = statusLabel(STATUS_DOWNLOADING);
      if (resumed) {
        announce(NXTK.tPlural('annReconnected', count,
          `Reconnected to a download in progress: ${count} mods.`));
        return;
      }
      if (ndc.downloadMethod === DOWNLOAD_METHOD_VORTEX) {
        const notice = NXTK.t('logVortexNotice', null,
          'Vortex must be running. Files are recorded once sent to it — the browser cannot see whether Vortex actually received them.');
        announce(notice);
        ui.logText(notice, 'info');
        return;
      }
      announce(NXTK.tPlural('annStarted', count, `Download started: ${count} mods.`));
      ui.logText(NXTK.t('logDownloadStarted', null, 'Download started.'), 'info');
    };

    ui.endDownload = (outcome = 'finished') => {
      ui.setTimeLeft?.(0);
      state.running = false;
      const vortexHandoff = ndc.downloadMethod === DOWNLOAD_METHOD_VORTEX;
      const outcomes = {
        finished: {
          status: STATUS_FINISHED,
          label: vortexHandoff
            ? NXTK.t('toastSentToVortex', null, 'Sent to Vortex')
            : statusLabel(STATUS_FINISHED),
          message: vortexHandoff
            ? NXTK.t('toastSentToVortex', null, 'Sent to Vortex')
            : NXTK.t('logDownloadFinished', null, 'Download finished.')
        },
        partial: {
          status: STATUS_FINISHED,
          label: NXTK.t('outcomePartial', null, 'Completed with errors'),
          // Files sent to Vortex are not marked as downloaded, so a new run sends them again.
          message: vortexHandoff
            ? NXTK.t('logSentPartial', null, 'Some files were not sent to Vortex. If you run it again, Vortex skips the files it already has.')
            : NXTK.t('logDownloadPartial', null, 'Download completed with errors. Retrying will skip successful files.')
        },
        stopped: {
          status: STATUS_STOPPED,
          label: statusLabel(STATUS_STOPPED),
          message: NXTK.t('logDownloadStopped', null, 'Download stopped.')
        },
        requires_login: {
          status: STATUS_STOPPED,
          label: NXTK.t('dlgSignInRequired', null, 'Sign in required'),
          message: NXTK.t('logDownloadNeedsLogin', null, 'Download paused until you sign in.')
        },
        blocked: {
          status: STATUS_STOPPED,
          label: NXTK.t('outcomeBlocked', null, 'Action required'),
          message: NXTK.t('logDownloadBlocked', null, 'Download paused. Follow the error instructions before retrying.')
        },
        error: {
          status: STATUS_STOPPED,
          label: NXTK.t('outcomeFailed', null, 'Failed'),
          message: NXTK.t('logDownloadError', null, 'Download ended with an error.')
        }
      };
      const result = outcomes[outcome] || outcomes.error;
      ndc.runStatus = result.status;
      showPausedWhy();
      $('#nxtk-status-text').textContent = result.label;
      setRunState('done');
      $('#nxtk-buttons-area').style.display = '';
      $('#nxtk-download-method-panel').style.display = '';
      announce(NXTK.t('annOutcome', [result.label, progressText()],
        `${result.label}. ${state.progress} of ${state.modsCount} mods.`));
      ui.logText(result.message, outcome === 'error' ? 'error' : 'info');

      if (ndc.external && (outcome === 'finished' || outcome === 'partial')) {
        const folder = ndc.landedIn || ndc.downloadFolder || '';
        ui.logText(NXTK.t('wjDoneNextSteps', [folder],
          `In Wabbajack, set the Downloads folder to ${folder} and start the install. `
          + 'It checks every file and only fetches what is still missing.'), 'info');
      }
    };

    function renderProgress() {
      const pct = state.modsCount ? ((state.progress / state.modsCount) * 100).toFixed(1) : '0';
      $('#nxtk-progress-fill').style.width = pct + '%';
      $('#nxtk-pct').textContent = pct + '%';
      $('#nxtk-count').textContent = `${state.progress}/${state.modsCount}`;
      const bar = $('#nxtk-progress-bar');
      bar.setAttribute('aria-valuenow', pct);
      bar.setAttribute('aria-valuetext', progressText());
    }

    function progressText() {
      return NXTK.tPlural('progressOfTotal', state.modsCount,
        `${state.progress} of ${state.modsCount} mods`,
        [String(state.progress), String(state.modsCount)]);
    }

    function statusLabel(status) {
      if (ndc.downloadMethod === DOWNLOAD_METHOD_VORTEX) {
        if (status === STATUS_DOWNLOADING) {
          return NXTK.t('btnStateSendingVortex', null, 'Sending to Vortex…');
        }
        if (status === STATUS_FINISHED) {
          return NXTK.t('toastSentToVortex', null, 'Sent to Vortex');
        }
      }
      const keys = {
        [STATUS_DOWNLOADING]: 'statusDownloading',
        [STATUS_PAUSED]: 'statusPaused',
        [STATUS_FINISHED]: 'statusFinished',
        [STATUS_STOPPED]: 'statusStopped'
      };
      return NXTK.t(keys[status], null, STATUS_TEXT[status]);
    }

    ndc.ui = ui;
    deckOwners.set(deck, ndc);
    return deck;
  }

  // Update badge plus, when enabled, Endorse/Track buttons for one row of the mod list, built as DOM.
  function modExtrasNodes(ndc, mod) {
    const nodes = [];
    if (ndc.useOfficialApi && NexusExt.NDC?.updateAvailable?.(mod)) {
      const latest = String(mod.api?.version || mod.file?.mod?.version || '');
      const tag = document.createElement('span');
      tag.className = 'nxtk-tag nxtk-tag-update';
      tag.title = NXTK.t('tipUpdateAvailable', [latest], `Version ${latest} is on Nexus; this collection allows updating.`);
      tag.textContent = NXTK.t('badgeUpdateAvailable', null, 'Update available');
      nodes.push(tag);
    }
    const uid = String(mod.api?.uid || '');
    if (ndc.useOfficialApi && ndc.showModActions && !ndc.external && /^\d{1,20}$/.test(uid)) {
      const button = (on, onAction, offAction, onLabel, offLabel) => {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = `nxtk-mini-btn${on ? ' nxtk-on' : ''}`;
        el.dataset.modAction = on ? onAction : offAction;
        el.dataset.modUid = uid;
        el.setAttribute('aria-pressed', String(on));
        el.textContent = on ? onLabel : offLabel;
        return el;
      };
      nodes.push(button(mod.api.viewerEndorsed === true, 'abstain', 'endorse',
        NXTK.t('btnEndorsed', null, 'Endorsed'), NXTK.t('btnEndorse', null, 'Endorse')));
      nodes.push(button(mod.api.viewerTracked === true, 'untrack', 'track',
        NXTK.t('btnTracked', null, 'Tracked'), NXTK.t('btnTrack', null, 'Track')));
    }
    return nodes;
  }

  function fillModExtras(ndc, item, mod) {
    const extra = item?.querySelector('.nxtk-ml-extra');
    if (!extra || !mod) return;
    extra.replaceChildren(...modExtrasNodes(ndc, mod));
    extra.querySelectorAll('button').forEach((button) => { button.tabIndex = item.tabIndex; });
  }

  // Runs only from a click on one of those buttons. One request, no retries, state from the answer.
  async function runModAction(ndc, button, modsByEntryId) {
    const api = ndc.api?.();
    const action = button.dataset.modAction;
    const uid = button.dataset.modUid;
    if (!api || !action || !uid || button.disabled) return;
    button.disabled = true;
    let result;
    try {
      result = await api.modAction(action, uid);
    } catch (cause) {
      // A request that failed in an unexpected way is still an answer: the button comes back and says so.
      result = { ok: false, message: String(cause?.message || cause || '') };
    } finally {
      button.disabled = false;
    }
    const item = button.closest('.nxtk-mod-item');
    const mod = item && modsByEntryId.get(item.dataset.fileId);
    if (!result.ok) {
      const reason = result.message || NexusExt.Errors?.toLogMessage?.(result.error) || '';
      nxtkAlert(NXTK.t('modActionFailed', [reason], `Nexus did not accept that: ${reason}`));
      return;
    }
    if (mod?.api) {
      if (action === 'endorse' || action === 'abstain') mod.api.viewerEndorsed = action === 'endorse';
      if (action === 'track' || action === 'untrack') mod.api.viewerTracked = action === 'track';
      fillModExtras(ndc, item, mod);
    }
  }

  // A link to the newest published revision when the page shows an older one.
  function showNewerRevisionBadge(ndc, deck) {
    if (!ndc.useOfficialApi || ndc.external || typeof ndc.newerRevision !== 'function') return;
    ndc.newerRevision().then((rev) => {
      const title = deck.querySelector('.nxtk-deck-title');
      if (!rev || !title || title.querySelector('.nxtk-badge-new')) return;
      const number = String(rev.revisionNumber);
      const link = document.createElement('a');
      link.className = 'nxtk-badge nxtk-badge-new';
      link.href = `https://www.nexusmods.com/${encodeURIComponent(ndc.gameId)}/collections/${encodeURIComponent(ndc.collectionId)}/revisions/${encodeURIComponent(number)}`;
      link.textContent = NXTK.t('badgeNewRevision', [number], `Revision ${number} available`);
      title.appendChild(link);
    }).catch(() => {});
  }

  function showSelectModsModal(ndc) {
    const { modal, close } = openModal({
      id: 'nxtk-select-modal',
      className: 'nxtk-modal',
      html: `
      <div class="nxtk-modal-header">
        <div class="nxtk-modal-title">${L('dlgSelectTitle', 'Select Mods')}</div>
        <div class="nxtk-modal-header-actions">
          <span class="nxtk-badge nxtk-badge-accent" id="nxtk-sel-count"></span>
          <div class="nxtk-dropdown">
            <button type="button" class="nxtk-btn nxtk-btn-secondary nxtk-btn-icon" id="nxtk-sel-opts-toggle" aria-label="${L('ariaSelectionOptions', 'Selection options')}">${svgIcon('dots')}</button>
            <div class="nxtk-dropdown-menu" id="nxtk-sel-opts-menu">
              <button class="nxtk-dropdown-item" id="nxtk-sel-all">${L('selSelectAll', 'Select all')} ${svgIcon('checkAll')}</button>
              <button class="nxtk-dropdown-item" id="nxtk-desel-all">${L('selDeselectAll', 'Deselect all')} ${svgIcon('close')}</button>
              <button class="nxtk-dropdown-item" id="nxtk-invert-sel">${L('selInvert', 'Invert selection')} ${svgIcon('invert')}</button>
              <div class="nxtk-dropdown-sep"></div>
              <button class="nxtk-dropdown-item" id="nxtk-export-sel">${L('selExport', 'Export selection')} ${svgIcon('exportIcon')}</button>
              <button class="nxtk-dropdown-item" id="nxtk-import-sel">${L('selImport', 'Import selection')} ${svgIcon('importIcon')}</button>
              <div class="nxtk-dropdown-sep"></div>
              <button class="nxtk-dropdown-item" id="nxtk-import-dl-mods">${L('deckImportMods', 'Import downloaded mods')} ${svgIcon('importIcon')}</button>
            </div>
          </div>
          <button class="nxtk-modal-close" data-close aria-label="${L('ariaClose', 'Close')}">&times;</button>
        </div>
      </div>
      <div class="nxtk-mods-toolbar">
        <input type="search" class="nxtk-search-input" placeholder="${L('selSearchPlaceholder', 'Search mods...')}" id="nxtk-mod-search">
        <select class="nxtk-native-select-hidden nxtk-sort-select" id="nxtk-mod-sort">
          <option value="mod_name_asc">${L('sortModAsc', 'Mod name A-Z')}</option>
          <option value="mod_name_desc">${L('sortModDesc', 'Mod name Z-A')}</option>
          <option value="file_name_asc">${L('sortFileAsc', 'File name A-Z')}</option>
          <option value="file_name_desc">${L('sortFileDesc', 'File name Z-A')}</option>
          <option value="size_asc">${L('sortSizeAsc', 'Size ascending')}</option>
          <option value="size_desc">${L('sortSizeDesc', 'Size descending')}</option>
        </select>
        <div class="nxtk-custom-select nxtk-sort-custom-select">
          <button type="button" class="nxtk-custom-select-trigger" id="nxtk-mod-sort-trigger">
            <span data-select-label>${L('sortModAsc', 'Mod name A-Z')}</span>
            ${svgIcon('chevronDown')}
          </button>
          <div class="nxtk-dropdown-menu nxtk-custom-select-menu" id="nxtk-mod-sort-menu"></div>
        </div>
      </div>
      <div class="nxtk-mod-list-header">
        <span class="nxtk-ml-idx">#</span>
        <span class="nxtk-ml-name">${L('colModName', 'Mod name')}</span>
        <span class="nxtk-ml-file">${L('colFileName', 'File name')}</span>
        <span class="nxtk-ml-size">${L('colSize', 'Size')}</span>
        <span class="nxtk-ml-req">${L('colType', 'Type')}</span>
      </div>
      <div class="nxtk-mod-list" id="nxtk-mod-list" role="grid" aria-multiselectable="true" aria-label="${L('dlgSelectTitle', 'Select Mods')}"></div>
      <div class="nxtk-modal-footer">
        <button class="nxtk-btn nxtk-btn-secondary" data-close>${L('btnCancel', 'Cancel')}</button>
        <button class="nxtk-btn nxtk-btn-primary" id="nxtk-dl-selected">${L('selDownloadSelected', 'Download selected')}</button>
      </div>
    `
    });

    const $ = (sel) => modal.querySelector(sel);
    const listEl = $('#nxtk-mod-list');
    const countBadge = $('#nxtk-sel-count');
    let lastChecked = null;
    const modEntryId = (mod) => String(mod.historyId || mod.file.fileId);
    const modsByEntryId = new Map(ndc.mods.all.map((mod) => [modEntryId(mod), mod]));

    // What the search shows. Choosing many at once acts on these only: "Select all" must not queue mods the
    // list is hiding.
    const shownItems = () => [...listEl.children].filter((el) => el.style.display !== 'none');

    const choose = (item, on) => {
      item.classList.toggle('nxtk-selected', on);
      item.setAttribute('aria-selected', String(on));
    };
    const isChosen = (item) => item.classList.contains('nxtk-selected');

    // One Tab stop for the whole list, on the row the keyboard is at (or would come to).
    let current = null;
    const setCurrent = (item) => {
      const reach = (row, tabIndex) => {
        row.tabIndex = tabIndex;
        row.querySelectorAll('button').forEach((button) => { button.tabIndex = tabIndex; });
      };
      if (current) reach(current, -1);
      current = item || null;
      if (current) reach(current, 0);
    };

    function updateCount() {
      const c = listEl.querySelectorAll('.nxtk-mod-item.nxtk-selected').length;
      countBadge.textContent = NXTK.tPlural('selSelectedCount', c, `${c} mods selected`);
    }

    function renderList(mods) {
      const rows = mods.map((mod, i) => {
        const modName = mod.file.mod.name;
        const fileName = mod.file.name;
        const size = convertSize(mod.file.size);
        const tag = mod.optional
          ? NXTK.t('tagOptional', null, 'Optional')
          : NXTK.t('tagMandatory', null, 'Mandatory');
        const search = `#${i + 1} ${modName} ${fileName} ${size} ${tag}`
          .replace(/\s+/g, ' ').trim().toLowerCase();
        return `<div class="nxtk-mod-item" role="row" tabindex="-1" aria-selected="false" data-file-id="${escapeHtml(modEntryId(mod))}" data-nexus-file-id="${escapeHtml(mod.file.fileId)}" data-search="${escapeHtml(search)}">`
          + `<span class="nxtk-ml-idx" role="gridcell">#${i + 1}</span>`
          + `<span class="nxtk-ml-name" role="gridcell"><span class="nxtk-ml-name-text">${escapeHtml(modName)}</span><span class="nxtk-ml-extra"></span></span>`
          + `<span class="nxtk-ml-file" role="gridcell">${escapeHtml(fileName)}</span>`
          + `<span class="nxtk-ml-size" role="gridcell">${escapeHtml(size)}</span>`
          + `<span class="nxtk-ml-req" role="gridcell"><span class="nxtk-tag ${mod.optional ? 'nxtk-tag-optional' : 'nxtk-tag-mandatory'}">${escapeHtml(tag)}</span></span>`
          + '</div>';
      });
      listEl.innerHTML = rows.join('');
      listEl.querySelectorAll('.nxtk-mod-item').forEach((item) => fillModExtras(ndc, item, modsByEntryId.get(item.dataset.fileId)));
      lastChecked = null;
      current = null;
      setCurrent(listEl.firstElementChild);
    }

    // One press on a row, by mouse or by keyboard; with Shift, everything from the last one to here.
    function press(item, range) {
      const on = !isChosen(item);
      const items = shownItems();
      const from = range && lastChecked ? items.indexOf(lastChecked) : -1;
      const to = items.indexOf(item);
      if (from === -1) choose(item, on);
      else items.slice(Math.min(from, to), Math.max(from, to) + 1).forEach((el) => choose(el, on));
      lastChecked = item;
      updateCount();
    }

    listEl.addEventListener('click', (event) => {
      const actionButton = event.target.closest('[data-mod-action]');
      if (actionButton && listEl.contains(actionButton)) {
        event.preventDefault();
        event.stopPropagation();
        runModAction(ndc, actionButton, modsByEntryId);
        return;
      }
      const item = event.target.closest('.nxtk-mod-item');
      if (!item || !listEl.contains(item)) return;
      setCurrent(item);
      press(item, event.shiftKey);
    });
    listEl.addEventListener('keydown', (event) => {
      const item = event.target;
      if (!item.matches('.nxtk-mod-item')) return;
      const items = shownItems();
      const at = items.indexOf(item);
      const to = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: at + 10, PageUp: at - 10, Home: 0, End: items.length - 1 }[event.key];
      if (to !== undefined) {
        const next = items[Math.min(items.length - 1, Math.max(0, to))];
        setCurrent(next);
        next.focus();
      } else if (event.key === ' ' || event.key === 'Enter') press(item, event.shiftKey);
      else return;
      event.preventDefault();
    });

    renderList(ndc.mods.all);
    // Versions and endorse/track state arrive from the API after the list is on screen; patch them in
    // place so selection is kept.
    ndc.ensureApiDetails?.().then((described) => {
      if (!described || !modal.isConnected) return;
      listEl.querySelectorAll('.nxtk-mod-item').forEach((item) => fillModExtras(ndc, item, modsByEntryId.get(item.dataset.fileId)));
    });

    const optsMenu = $('#nxtk-sel-opts-menu');
    bindDropdownToggle($('#nxtk-sel-opts-toggle'), optsMenu);

    bindCustomSelect({
      select: $('#nxtk-mod-sort'),
      trigger: $('#nxtk-mod-sort-trigger'),
      menu: $('#nxtk-mod-sort-menu'),
      placeholder: 'Mod name A-Z'
    });

    $('#nxtk-sel-all').addEventListener('click', () => { shownItems().forEach(el => choose(el, true)); updateCount(); });
    $('#nxtk-desel-all').addEventListener('click', () => { shownItems().forEach(el => choose(el, false)); updateCount(); });
    $('#nxtk-invert-sel').addEventListener('click', () => { shownItems().forEach(el => choose(el, !isChosen(el))); updateCount(); });

    $('#nxtk-export-sel').addEventListener('click', () => {
      const selected = [];
      listEl.querySelectorAll('.nxtk-mod-item.nxtk-selected').forEach(el => {
        const mod = modsByEntryId.get(el.dataset.fileId);
        if (mod) selected.push(mod);
      });
      if (!selected.length) { nxtkAlert(NXTK.t('alertPickOneToExport', null, 'Select at least one mod to export.')); return; }
      const payload = {
        schema: SELECTION_SCHEMA_VERSION,
        gameId: ndc.gameId,
        collectionId: ndc.collectionId,
        fileIds: selected.map((mod) => mod.historyId || mod.file.fileId),
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `nxtk_selection_${ndc.gameId}_${ndc.collectionId}_${Date.now()}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    });

    $('#nxtk-import-sel').addEventListener('click', () => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json';
      input.addEventListener('change', () => {
        const file = input.files?.[0];
        if (!file) return;
        if (file.size > MAX_SELECTION_FILE_BYTES) {
          nxtkAlert(NXTK.t('alertSelectionTooLarge', [String(Math.round(MAX_SELECTION_FILE_BYTES / 1024))],
            `Selection file is too large (limit ${Math.round(MAX_SELECTION_FILE_BYTES / 1024)} KB).`));
          return;
        }
        const reader = new FileReader();
        reader.onerror = () => nxtkAlert(NXTK.t('alertSelectionUnreadable', null, 'Selection file could not be read.'));
        reader.onload = () => {
          const selection = parseSelectionFile(reader.result);
          if (!selection) {
            nxtkAlert(NXTK.t('alertSelectionInvalid', null, 'Selection file is not a valid NexusMods Bypass selection.'));
            return;
          }
          const { fileIds } = selection;
          const foreign = (selection.gameId && selection.gameId !== ndc.gameId)
            || (selection.collectionId && selection.collectionId !== ndc.collectionId);

          const wanted = new Set(fileIds.map((id) => String(id)));
          let matched = 0;
          Array.from(listEl.children).forEach((child) => {
            if (!wanted.has(child.dataset.fileId) && !wanted.has(child.dataset.nexusFileId)) return;
            choose(child, true);
            matched += 1;
          });
          updateCount();
          const notes = [];
          if (foreign) {
            const from = selection.gameId || '?';
            const slug = selection.collectionId || '?';
            notes.push(NXTK.t('alertSelectionForeign', [from, slug],
              `This file was exported from a different collection (${from}/${slug}).`));
          }
          if (matched < fileIds.length) {
            notes.push(NXTK.t('alertSelectionRest', null, 'The rest are not in this collection revision.'));
          }
          nxtkAlert(`${NXTK.t('alertImportedIds', [String(matched), String(fileIds.length)], `Imported ${matched} of ${fileIds.length} file IDs.`)}${notes.length ? `\n${notes.join('\n')}` : ''}`);
        };
        reader.readAsText(file);
      });
      input.click();
    });

    $('#nxtk-import-dl-mods').addEventListener('click', () => {
      const input = createImportFileInput();
      input.addEventListener('change', () => runUiTask(async () => {
        const { names: fileNames, skipped } = await readImportSelection(input.files);
        if (!fileNames.length) {
          if (skipped) nxtkAlert(importSkippedNotice());
          return;
        }
        const { matched } = matchModsToFileNames(ndc.mods.all, fileNames);
        const downloadedIds = new Set(matched.map(modEntryId));
        listEl.querySelectorAll('.nxtk-mod-item').forEach(el => {
          choose(el, !downloadedIds.has(el.dataset.fileId));
        });
        updateCount();
        const notDl = listEl.querySelectorAll('.nxtk-mod-item.nxtk-selected').length;
        const summary = [notDl
          ? NXTK.tPlural('alertSelectedNotDownloaded', notDl, `Selected ${notDl} mods not yet downloaded.`)
          : NXTK.t('alertAllDownloaded', null, 'All mods already downloaded.')];
        if (skipped) summary.push(importSkippedNotice());
        nxtkAlert(summary.join('\n'));
      }, { context: 'Importing downloaded mods', title: NXTK.t('dlgImportTitle', null, 'Import Downloaded Mods') }));
      input.click();
    });

    let searchTimer = null;
    const applySearch = (query) => {
      const q = query.replace(/\s+/g, ' ').trim().toLowerCase();
      listEl.querySelectorAll('.nxtk-mod-item').forEach(el => {
        const text = el.dataset.search || el.textContent.toLowerCase();
        el.style.display = !q || text.includes(q) ? '' : 'none';
      });
      if (current?.style.display === 'none') setCurrent(shownItems()[0] || current);
    };
    $('#nxtk-mod-search').addEventListener('input', (e) => {
      const value = e.target.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => applySearch(value), 120);
    });

    $('#nxtk-mod-sort').addEventListener('change', (e) => {
      const mods = [...ndc.mods.all];
      const sortMap = {
        mod_name_asc: (a, b) => nameCollator.compare(a.file.mod.name, b.file.mod.name),
        mod_name_desc: (a, b) => nameCollator.compare(b.file.mod.name, a.file.mod.name),
        file_name_asc: (a, b) => nameCollator.compare(a.file.name, b.file.name),
        file_name_desc: (a, b) => nameCollator.compare(b.file.name, a.file.name),
        size_asc: (a, b) => a.file.size - b.file.size,
        size_desc: (a, b) => b.file.size - a.file.size
      };
      mods.sort(sortMap[e.target.value]);
      const selectedIds = new Set();
      listEl.querySelectorAll('.nxtk-mod-item.nxtk-selected').forEach(el => selectedIds.add(el.dataset.fileId));
      renderList(mods);
      listEl.querySelectorAll('.nxtk-mod-item').forEach(el => {
        if (selectedIds.has(el.dataset.fileId)) choose(el, true);
      });
      applySearch($('#nxtk-mod-search').value);
      updateCount();
    });

    $('#nxtk-dl-selected').addEventListener('click', async () => {
      const selected = [];
      listEl.querySelectorAll('.nxtk-mod-item.nxtk-selected').forEach(el => {
        const mod = modsByEntryId.get(el.dataset.fileId);
        if (mod) selected.push(mod);
      });
      if (!selected.length) { nxtkAlert(NXTK.t('alertPickOneMod', null, 'Select at least one mod.')); return; }
      close();
      if (!await confirmLargeRun(selected)) return;
      runUiTask(
        () => ndc.downloadMods(selected),
        { context: 'Downloading selected mods', title: NXTK.t('dlgCollectionIssue', null, 'Collection download issue') }
      );
    });

  }

  const SELECTION_SCHEMA_VERSION = 1;
  const MAX_SELECTION_FILE_BYTES = 512 * 1024;
  const MAX_SELECTION_IDS = 10000;

  function toSelectionId(value) {
    if (typeof value === 'number' && Number.isInteger(value) && value > 0 && value < 1e12) return value;
    if (typeof value !== 'string') return null;
    const text = value.trim();
    const parts = text.split(':');
    if ((parts.length === 1 || parts.length === 2)
      && parts.every((part) => /^\d{1,12}$/.test(part) && Number(part) > 0 && Number(part) < 1e12)) {
      return text;
    }
    return null;
  }

  function readSelectionLabel(value) {
    const text = String(value ?? '').trim();
    return /^[\w.-]{1,64}$/.test(text) ? text : '';
  }

  function parseSelectionFile(raw) {
    let parsed;
    try {
      parsed = JSON.parse(String(raw ?? ''));
    } catch (_) {
      return null;
    }

    let candidates;
    let gameId = '';
    let collectionId = '';
    if (Array.isArray(parsed)) {
      candidates = parsed.map((entry) => (entry && typeof entry === 'object' ? entry?.file?.fileId : entry));
    } else if (parsed && typeof parsed === 'object' && Array.isArray(parsed.fileIds)) {
      candidates = parsed.fileIds;
      gameId = readSelectionLabel(parsed.gameId);
      collectionId = readSelectionLabel(parsed.collectionId);
    } else {
      return null;
    }

    if (candidates.length > MAX_SELECTION_IDS) return null;
    const seen = new Set();
    const fileIds = [];
    for (const candidate of candidates) {
      const id = toSelectionId(candidate);
      if (id === null) continue;
      const key = String(id);
      if (seen.has(key)) continue;
      seen.add(key);
      fileIds.push(id);
    }
    return fileIds.length ? { fileIds, gameId, collectionId } : null;
  }

  function fileFingerprint(entry) {
    const file = entry?.file || {};
    return [
      file.fileId ?? '',
      file.uri ?? '',
      file.name ?? '',
      file.version ?? '',
      file.date ?? '',
      file.size ?? '',
      entry?.optional ? '1' : '0',
    ].join('');
  }

  function normalizeFileName(value) {
    return String(value ?? '').trim().toLowerCase();
  }

  function findCounterpart(entry, candidates, taken) {
    const byId = candidates.find((c) => !taken.has(c) && c.file?.fileId != null && c.file.fileId === entry.file?.fileId);
    if (byId) return byId;

    const uri = normalizeFileName(entry.file?.uri);
    if (uri) {
      const byUri = candidates.find((c) => !taken.has(c) && normalizeFileName(c.file?.uri) === uri);
      if (byUri) return byUri;
    }

    const name = normalizeFileName(entry.file?.name);
    if (!name) return null;
    return candidates.find((c) => !taken.has(c) && normalizeFileName(c.file?.name) === name) || null;
  }

  function diffRevisions(curMods, newMods) {
    const added = [];
    const updated = [];
    const removed = [];
    const modIds = new Set([...Object.keys(curMods), ...Object.keys(newMods)]);

    for (const modId of modIds) {
      const curFiles = curMods[modId] || [];
      const newFiles = newMods[modId] || [];
      const taken = new Set();

      for (const newFile of newFiles) {
        const counterpart = findCounterpart(newFile, curFiles, taken);
        if (!counterpart) {
          added.push(newFile);
          continue;
        }
        taken.add(counterpart);
        if (fileFingerprint(counterpart) !== fileFingerprint(newFile)) updated.push(newFile);
      }

      for (const curFile of curFiles) {
        if (!taken.has(curFile)) removed.push(curFile);
      }
    }

    const dedupe = (list) => {
      const seen = new Set();
      return list.filter((entry) => {
        const key = `${entry.file?.mod?.modId ?? ''}${entry.file?.fileId ?? fileFingerprint(entry)}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    };

    return { added: dedupe(added), updated: dedupe(updated), removed: dedupe(removed) };
  }

  function showUpdateModal(ndc) {
    const { backdrop, modal, close } = openModal({
      id: 'nxtk-update-modal',
      className: 'nxtk-modal',
      html: `
      <div class="nxtk-modal-header">
        <div class="nxtk-modal-title">${L('dlgUpdateTitle', 'Update Collection')}</div>
        <button class="nxtk-modal-close" data-close aria-label="${L('ariaClose', 'Close')}">&times;</button>
      </div>
      <div class="nxtk-spinner" id="nxtk-update-spinner">${svgIcon('spinner')}</div>
      <div id="nxtk-update-body" class="nxtk-hidden">
        <div class="nxtk-form-group">
          <label class="nxtk-form-label" for="nxtk-rev-current-trigger">${L('dlgUpdateCurrentRev', 'Your current revision')}</label>
          <select class="nxtk-native-select-hidden" id="nxtk-rev-current"><option value="">${L('dlgUpdateSelectRev', 'Select a revision')}</option></select>
          <div class="nxtk-custom-select">
            <button type="button" class="nxtk-custom-select-trigger" id="nxtk-rev-current-trigger">
              <span data-select-label>${L('dlgUpdateSelectRev', 'Select a revision')}</span>
              ${svgIcon('chevronDown')}
            </button>
            <div class="nxtk-dropdown-menu nxtk-custom-select-menu" id="nxtk-rev-current-menu"></div>
          </div>
        </div>
        <div class="nxtk-form-group">
          <label class="nxtk-form-label" for="nxtk-rev-new-trigger">${L('dlgUpdateToRev', 'Update to revision')}</label>
          <select class="nxtk-native-select-hidden" id="nxtk-rev-new"><option value="">${L('dlgUpdateSelectRev', 'Select a revision')}</option></select>
          <div class="nxtk-custom-select">
            <button type="button" class="nxtk-custom-select-trigger" id="nxtk-rev-new-trigger">
              <span data-select-label>${L('dlgUpdateSelectRev', 'Select a revision')}</span>
              ${svgIcon('chevronDown')}
            </button>
            <div class="nxtk-dropdown-menu nxtk-custom-select-menu" id="nxtk-rev-new-menu"></div>
          </div>
        </div>
        <div id="nxtk-update-list" class="nxtk-hidden"></div>
        <div class="nxtk-modal-footer">
          <button class="nxtk-btn nxtk-btn-secondary" data-close>${L('btnCancel', 'Cancel')}</button>
          <button class="nxtk-btn nxtk-btn-primary nxtk-hidden" id="nxtk-do-update">${L('dlgUpdateDownload', 'Download updates')}</button>
        </div>
      </div>
    `
    });

    const $ = (sel) => modal.querySelector(sel);
    let modsToDownload = [];
    let collectionToDownload = null;
    // Each change of either revision starts a comparison, and only the newest may render: a slow
    // earlier answer landing last would make "Download updates" fetch a diff no longer on screen.
    let compareRun = 0;
    const revisionMods = new Map();
    const loadRevisionMods = (revision) => {
      if (!revisionMods.has(revision)) {
        const pending = ndc.fetchMods(ndc.collectionId, revision).then((data) => {
          if (!data?.modFiles) revisionMods.delete(revision);
          return data;
        }, (cause) => {
          revisionMods.delete(revision);
          throw cause;
        });
        revisionMods.set(revision, pending);
      }
      return revisionMods.get(revision);
    };

    async function loadRevisions() {
      const revisions = await ndc.fetchRevisions();
      if (!revisions) {
        const body = $('#nxtk-update-body');
        body.innerHTML = `
          <p class="nxtk-modal-note" role="alert">${L('dlgUpdateFetchFailed', 'Failed to fetch revisions. Try again later.')}</p>
          <div class="nxtk-modal-footer">
            <button class="nxtk-btn nxtk-btn-secondary" data-close>${L('btnClose', 'Close')}</button>
          </div>
        `;
        prepareToolkitSurface(body);
        $('#nxtk-update-spinner').classList.add('nxtk-hidden');
        body.classList.remove('nxtk-hidden');
        return;
      }

      const currentSel = $('#nxtk-rev-current');
      const newSel = $('#nxtk-rev-new');
      revisions.forEach(rev => {
        const size = (rev.totalSize / (1024 * 1024)).toFixed(2);
        const date = new Date(rev.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
        const text = NXTK.t('dlgUpdateRevisionLabel', [String(rev.revisionNumber), size, date],
          `Revision ${rev.revisionNumber} — ${size} MB — ${date}`);
        currentSel.appendChild(new Option(text, rev.revisionNumber));
        newSel.appendChild(new Option(text, rev.revisionNumber));
      });

      bindCustomSelect({
        select: currentSel,
        trigger: $('#nxtk-rev-current-trigger'),
        menu: $('#nxtk-rev-current-menu'),
        placeholder: 'Select a revision'
      });
      bindCustomSelect({
        select: newSel,
        trigger: $('#nxtk-rev-new-trigger'),
        menu: $('#nxtk-rev-new-menu'),
        placeholder: 'Select a revision'
      });

      $('#nxtk-update-spinner').classList.add('nxtk-hidden');
      $('#nxtk-update-body').classList.remove('nxtk-hidden');

      const compareRevisions = async () => {
        const run = ++compareRun;
        modsToDownload = [];
        collectionToDownload = null;
        if (!currentSel.value || !newSel.value) {
          $('#nxtk-do-update').classList.add('nxtk-hidden');
          $('#nxtk-update-list').classList.add('nxtk-hidden');
          return;
        }
        $('#nxtk-update-list').classList.remove('nxtk-hidden');
        $('#nxtk-update-list').innerHTML = `<div class="nxtk-spinner">${svgIcon('spinner')}</div>`;
        $('#nxtk-do-update').classList.add('nxtk-hidden');

        const [curData, newData] = await Promise.all([
          loadRevisionMods(parseInt(currentSel.value, 10)),
          loadRevisionMods(parseInt(newSel.value, 10))
        ]);
        if (run !== compareRun || !backdrop.isConnected) return;

        if (!curData?.modFiles || !newData?.modFiles) {
          $('#nxtk-update-list').innerHTML = `<div class="nxtk-update-item" style="opacity:0.7">${L('dlgUpdateCompareFailed', 'Failed to compare revisions. Try again later.')}</div>`;
          return;
        }

        const group = (list) => list.modFiles.reduce((acc, m) => { (acc[m.file.mod.modId] = acc[m.file.mod.modId] || []).push(m); return acc; }, {});
        const curMods = group(curData);
        const newMods = group(newData);
        const { added, updated, removed } = diffRevisions(curMods, newMods);

        modsToDownload = [...added, ...updated];
        // Updates can target a different revision from the page's loaded collection. Keep that
        // target with the comparison result, without changing the page or any active run's metadata.
        collectionToDownload = {
          name: newData.collection?.name || ndc.collectionName,
          revision: Number(newData.revisionNumber) || Number(newSel.value) || null
        };

        const renderCol = (title, colorClass, items) => `
          <div class="nxtk-update-col">
            <h3 class="${colorClass}">${title} <span class="nxtk-count">(${items.length})</span></h3>
            ${items.map(m => `<div class="nxtk-update-item">${escapeHtml(m.file.mod.name)}</div>`).join('') || `<div class="nxtk-update-item" style="opacity:0.5">${L('dlgUpdateNone', 'None')}</div>`}
          </div>`;

        $('#nxtk-update-list').innerHTML = `<div class="nxtk-update-scroll"><div class="nxtk-update-cols">
          ${renderCol(L('dlgUpdateColUpdated', 'Updated'), 'nxtk-color-green', updated)}
          ${renderCol(L('dlgUpdateColAdded', 'Added'), 'nxtk-color-blue', added)}
          ${renderCol(L('dlgUpdateColRemoved', 'Removed'), 'nxtk-color-red', removed)}
        </div></div>`;

        if (modsToDownload.length) $('#nxtk-do-update').classList.remove('nxtk-hidden');
      };

      currentSel.addEventListener('change', () => runUiTask(
        compareRevisions,
        { context: 'Comparing collection revisions', title: NXTK.t('dlgCantCompareRevisions', null, 'Could not compare revisions') }
      ));
      newSel.addEventListener('change', () => runUiTask(
        compareRevisions,
        { context: 'Comparing collection revisions', title: NXTK.t('dlgCantCompareRevisions', null, 'Could not compare revisions') }
      ));
    }

    runUiTask(loadRevisions, { context: 'Loading collection revisions', title: NXTK.t('dlgCantLoadRevisions', null, 'Could not load revisions') });

    $('#nxtk-do-update').addEventListener('click', () => {
      const mods = modsToDownload;
      const collection = collectionToDownload;
      close();
      runUiTask(
        () => ndc.downloadMods(mods, null, { collection }),
        { context: 'Downloading collection updates', title: NXTK.t('dlgCollectionIssue', null, 'Collection download issue') }
      );
    });

  }

  kit.dropdowns = {
    hasOpenMenus: () => getOpenDropdownMenus().length > 0,
    blockPageScroll: applyDropdownScrollBlock,
    disposeMenusIn: (root) => root.querySelectorAll('.nxtk-dropdown-menu').forEach(disposeDropdownMenu),
    syncPageLock: syncDropdownPageLock,
    closeAll: closeAllDropdownMenus,
    cleanupOrphanedPortals
  };
  Object.assign(window.NexusExt.UI, { createControlDeck, showVortexHandoffModal, showVortexOpenedModal, showRunSummary, showHistoryView, showHistoryDecisionModal, confirmLargeRun });
  kit.collection = { createControlDeck, disposeControlDeck, deckRunIsActive };
})();
