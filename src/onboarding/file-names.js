// Firefox only (issues #60, #62): asks for the optional host permission that lets the extension read the
// name Nexus gives a newer file, which arrives only in the download server's Content-Disposition. The CDN
// does not expose that header to other origins, and Firefox names a download by its link alone. A
// permission prompt needs a click on an extension page; the worker opens this page once.
(function () {
  'use strict';

  const NXTK = globalThis.NXTK;
  const ORIGINS = ['https://*.nexus-cdn.com/*'];
  const t = (key, fallback) => NXTK?.t?.(key, null, fallback) || fallback;
  const button = document.getElementById('fnAllow');
  const status = document.getElementById('fnStatus');
  if (!button || !status) return;

  const waiting = document.getElementById('fnWaiting');
  if (waiting) waiting.hidden = location.hash !== '#waiting';

  const show = (granted) => {
    if (waiting) waiting.hidden = true;
    status.textContent = granted
      ? t('fnAccessGranted', 'Done. Files you download from now on keep the names Nexus gives them. You can close this tab.')
      : t('fnAccessDenied', 'Not allowed. Files get a name built from Nexus\'s file details. You can allow it later in Firefox\'s add-on settings, under Permissions.');
    button.hidden = granted;
  };

  try {
    chrome.storage.local.get(NXTK.SETTINGS_KEY, (result) => {
      void chrome.runtime.lastError;
      const stored = result?.[NXTK.SETTINGS_KEY];
      NXTK.setForceEnglish(stored ? stored.ForceEnglish : NXTK.DEFAULTS.ForceEnglish);
      NXTK.applyI18nTo(document);
      document.documentElement.lang = NXTK.t('uiLang', null, 'en');
    });
  } catch (_) {
  }

  try {
    chrome.permissions.contains({ origins: ORIGINS }, (granted) => {
      void chrome.runtime.lastError;
      if (granted) show(true);
    });
  } catch (_) {
  }

  // A download waits for the answer while this page is open (background.js awaitCdnNameAnswer). Firefox puts an
  // idle background to sleep after about 30 seconds, and that wait would end with it: a message every 10
  // seconds keeps it awake until the answer is given.
  const keepAwake = setInterval(() => {
    try {
      chrome.runtime.sendMessage({ type: 'CDN_NAME_STATUS' }, () => void chrome.runtime.lastError);
    } catch (_) {
      clearInterval(keepAwake);
    }
  }, 10000);

  button.addEventListener('click', () => {
    // Called straight from the click: Firefox grants a prompt only inside the user's action.
    chrome.permissions.request({ origins: ORIGINS }, (granted) => {
      void chrome.runtime.lastError;
      show(granted === true);
      clearInterval(keepAwake);
      // A download waiting for this answer goes on now (background.js awaitCdnNameAnswer).
      try {
        chrome.runtime.sendMessage({ type: 'CDN_NAME_ANSWER' }, () => void chrome.runtime.lastError);
      } catch (_) {
      }
    });
  });
})();
