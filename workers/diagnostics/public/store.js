import { ago, calendarDay, counted, number } from './text.js';

const STORE_URL = 'https://chromewebstore.google.com/detail/nexusmods-bypass/chfghiknjhpcncpcjopglefnckckdlpj';
const RELEASE = /^https:\/\/github\.com\/thomasthanos\/nexusmods-bypass\/releases\/tag\/[0-9A-Za-z][0-9A-Za-z._+-]{0,127}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LATEST = 3;
const LONG = 280;
const whole = (value) => Number.isSafeInteger(value) && value >= 0 ? number(value) : '—';
const text = (value, length) => typeof value === 'string' ? value.slice(0, length) : '';

/** The Chrome Web Store page: users, stars, reviews and who visits the listing. */
export function mountStore(root, ctx) {
  const { ui, params } = ctx;
  const { el, card, cardTitle } = ui;
  // New reviews are read by being shown; they stay marked until this page closes.
  const fresh = new Set();
  const opened = new Set();
  let focused = false;
  const status = el('div', 'stack'); const visitors = el('div', 'stack'); const reviews = el('div', 'stack');
  root.append(ui.pageHeader('Store', 'Chrome Web Store'), status, visitors, reviews);

  const stat = (label, value, note, tone) => { const node = el('div', '', el('span', '', label), el('strong', '', value), note ? el('span', 'small', note) : null); if (tone) node.lastElementChild.dataset.tone = tone; return node; };
  const VERSION = { up_to_date: ['Ίδια με το GitHub', 'green'], store_behind: ['Η {latest} περιμένει έγκριση', 'amber'], store_ahead: ['Πιο νέα από το GitHub ({latest})', ''], unknown: ['', ''] };

  function renderStatus(data) {
    const snapshot = data.snapshot;
    if (!snapshot) return [card(ui.failure('Το store δεν έδωσε στοιχεία ακόμα.', () => { void loadStore(); })), card(listing())];
    const rating = snapshot.rating_average >= 0 && snapshot.rating_average <= 5 ? snapshot.rating_average : null;
    const [note, tone] = VERSION[snapshot.version_status] ?? VERSION.unknown;
    const release = RELEASE.test(snapshot.latest_release_url ?? '') ? snapshot.latest_release_url : undefined;
    return [card(el('div', 'figures', stat('Χρήστες', whole(snapshot.users)), stat('Αστέρια', rating === null ? '—' : `${number(rating, 1)} ★`), stat('Ψήφοι', whole(snapshot.rating_count))),
      ui.rows([ui.row({ icon: 'package', tone: tone === 'green' ? 'active' : '', title: `Έκδοση ${text(snapshot.version, 64) || '—'}`, note: note.replace('{latest}', text(snapshot.latest_release_version, 64) || 'νέα'), noteTone: tone, href: release }), listing()]),
      freshness(data, snapshot))];
  }
  const listing = () => ui.row({ icon: 'store', title: 'Άνοιγμα στο store', sub: 'Η σελίδα που βλέπουν οι χρήστες', href: STORE_URL });
  function freshness(data, snapshot) {
    const old = data.stale === true || Date.now() - snapshot.fetched_at > 2 * Math.max(60, Number(data.sync_interval_seconds) || 900) * 1000;
    const node = el('p', 'hint', `${old ? 'Παλιά στοιχεία, από' : 'Ενημερώθηκε'} ${ago(snapshot.fetched_at)}`); if (old) node.dataset.tone = 'amber'; return node;
  }

  function renderVisitors(data) {
    const ready = data.state === 'ready';
    const change = ready && data.previous_weekly_active > 0 && Number.isFinite(data.weekly_change_percent) ? data.weekly_change_percent : null;
    const limits = [data.quality?.subject_to_thresholding && 'η Google κρύβει μικρούς αριθμούς', data.quality?.sampled && 'δείγμα, όχι όλοι', data.quality?.data_loss && 'χάθηκαν κάποια στοιχεία'].filter(Boolean);
    const note = !ready ? data.state === 'not_configured' ? 'Δεν έχει συνδεθεί το Google Analytics.' : 'Το Google Analytics δεν απαντάει τώρα.'
      : [calendarDay(data.history_start_date) !== '—' ? `Σύνολο από ${calendarDay(data.history_start_date)} ${data.history_start_date.slice(0, 4)}` : '', ...limits].filter(Boolean).join(' · ');
    return card(cardTitle('Επισκέπτες στη σελίδα του store'),
      el('div', 'figures', stat('Τώρα', ready ? whole(data.online_30m) : '—'), stat('7 μέρες', ready ? whole(data.weekly_active) : '—', change === null ? '' : `${change > 0 ? '+' : ''}${number(change)}%`, change > 0 ? 'green' : change < 0 ? 'amber' : ''),
        stat('Σύνολο', ready ? whole(data.history_total_users) : '—')), note ? el('p', 'hint', note) : null);
  }

  function reviewCard(review) {
    const stars = Number.isInteger(review.rating) && review.rating >= 1 && review.rating <= 5 ? review.rating : 0;
    const rating = el('span', 'stars', stars ? `${'★'.repeat(stars)}${'☆'.repeat(5 - stars)}` : ''); if (stars) { rating.setAttribute('role', 'img'); rating.setAttribute('aria-label', `${stars} από 5 αστέρια`); }
    const body = text(review.body, 10_000).trim() || 'Χωρίς κείμενο.';
    const node = el('article', 'review', el('div', 'review-heading', el('h3', '', text(review.author, 160) || 'Χρήστης του store'), isNew(review) ? el('span', 'pill', 'Νέα') : null, rating),
      el('p', 'small', [ago(review.created_at), review.version ? `έκδοση ${text(review.version, 64)}` : ''].filter(Boolean).join(' · ')));
    const words = el('p', '', body); node.append(words);
    if (body.length > LONG) {
      const more = el('button', 'more'); more.type = 'button'; more.dataset.key = `more-${review.id}`;
      const show = () => { const whole = opened.has(review.id); words.classList.toggle('clamped', !whole); more.textContent = whole ? 'Λιγότερα' : 'Όλο το κείμενο'; more.setAttribute('aria-expanded', String(whole)); };
      more.addEventListener('click', () => { if (!opened.delete(review.id)) opened.add(review.id); show(); });
      show(); node.append(more);
    }
    if (isNew(review)) node.querySelector('.pill').dataset.tone = 'amber';
    node.dataset.reviewId = review.id.toLowerCase(); node.dataset.key = `card-${review.id}`; node.tabIndex = -1;
    return node;
  }
  const isNew = (review) => review.is_new === true || fresh.has(review.id);
  function renderReviews(data) {
    const list = (Array.isArray(data.reviews) ? data.reviews : []).filter((review, index, all) => UUID.test(review?.id ?? '') && all.findIndex((other) => other?.id?.toLowerCase?.() === review.id.toLowerCase()) === index)
      .slice(0, 100).sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
    const unread = list.filter(isNew).length;
    const heading = cardTitle('Κριτικές', unread ? counted(unread, 'νέα', 'νέες') : whole(data.snapshot?.written_review_count ?? list.length), unread ? 'amber' : '');
    if (!list.length) return card(heading, ui.empty('Καμία κριτική ακόμα', 'Όταν γράψει κάποιος, θα τη δεις εδώ.', 'star'));
    const older = list.slice(LATEST);
    const fold = older.length ? el('details', 'fold', el('summary', '', counted(older.length, 'πιο παλιά', 'πιο παλιές')), el('div', 'reviews', older.map(reviewCard))) : null;
    if (fold) { fold.dataset.key = 'older-reviews'; fold.open = older.some((review) => review.id.toLowerCase() === params.review?.toLowerCase()); }
    return card(heading, el('div', 'reviews', list.slice(0, LATEST).map(reviewCard)), fold, data.snapshot?.reviews_complete === false ? el('p', 'hint', 'Ίσως υπάρχουν κι άλλες στο store.') : null);
  }
  async function markRead(items) {
    const ids = items.filter((review) => review?.is_new === true && UUID.test(review.id)).map(({ id }) => id).slice(0, 100);
    if (!ids.length || !ctx.visible()) return;
    for (const id of ids) fresh.add(id);
    try { await ctx.request('/store/reviews/ack', { method: 'POST', body: { ids } }); await ctx.loadSummary(); }
    catch { /* They count as new until the next time. */ }
  }
  function focusReview() {
    if (focused || !UUID.test(params.review ?? '')) return;
    const node = reviews.querySelector(`[data-review-id="${params.review.toLowerCase()}"]`);
    if (node) { focused = true; node.scrollIntoView?.({ block: 'center' }); node.focus({ preventScroll: true }); }
  }

  const loadStore = ctx.loader(status, () => ctx.request('/store'), (data) => {
    ui.swap(reviews, renderReviews(data)); focusReview(); void markRead(data.reviews ?? []);
    return renderStatus(data);
  });
  const loadVisitors = ctx.loader(visitors, () => ctx.request('/analytics'), renderVisitors);
  void loadStore(); void loadVisitors();
  return { refresh: () => Promise.all([loadStore(), loadVisitors()]) };
}
