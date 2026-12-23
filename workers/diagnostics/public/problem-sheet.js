import { buildDebugPrompt, queryString, safeGithubUrl } from './lib.js';
import { ago, browserName, dateTime, destinationName, modeName, fixVersion, number, systemName, times } from './text.js';
import { standing } from './problems.js';

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const FAULT_TONES = { extension: 'red', check: 'amber', other: '' };

/** One problem: what happened, what to do and how often, then the four buttons. Anything technical is folded away. */
export function mountProblemSheet(root, ctx) {
  const { ui, params } = ctx;
  const { el, card, cardTitle, button, swap } = ui;
  const id = params.id;
  let detail = null;
  let report = null;
  let picked = null;
  let fixing = false;
  let saving = false;
  let history = null;

  function save(patch, message) {
    if (saving) return;
    saving = true;
    const { issue } = detail;
    const expected = { status: issue.status, fixed_in_version: issue.fixed_in_version ?? null, github_issue_url: issue.github_issue_url ?? null, muted: Boolean(issue.muted), updated_at: issue.updated_at };
    for (const control of root.querySelectorAll('.actions button, .switch')) control.disabled = true;
    ctx.request(`/issues/${id}`, { method: 'PATCH', body: { ...patch, expected } }).then((result) => {
      if (ctx.signal.aborted) return;
      detail = { ...detail, issue: { ...detail.issue, ...result.issue } }; fixing = false; saving = false;
      show(); ctx.notify(message, 'success'); ctx.changed();
    }, (error) => {
      if (ctx.signal.aborted) return;
      saving = false; ctx.notify(ctx.errorText(error, true), 'error');
      // Another change, or a new failure, came first: show how it stands now before it is pressed again.
      if (error?.status === 409) { fixing = false; load.reset(); void load(); } else show();
    });
  }
  async function copy(control) {
    const text = buildDebugPrompt(detail, report);
    control.disabled = true;
    try {
      const { clipboard } = ctx.win.navigator;
      if (!clipboard?.writeText) throw new Error('Clipboard unavailable');
      await clipboard.writeText(text);
      if (!ctx.signal.aborted) ctx.notify('Αντιγράφηκε. Κάνε επικόλληση στον Claude.', 'success');
    } catch {
      if (ctx.signal.aborted) return;
      root.querySelector('[data-manual-copy]')?.remove();
      const area = el('textarea', 'code-block'); area.readOnly = true; area.rows = 10; area.value = text; area.setAttribute('aria-label', 'Κείμενο για τον Claude');
      const manual = card(cardTitle('Αντίγραψέ το με το χέρι'), area); manual.dataset.manualCopy = '';
      root.append(manual); area.focus(); area.select();
    } finally { control.disabled = false; }
  }

  function actions(issue) {
    const closed = issue.status === 'fixed' || issue.status === 'ignored';
    if (fixing) {
      const input = el('input'); input.name = 'version'; input.value = fixVersion(issue.last_seen_version, ctx.summary()?.store?.latest_release_version); input.maxLength = 64; input.inputMode = 'decimal'; input.autocomplete = 'off'; input.required = true;
      const problem = el('p', 'field-error'); problem.hidden = true; problem.setAttribute('role', 'alert');
      const form = el('form', 'actions', el('label', 'field', el('span', '', 'Σε ποια έκδοση λύθηκε;'), input), problem, el('p', 'hint', 'Αν ξαναβγεί από αυτή και μετά, θα σου έρθει ειδοποίηση.'),
        el('div', 'buttons', button('Αποθήκευση', null, { icon: 'check', kind: 'primary', type: 'submit' }), button('Άκυρο', () => { fixing = false; show(); })));
      form.noValidate = true;
      form.addEventListener('submit', (event) => {
        event.preventDefault(); const version = input.value.trim();
        if (!SEMVER.test(version)) { problem.textContent = 'Γράψε την έκδοση ολόκληρη, π.χ. 4.1.8.'; problem.hidden = false; input.focus(); return; }
        save({ status: 'fixed', fixed_in_version: version }, `Λύθηκε στην ${version}.`);
      });
      return card(form);
    }
    const copyButton = button('Αντιγραφή για Claude', () => { void copy(copyButton); }, { icon: 'copy', key: 'copy' });
    copyButton.classList.add('wide');
    return card(el('div', 'actions buttons', copyButton,
      closed ? button('Άνοιξέ το ξανά', () => save({ status: 'new', fixed_in_version: null }, 'Γύρισε στα προβλήματα.'), { icon: 'undo', key: 'reopen' })
        : button('Λύθηκε', () => { fixing = true; show(); root.querySelector('[name="version"]')?.focus(); }, { icon: 'check', kind: 'primary', key: 'fixed' }),
      closed ? null : button('Αγνόησέ το', () => save({ status: 'ignored' }, 'Πήγε στα Λυμένα.'), { icon: 'ignore', kind: 'danger', key: 'ignore' })),
    closed ? null : ui.toggle({ key: 'mute', icon: 'quiet', title: 'Σίγαση', sub: 'Μένει στη λίστα, χωρίς ειδοποιήσεις', checked: Boolean(issue.muted),
      action: ({ checked }) => save({ muted: checked }, checked ? 'Δεν θα σε ειδοποιεί πια.' : 'Θα σε ειδοποιεί ξανά.') }));
  }

  function facts(pairs) {
    return el('dl', 'facts', pairs.filter(([, value]) => value !== null && value !== undefined && value !== '').map(([label, value]) => el('div', '', el('dt', '', label), el('dd', '', String(value)))));
  }
  const evidence = (title, value) => el('section', 'evidence', el('h3', '', title), el('pre', 'code-block', typeof value === 'string' ? value : JSON.stringify(value, null, 2)));
  function timeline(crumbs) {
    const length = (value) => Math.max(0, Number(value) || 0);
    const total = Math.max(1, ...crumbs.map((crumb) => length(crumb.timestamp_offset_ms) + length(crumb.duration_ms)));
    return el('section', 'evidence', el('h3', '', 'Τι έκανε, βήμα βήμα'), el('ol', 'timeline', crumbs.map((crumb) => {
      const offset = length(crumb.timestamp_offset_ms); const start = Math.min(100, offset * 100 / total);
      const bar = el('span', 'timeline-bar'); bar.style.marginLeft = `${start}%`; bar.style.width = `${Math.max(1, Math.min(100 - start, length(crumb.duration_ms) * 100 / total))}%`;
      const item = el('li', '', el('strong', '', `${crumb.stage} → ${crumb.action}`),
        el('span', 'small', [`+${number(offset)} ms`, Number.isFinite(crumb.duration_ms) ? `κράτησε ${number(crumb.duration_ms)} ms` : '', crumb.http_status ? `HTTP ${crumb.http_status}` : ''].filter(Boolean).join(' · ')),
        el('span', 'timeline-track', bar), crumb.metadata && Object.keys(crumb.metadata).length ? el('pre', 'code-block', JSON.stringify(crumb.metadata, null, 2)) : null);
      item.dataset.status = crumb.status; return item;
    })));
  }
  function technical() {
    const { issue, report_summary: summary = {} } = detail;
    const body = el('div', 'technical');
    if (!report) body.append(el('p', 'hint', 'Οι αναφορές σβήστηκαν λόγω ηλικίας. Οι αριθμοί μένουν.'));
    else {
      const relayed = report.source === 'relay';
      body.append(evidence('Μήνυμα σφάλματος', report.error_message ?? '—'),
        facts([['Ήρθε', dateTime(report.created_at)], ['Έκδοση', report.version], ['Browser', `${browserName(report.browser) ?? '—'} ${report.browser_version ?? ''}`.trim()],
          ['Σύστημα', relayed ? null : `${systemName(report.os) ?? '—'} ${report.os_version ?? ''}`.trim()], ['Προορισμός', destinationName(report.destination)], ['Τρόπος', modeName(report.download_mode)],
          ['HTTP', report.http_status], ['Mod', report.mod_id], ['Collection', report.collection_id], ['Βήμα', report.failure_stage], ['Αναφορά', report.id]]),
        Array.isArray(report.breadcrumbs) && report.breadcrumbs.length ? timeline(report.breadcrumbs) : '', report.stack_trace ? evidence('Stack trace', report.stack_trace) : '',
        report.context && Object.keys(report.context).length ? evidence('Στοιχεία αιτήματος', report.context) : '', report.dom_state ? evidence('Σελίδα και API', report.dom_state) : '');
    }
    body.append(facts([['Κωδικός', issue.error_code], ['Κατηγορία', issue.category], ['Αρχική κατηγορία', issue.error_category], ['Σημείο στον κώδικα', issue.normalized_top_frame],
      ['Συστήματα', summary.operating_systems?.map(systemName).join(', ')], ['Αποτύπωμα', issue.fingerprint], ['Αριθμός', `#${issue.id}`]]));
    const more = el('details', 'fold', el('summary', '', `Όλες οι αναφορές (${number(summary.retained_report_count ?? 0)})`), el('div', 'history')); more.dataset.key = 'reports';
    more.addEventListener('toggle', () => { if (more.open) { if (history) showHistory(); else void loadHistory(1); } });
    if (report) body.append(more);
    const fold = el('details', 'fold card', el('summary', '', ui.tile('code'), el('span', 'words', el('strong', 'words-title', 'Τεχνικές λεπτομέρειες'), el('span', 'words-sub', 'Για όποιον γράφει τον κώδικα'))), body);
    fold.dataset.key = 'technical'; return fold;
  }
  async function loadHistory(page) {
    const target = root.querySelector('.history'); if (!target) return;
    if (!history) swap(target, ui.loading());
    try { history = await ctx.request(`/issues/${id}/reports${queryString({ page, limit: 10 })}`); showHistory(); }
    catch (error) { if (!ctx.signal.aborted && error?.name !== 'AbortError') swap(root.querySelector('.history') ?? target, ui.failure(ctx.errorText(error), () => { void loadHistory(page); })); }
  }
  function showHistory() {
    const target = root.querySelector('.history'); if (!target || !history) return;
    const pages = Math.max(1, Math.ceil(history.total / history.limit));
    const turn = (label, page) => { const control = button(label, () => { void loadHistory(page); }, { key: label }); control.disabled = page < 1 || page > pages; return control; };
    swap(target, ui.rows(history.items.map((item) => {
      const row = ui.row({ key: `report-${item.id}`, title: dateTime(item.created_at), sub: [browserName(item.browser), item.version, item.source === 'relay' ? null : systemName(item.os)].filter(Boolean).join(' · '), action: () => { report = picked = item; show(); }, chevron: false });
      row.setAttribute('aria-pressed', String(item.id === report?.id)); return row;
    })), pages > 1 ? el('div', 'buttons', turn('Πιο νέες', history.page - 1), turn('Πιο παλιές', history.page + 1)) : null);
  }

  function render() {
    const { issue, report_summary: summary = {} } = detail;
    const { title, what, todo, fault, fault_label: faultLabel } = issue.plain;
    const [note, noteTone] = standing(issue);
    const pill = (text, tone) => { const node = el('span', 'pill', text); if (tone) node.dataset.tone = tone; return node; };
    const github = safeGithubUrl(issue.github_issue_url);
    // Reports that came through the relay carry no installation, so how many people they are is not known.
    const people = issue.affected_installs_count ? `${number(issue.affected_installs_count)}${issue.relayed_report_count ? '+' : ''}` : '—';
    const browsers = summary.browsers?.map(browserName).join(', ');
    return [el('div', 'sheet-heading', el('h3', '', title), el('div', 'pills', pill(faultLabel, FAULT_TONES[fault]), note ? pill(note, noteTone) : null, issue.muted ? pill('Σε σίγαση') : null)),
      card(el('div', 'figures', [['Απέτυχε', times(issue.failures_count)], ['Σήμερα', times(summary.failures_today ?? 0)], ['Χρήστες', people]].map(([label, value]) => el('div', '', el('span', '', label), el('strong', '', value))))),
      card(el('div', 'explain', el('h4', '', 'Τι έγινε'), el('p', '', what), el('h4', '', 'Τι να κάνεις'), el('p', '', todo)),
        facts([['Browser', browsers], ['Εκδόσεις', summary.versions?.join(', ')], ['Πρώτη φορά', dateTime(issue.first_seen_at)], ['Τελευταία', ago(issue.last_seen_at)]]),
        issue.auto_fix ? el('p', 'hint', `Έκλεισε μόνο του στις ${dateTime(issue.auto_fix.fixed_at)}: δεν ξαναβγήκε από την ${issue.auto_fix.fixed_in_version} και μετά. Αν ξαναβγεί, ανοίγει πάλι.`) : null,
        github ? ui.row({ icon: 'github', title: 'Άνοιγμα στο GitHub', href: github }) : null),
      actions(issue), technical()];
  }
  function show() {
    swap(root, render());
    if (root.querySelector('details[data-key="reports"]')?.open) showHistory();
  }

  const load = ctx.loader(root, () => ctx.request(`/issues/${id}?tz=${-new Date().getTimezoneOffset()}`), (data) => {
    detail = data; history = null;
    report = picked ?? data.latest_report ?? null;
    void markSeen(data.issue);
    return render();
  }, { onlyChanges: true });
  async function markSeen(issue) {
    if (!issue.is_new || !ctx.visible()) return;
    try { const result = await ctx.request('/issues/seen', { method: 'POST', body: { ids: [id] } }); ctx.setBadge(result?.badge_count); ctx.changed(); }
    catch { /* It counts as new until the next time. */ }
  }
  void load();
  // A refresh never takes the version away while it is being typed.
  return { refresh: () => fixing || saving ? undefined : load() };
}
