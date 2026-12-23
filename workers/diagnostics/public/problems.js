import { queryString, yearRange } from './lib.js';
import { ago, browserName, browserNames, counted, newerVersion, number } from './text.js';

const PAGE = 20;
const MOST = 100;
const SIDES = {
  own: { label: 'Του extension', count: 'own_listed', filter: { side: 'own', state: 'open' }, empty: ['Κανένα πρόβλημα', 'Ό,τι φτιάχνεται με νέα έκδοση θα φανεί εδώ.'] },
  other: { label: 'Άλλα', count: 'other_open', filter: { side: 'other', state: 'open' }, empty: ['Τίποτα', 'Εδώ μπαίνουν ίντερνετ, antivirus και βλάβες του Nexus.'],
    note: 'Ίντερνετ, antivirus και βλάβες του Nexus. Δεν φτιάχνονται με νέα έκδοση και δεν στέλνουν ειδοποίηση.' },
  closed: { label: 'Λυμένα', count: 'closed', filter: { state: 'closed' }, empty: ['Κανένα ακόμα', 'Όσα λύνεις ή αγνοείς πηγαίνουν εδώ.'],
    note: 'Αν κάποιο ξαναβγεί, γυρίζει μόνο του πάνω.' }
};
const FAULT_ICONS = { extension: 'bug', check: 'search', other: 'connection' };

/** What to say about where a problem stands, when that is worth saying. */
export function standing(issue) {
  if (issue.status === 'fixed') return [`Λύθηκε στην ${issue.fixed_in_version}`, 'green'];
  if (issue.status === 'ignored') return ['Αγνοείται', ''];
  if (issue.status === 'regressed') return [`Ξαναβγήκε, είχε λυθεί στην ${issue.fixed_in_version}`, 'amber'];
  return ['', ''];
}
export function problemRow(issue, ctx, isNew = issue.is_new) {
  const [note, noteTone] = standing(issue);
  return ctx.ui.row({ key: `issue-${issue.id}`, icon: FAULT_ICONS[issue.plain?.fault] ?? 'bug', dot: isNew ? 'amber' : '', title: issue.plain?.title ?? issue.error_code,
    sub: [browserName(issue.last_browser), issue.last_seen_version, ago(issue.last_seen_at)].filter(Boolean).join(' · '),
    note: [note, issue.muted ? 'Σε σίγαση' : ''].filter(Boolean).join(' · '), noteTone,
    end: ctx.ui.figure(number(issue.failures_count), issue.failures_count === 1 ? 'φορά' : 'φορές'),
    action: () => ctx.openSheet('issue', issue.id), chevron: false });
}

