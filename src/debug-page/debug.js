(function () {
  const NXTK = globalThis.NXTK;
  const V = globalThis.NXTK_DEBUG_VIEW;
  const Errors = globalThis.NexusExt.Errors;
  const $ = (id) => document.getElementById(id);
  const T = (key, fallback, substitutions = null) => NXTK.t(key, substitutions, fallback);
  const MAX_PROBLEMS_SHOWN = 10;

  const version = chrome.runtime.getManifest().version;
  const browser = NXTK.reportBrowserName(navigator.userAgent);
  // The levels to show, none for all of them.
  const levels = new Set();
  let entries = [];
  let problems = [];
  let shown = [];
  let isPaused = false;
  let toastTimer = null;

  function showToast(message) {
    const toast = $('dbToast');
    toast.textContent = message;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 2200);
  }

  async function copy(text) {
    // A refused copy (no clipboard permission, page not focused) says so.
    try {
      await navigator.clipboard.writeText(text);
      showToast(T('summaryCopied', 'Copied'));
    } catch (_) {
      showToast(T('summaryCopyFailed', 'Copy failed'));
    }
  }

  function read() {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get([NXTK.DEBUG_LOG_KEY, NXTK.ERROR_LOG_KEY, NXTK.SETTINGS_KEY], (r) => resolve(r || {}));
      } catch (_) {
        resolve({});
      }
    });
  }

  // text with every match of the search marked.
  function highlighted(tag, className, text, query) {
    const el = document.createElement(tag);
    el.className = className;
    const q = query.trim().toLowerCase();
    let from = 0;
    for (let at = q ? text.toLowerCase().indexOf(q) : -1; at !== -1; at = text.toLowerCase().indexOf(q, from)) {
      const mark = document.createElement('mark');
      mark.className = 'db-highlight';
      mark.textContent = text.slice(at, at + q.length);
      el.append(text.slice(from, at), mark);
      from = at + q.length;
    }
    el.append(text.slice(from));
    return el;
  }

  // options: [value, label] pairs after the "all" one, which stays as the page has it. A choice that is gone falls back to it.
  function syncOptions(select, options) {
    const current = select.value;
    select.replaceChildren(select.options[0], ...options.map(([value, label]) => new Option(label, value)));
    select.value = options.some(([value]) => value === current) ? current : 'all';
  }

  function syncFilters() {
    syncOptions($('dbPageFilter'), V.getComponents(entries).map((name) => [name.toLowerCase(), name]));
    syncOptions($('dbRunFilter'), V.getRuns(entries).map(({ run, at, problems: count }) => [run,
      `${run} · ${dateLabel(at)}${V.formatTime(at).slice(0, 5)}${count ? ` · ${count} !` : ''}`]));
    const counts = V.countByLevel(entries);
    for (const pill of document.querySelectorAll('.db-stat-pill')) {
      const level = pill.dataset.level;
      pill.querySelector('.db-stat-badge').textContent = String(level === 'all' ? entries.length : counts[level]);
      const active = level === 'all' ? !levels.size : levels.has(level);
      pill.classList.toggle('is-active', active);
      pill.setAttribute('aria-pressed', String(active));
    }
  }

  const isToday = (at) => new Date(at).toDateString() === new Date().toDateString();
  const dayName = (at, options) => new Date(at).toLocaleDateString(NXTK.uiLocale(), options);
  const dateLabel = (at) => (isToday(at) ? '' : `${dayName(at, { day: 'numeric', month: 'short' })} `);

  function showOnlyRun(run) {
    $('dbRunFilter').value = run;
    render();
    $('dbLog').focus();
  }

  function renderProblems() {
    const words = {
      queueFile: T('dbQueueFile', 'A file of a collection was not downloaded.'),
      fault: T('dbFault', 'Something went wrong inside the extension.'),
      faultFix: T('dbFaultFix', 'If it happens again, send a bug report.')
    };
    const textOf = (code) => (Errors.hasText(code) ? Errors.displayText({ code }) : null);
    const runs = new Set(entries.map((e) => e.run).filter(Boolean));
    $('dbProblems').hidden = !problems.length;
    $('dbProblemCount').textContent = String(problems.length);
    $('dbProblemList').replaceChildren(...problems.slice(0, MAX_PROBLEMS_SHOWN).map((entry) => {
      const { text, fix } = V.problemOf(entry, { textOf, interruptCode: NXTK.interruptErrorCode, words });
      const at = Number(entry.lastAt || entry.at) || 0;
      const item = document.createElement('li');
      item.className = 'db-problem';
      const time = document.createElement('time');
      time.textContent = `${dateLabel(at)}${V.formatTime(at).slice(0, 5)}`;
      time.dateTime = new Date(at).toISOString();
      const body = document.createElement('div');
      const add = (tag, className, value) => {
        if (!value) return;
        const el = document.createElement(tag);
        el.className = className;
        el.textContent = value;
        body.append(el);
      };
      add('p', 'db-problem-text', `${text}${entry.count > 1 ? ` (×${entry.count})` : ''}`);
      add('p', 'db-problem-fix', fix);
      add('p', 'db-problem-line', V.problemLine(entry, NXTK.errorReference(entry)));
      item.append(time, body);
      if (runs.has(entry.run)) {
        const steps = document.createElement('button');
        steps.type = 'button';
        steps.className = 'db-btn';
        steps.textContent = T('dbShowSteps', 'Show its steps');
        steps.addEventListener('click', () => showOnlyRun(entry.run));
        item.append(steps);
      }
      return item;
    }));
  }

  function renderRow(e, index, query) {
    const row = document.createElement('div');
    row.className = `db-row db-${e.level}`;
    row.tabIndex = -1;
    row.dataset.index = String(index);

    const time = document.createElement('time');
    time.textContent = V.formatTime(e.at);
    time.title = new Date(e.at).toLocaleString(NXTK.uiLocale());

    const text = highlighted('span', 'db-text', e.text, query);
    const step = V.stepText(e);
    if (step) text.prepend(highlighted('span', 'db-step', step, query));
    if (e.run) {
      const run = highlighted('button', 'db-run', e.run, query);
      run.type = 'button';
      run.tabIndex = -1;
      run.title = T('dbAttempt', 'Attempt');
      text.prepend(run);
    }

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.tabIndex = -1;
    copyBtn.className = 'db-row-copy';
    copyBtn.title = T('dbCopyEntry', 'Copy this line');
    copyBtn.setAttribute('aria-label', copyBtn.title);
    copyBtn.append($('dbCopyIcon').content.cloneNode(true));

    row.append(time, highlighted('span', 'db-level', e.level, ''), highlighted('span', 'db-page', e.page || '-', query), text, copyBtn);
    return row;
  }

  function render() {
    const log = $('dbLog');
    const query = $('dbSearch').value;
    const focused = shown[document.activeElement?.closest?.('.db-row')?.dataset.index];
    shown = V.filterEntries(entries, { levels: [...levels], query, page: $('dbPageFilter').value, run: $('dbRunFilter').value });

    const frag = document.createDocumentFragment();
    let day = new Date().toDateString();
    shown.forEach((e, index) => {
      // Lines of another day than today say which.
      if (new Date(e.at).toDateString() !== day) {
        day = new Date(e.at).toDateString();
        const divider = document.createElement('p');
        divider.className = 'db-day';
        divider.textContent = dayName(e.at, { weekday: 'long', day: 'numeric', month: 'long' });
        frag.append(divider);
      }
      frag.append(renderRow(e, index, query));
    });
    log.replaceChildren(frag);

    syncFilters();
    $('dbEmpty').hidden = shown.length > 0;
    $('dbEmpty').textContent = entries.length ? T('dbNoMatch', 'Nothing matches the filters.') : T('dbEmpty', 'No entries yet.');
    $('dbCount').textContent = T('dbCount', `${shown.length} of ${entries.length} entries`, [String(shown.length), String(entries.length)]);
    $('dbSearchClear').hidden = !query;
    // New lines replace the rows; whoever was reading one with the keyboard stays on it.
    const again = focused ? shown.findIndex((e) => e.at === focused.at && e.text === focused.text) : -1;
    if (again !== -1) log.querySelector(`[data-index="${again}"]`).focus({ preventScroll: true });
    else if ($('dbFollow').checked && !isPaused) log.scrollTop = log.scrollHeight;
  }

  function download(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // What leaves the page: the lines shown, and every recent problem.
  const exported = () => ({ version, browser, lineText: NXTK.debugLineText,
    problems: problems.map((entry) => ({ at: Number(entry.lastAt || entry.at) || 0, line: V.problemLine(entry, NXTK.errorReference(entry)) })) });

  async function load() {
    const r = await read();
    const listOf = (key) => (Array.isArray(r[key]) ? r[key] : []);
    // Cleaned again: an older version stored them by its own rules.
    entries = listOf(NXTK.DEBUG_LOG_KEY).map((line) => ({ ...V.normalize(line), text: NXTK.sanitizeDiagnosticText(line?.text, 400) }));
    problems = listOf(NXTK.ERROR_LOG_KEY).map((entry) => ({ ...NXTK.buildErrorEntry(entry), count: Number(entry?.count) || 1, lastAt: Number(entry?.lastAt) || 0 }))
      .sort((a, b) => (b.lastAt || b.at) - (a.lastAt || a.at));
    const logging = r[NXTK.SETTINGS_KEY]?.DebugLogs === true;
    $('dbOff').hidden = logging;
    $('dbLive').hidden = !logging;
    syncFilters();
    renderProblems();
    render();
  }

  function setPaused(value) {
    isPaused = value;
    $('dbPauseFeed').classList.toggle('is-paused', isPaused);
    $('dbPauseLabel').textContent = isPaused ? T('dbResume', 'Continue') : T('rdBtnPause', 'Pause');
    $('dbLive').classList.toggle('is-paused', isPaused);
    $('dbLiveLabel').textContent = isPaused ? T('statusPaused', 'Paused') : T('dbLive', 'Live');
    // What was written meanwhile.
    if (!isPaused) load();
  }

  function moveBetweenRows(row, down) {
    const step = down ? 'nextElementSibling' : 'previousElementSibling';
    let next = row ? row[step] : $('dbLog').querySelector('.db-row');
    while (next && !next.classList.contains('db-row')) next = next[step];
    next?.focus();
  }

  document.addEventListener('DOMContentLoaded', async () => {
    $('dbVersion').textContent = `v${version}`;
    await NXTK.localizePage(document);

    $('dbEnable').addEventListener('click', async () => {
      $('dbEnable').disabled = true;
      try {
        const reply = await chrome.runtime.sendMessage({ type: 'SETTINGS_PATCH', payload: { patch: { DebugLogs: true } } });
        if (!reply?.ok) throw new Error('settings-write-failed');
      } catch (_) {
        $('dbEnable').disabled = false;
      }
      load();
    });

    for (const pill of document.querySelectorAll('.db-stat-pill')) {
      pill.addEventListener('click', () => {
        const level = pill.dataset.level;
        if (level === 'all') levels.clear();
        else if (!levels.delete(level)) levels.add(level);
        render();
      });
    }
    $('dbPageFilter').addEventListener('change', render);
    $('dbRunFilter').addEventListener('change', render);

    const search = $('dbSearch');
    const clearSearch = () => { search.value = ''; render(); };
    search.addEventListener('input', render);
    $('dbSearchClear').addEventListener('click', () => { clearSearch(); search.focus(); });
    $('dbPauseFeed').addEventListener('click', () => setPaused(!isPaused));

    const lineOf = (row) => {
      const e = shown[row.dataset.index];
      return `${new Date(e.at).toISOString()} ${e.level.toUpperCase()} [${e.page || '-'}] ${NXTK.debugLineText(e)}`;
    };
    const log = $('dbLog');
    log.addEventListener('click', (event) => {
      const row = event.target.closest('.db-row');
      if (!row) return;
      const run = event.target.closest('.db-run');
      if (run) showOnlyRun(run.textContent);
      // Text the reader is selecting stays theirs to copy.
      else if (event.target.closest('.db-row-copy') || !String(getSelection())) copy(lineOf(row));
    });
    log.addEventListener('keydown', (event) => {
      const row = document.activeElement?.closest?.('.db-row');
      if (event.key === 'Enter' && row) copy(lineOf(row));
      else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') moveBetweenRows(row, event.key === 'ArrowDown');
      else return;
      event.preventDefault();
    });

    const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    $('dbCopyLogs').addEventListener('click', () => copy(V.exportText(shown, exported())));
    $('dbExportTxt').addEventListener('click', () => download(`nexusmods-bypass-debug-${stamp()}.txt`, V.exportText(shown, exported()), 'text/plain'));
    $('dbExportJson').addEventListener('click', () => download(`nexusmods-bypass-debug-${stamp()}.json`, V.exportJson(shown, exported()), 'application/json'));

    $('dbClear').addEventListener('click', () => {
      if (!confirm(T('dbClearConfirm', 'Clear the debug log and the recent problems?'))) return;
      chrome.runtime.sendMessage({ type: 'DEBUG_LOG_CLEAR' }, () => { void chrome.runtime.lastError; load(); });
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === '/' && document.activeElement !== search && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        search.focus();
        search.select();
      } else if (event.key === 'Escape' && document.activeElement === search) {
        if (search.value) clearSearch();
        else search.blur();
      }
    });

    // Live: the worker writes both logs; shown as they change, unless paused.
    chrome.storage.onChanged?.addListener((changes, area) => {
      if (area === 'local' && !isPaused && [NXTK.DEBUG_LOG_KEY, NXTK.ERROR_LOG_KEY, NXTK.SETTINGS_KEY].some((key) => changes[key])) load();
    });

    load();
  });
})();
