// Pure helpers for the debug log page, kept DOM-free so tests/unit/debug-view-test.mjs can cover them.
(function (root) {
  const LEVELS = ['debug', 'info', 'warn', 'error'];

  function normalize(entry) {
    const line = {
      at: Number(entry?.at) || 0,
      level: LEVELS.includes(entry?.level) ? entry.level : 'info',
      page: String(entry?.page || ''),
      text: String(entry?.text || '')
    };
    // The step of a download attempt this line is about (NXTK.debugStepFields).
    for (const field of ['run', 'stage', 'dest']) if (entry?.[field]) line[field] = String(entry[field]);
    if (Number.isFinite(entry?.ms)) line.ms = entry.ms;
    return line;
  }

  const listOf = (entries) => (Array.isArray(entries) ? entries : []).map(normalize);

  // levels: only these ([] = all). page, run: one of them, or 'all'. query: case-insensitive substring of what a line shows.
  function filterEntries(entries, { levels = [], query = '', page = 'all', run = 'all' } = {}) {
    const q = String(query || '').trim().toLowerCase();
    const p = String(page || 'all').trim().toLowerCase();
    return listOf(entries)
      .filter((e) => !levels.length || levels.includes(e.level))
      .filter((e) => p === 'all' || e.page.toLowerCase() === p)
      .filter((e) => run === 'all' || e.run === run)
      .filter((e) => !q || [e.text, e.page, e.run, stepText(e)].some((value) => String(value || '').toLowerCase().includes(q)));
  }

  function countByLevel(entries) {
    const counts = { debug: 0, info: 0, warn: 0, error: 0 };
    for (const e of listOf(entries)) counts[e.level] += 1;
    return counts;
  }

  function getComponents(entries) {
    return Array.from(new Set(listOf(entries).map((e) => e.page.trim()))).filter(Boolean).sort();
  }

  // The attempts in the log, latest first, with when each began and how many of its lines are warnings or errors.
  function getRuns(entries) {
    const runs = new Map();
    for (const e of listOf(entries)) {
      if (!e.run) continue;
      const known = runs.get(e.run) || { run: e.run, at: e.at, problems: 0 };
      if (e.level === 'warn' || e.level === 'error') known.problems += 1;
      runs.set(e.run, known);
    }
    return Array.from(runs.values()).reverse();
  }

  const two = (value) => String(value).padStart(2, '0');

  // The reader's own time; what is copied or exported keeps UTC, so reports from anywhere line up.
  function formatTime(at) {
    const d = new Date(at);
    return Number.isNaN(d.getTime()) ? '--:--:--'
      : `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`;
  }

  function stepText({ stage, ms, dest }) {
    return [stage, Number.isFinite(ms) ? `${ms} ms` : '', dest].filter(Boolean).join(' · ');
  }

  // What a person needs from a recorded error: what failed and why, and what to do about it. textOf(code) is the
  // extension's own text for a code, null for none; the browser's reasons for a download go through interruptCode.
  function problemOf(entry, { textOf, interruptCode = () => '', words }) {
    const own = textOf(entry?.code);
    const cause = entry?.causeCode ? textOf(entry.causeCode) || textOf(interruptCode(entry.causeCode)) : null;
    const what = own?.message || (entry?.code === 'queue_item_failed' ? words.queueFile : cause ? '' : words.fault);
    return {
      text: Array.from(new Set([what, cause?.message].filter(Boolean))).join(' '),
      fix: (cause || own)?.recovery || (own || cause ? '' : words.faultFix)
    };
  }

  // The same error as one line for whoever fixes it.
  function problemLine(entry, reference = '') {
    const code = [entry?.code, entry?.causeCode].filter(Boolean).join('/');
    return [reference, code, entry?.status ? `HTTP ${entry.status}` : '', entry?.run || '', entry?.context || '', entry?.technicalMessage || '']
      .filter(Boolean).join(' | ');
  }

  // lineText: a line with its step in front (NXTK.debugLineText). problems: [{ at, line }] of the error log.
  function exportText(entries, { version = '', browser = '', problems = [], lineText = (e) => e.text } = {}) {
    const stamp = (at) => new Date(at).toISOString();
    return [
      `NexusMods Bypass ${version} debug log — ${entries.length} entries`,
      `${browser || 'Unknown browser'}, times in UTC`,
      ...(problems.length ? ['', 'Recent problems', ...problems.map(({ at, line }) => `${stamp(at)} ${line}`), ''] : []),
      ...entries.map((e) => `${stamp(e.at)} ${e.level.toUpperCase().padEnd(5)} [${e.page || '-'}] ${lineText(e)}`)
    ].join('\n') + '\n';
  }

  function exportJson(entries, { version = '', browser = '', problems = [] } = {}) {
    return JSON.stringify({ app: 'nexusmods-bypass', version, browser, exportedAt: new Date().toISOString(),
      problems: problems.map(({ at, line }) => ({ at: new Date(at).toISOString(), line })),
      entries: entries.map((e) => ({ ...e, at: new Date(e.at).toISOString() })) }, null, 2);
  }

  root.NXTK_DEBUG_VIEW = { LEVELS, filterEntries, countByLevel, getComponents, getRuns, formatTime, stepText,
    problemOf, problemLine, exportText, exportJson, normalize };
  if (typeof module !== 'undefined') module.exports = root.NXTK_DEBUG_VIEW;
})(typeof globalThis !== 'undefined' ? globalThis : this);