export function mountProblems(root, ctx) {
  const { ui, win, memory } = ctx;
  const { el, card, rows, swap } = ui;
  const state = memory.problems ??= { side: 'own', q: '', version: '', browser: '', filters: false };
  // What was new when this page opened stays marked while it is open, though it now counts as seen.
  const fresh = new Set();
  let limit = PAGE;
  let typing;

  const header = el('div'); const chips = el('div', 'chips'); chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', 'Ποια προβλήματα');
  const list = el('div', 'stack');
  const search = el('input'); search.type = 'search'; search.name = 'q'; search.value = state.q; search.maxLength = 200; search.placeholder = 'Αναζήτηση'; search.enterKeyHint = 'search'; search.autocomplete = 'off'; search.setAttribute('aria-label', 'Αναζήτηση στα προβλήματα');
  const filterButton = el('button', 'icon-button', ui.icon('sliders')); filterButton.type = 'button'; filterButton.setAttribute('aria-label', 'Φίλτρα'); filterButton.setAttribute('aria-controls', 'problem-filters');
  const filters = el('div', 'filters'); filters.id = 'problem-filters';
  const form = el('form', 'search', el('div', 'search-line', el('label', 'search-field', ui.icon('search'), search), filterButton), filters);
  form.addEventListener('submit', (event) => { event.preventDefault(); search.blur(); apply(); });
  search.addEventListener('input', () => { win.clearTimeout(typing); typing = win.setTimeout(apply, 300); });
  filterButton.addEventListener('click', () => { state.filters = !state.filters; showFilters(); });
  root.append(header, chips, form, list);

  function apply() {
    win.clearTimeout(typing);
    if (search.value.trim() === state.q) return;
    state.q = search.value.trim(); limit = PAGE; load.reset(); void load();
  }
  function select(name, label, options) {
    const input = el('select', '', options.map(([value, text]) => { const option = el('option', '', text); option.value = value; return option; }));
    input.name = name; input.value = state[name]; input.dataset.key = `filter-${name}`;
    input.addEventListener('change', () => { state[name] = input.value; limit = PAGE; showFilters(); load.reset(); void load(); });
    return el('label', 'field', el('span', '', label), input);
  }
  function showFilters() {
    const versions = [...new Set([...(ctx.summary()?.versions ?? []), state.version].filter(Boolean))].sort((a, b) => newerVersion(b, a) ? 1 : -1);
    const active = Boolean(state.version || state.browser);
    filterButton.dataset.active = String(active); filterButton.setAttribute('aria-expanded', String(state.filters)); filters.hidden = !state.filters;
    swap(filters, select('version', 'Έκδοση', [['', 'Όλες'], ...versions.map((value) => [value, value])]), select('browser', 'Browser', [['', 'Όλοι'], ...browserNames]),
      active ? ui.button('Καθάρισμα', () => { state.version = state.browser = ''; limit = PAGE; showFilters(); load.reset(); void load(); }, { icon: 'close', key: 'filter-clear' }) : null);
  }
  function showCounts() {
    const count = ctx.summary()?.problems;
    swap(header, ui.pageHeader('Προβλήματα', !count ? '' : count.own_open ? [`${counted(count.own_open, 'ανοιχτό', 'ανοιχτά')} του extension`, count.own_new ? counted(count.own_new, 'νέο', 'νέα') : ''].filter(Boolean).join(' · ') : 'Κανένα ανοιχτό του extension'));
    swap(chips, Object.entries(SIDES).map(([name, side]) => {
      const chip = el('button', 'chip', side.label, count ? el('span', '', number(count[side.count])) : null);
      chip.type = 'button'; chip.dataset.key = `side-${name}`; chip.setAttribute('aria-pressed', String(name === state.side));
      chip.addEventListener('click', () => { if (state.side === name) return; state.side = name; limit = PAGE; showCounts(); load.reset(); void load(); });
      return chip;
    }));
  }
  async function markSeen(items) {
    const ids = items.filter(({ is_new }) => is_new).map(({ id }) => id);
    if (!ids.length || !ctx.visible()) return;
    for (const id of ids) fresh.add(id);
    try { const result = await ctx.request('/issues/seen', { method: 'POST', body: { ids } }); ctx.setBadge(result?.badge_count); }
    catch { /* They count as new until the next time. */ }
  }
  function render(data) {
    const side = SIDES[state.side];
    const filtered = Boolean(state.q || state.version || state.browser);
    if (!data.items?.length) return card(filtered ? ui.empty('Δεν βρέθηκε κάτι', 'Δοκίμασε άλλη λέξη ή καθάρισε τα φίλτρα.', 'search') : ui.empty(...side.empty));
    const more = data.total > data.items.length;
    return [card(rows(data.items.map((issue) => problemRow(issue, ctx, issue.is_new || fresh.has(issue.id)))),
      more && limit < MOST ? ui.button('Δείξε κι άλλα', () => { limit = Math.min(MOST, limit + PAGE); void load(); }, { key: 'more' }) : null),
    more && limit >= MOST ? el('p', 'hint', `Βλέπεις τα ${MOST} πιο πρόσφατα από ${number(data.total)}. Τα υπόλοιπα βγαίνουν με την αναζήτηση.`) : side.note ? el('p', 'hint', side.note) : null];
  }
  const load = ctx.loader(list, async () => {
    const counts = ctx.loadSummary().then(() => { showCounts(); if (!filters.contains(ctx.doc.activeElement)) showFilters(); }, () => {});
    const data = await ctx.request(`/issues${queryString({ ...yearRange(), ...SIDES[state.side].filter, q: state.q, version: state.version, browser: state.browser, limit })}`);
    await counts;
    return data;
  }, (data) => { void markSeen(data.items ?? []); return render(data); });
  showCounts(); showFilters(); void load();
  return { refresh: load, dispose() { win.clearTimeout(typing); } };
}
