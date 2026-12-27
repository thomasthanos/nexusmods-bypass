// Asks for the one optional host permission JDownloader needs (issue #56). JDownloader's External
// Interface answers without CORS headers, so without a host permission the browser hid its answer and
// every link it accepted read as "could not reach JDownloader". A permission prompt needs a click on an
// extension page, which a Nexus page's settings cannot give; the worker opens this page instead.
(function () {
  'use strict';

  const NXTK = globalThis.NXTK;
  const ORIGINS = NXTK.jDownloaderPermissionOrigins();
  const t = (key, fallback) => NXTK?.t?.(key, null, fallback) || fallback;
  const button = document.getElementById('jdAllow');
  const status = document.getElementById('jdStatus');
  if (!button || !status) return;

  const show = (granted) => {
    status.textContent = granted
      ? t('jdAccessGranted', 'Done. Links now go to JDownloader. You can close this tab and start the download again.')
      : t('jdAccessDenied', 'Not allowed. Links are not sent to JDownloader until you allow it, or turn off "Send browser downloads to JDownloader".');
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

  button.addEventListener('click', () => {
    // Called straight from the click: Firefox grants a prompt only inside the user's action.
    chrome.permissions.request({ origins: ORIGINS }, (granted) => {
      void chrome.runtime.lastError;
      show(granted === true);
    });
  });
})();
