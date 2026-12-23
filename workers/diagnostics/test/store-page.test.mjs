import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analytics, denied, NOW, openApp, reviewId, settle, store, summary } from './helpers/app.mjs';

const review = (n, overrides = {}) => ({ id: reviewId(n), author: `Χρήστης ${n}`, rating: 5, body: `Κείμενο ${n}`, version: '4.1.7', created_at: NOW - n * 86_400_000, is_new: false, ...overrides });
const withReviews = (reviews, extra = {}) => store({ reviews, new_review_count: reviews.filter(({ is_new }) => is_new).length, ...extra });
const answers = (table) => (path) => table[path];
const cards = (app) => app.all('.review').map((node) => node.querySelector('h3').textContent);

test('users, stars and visitors are three different numbers and are named so', async (t) => {
  const app = openApp(t); await app.open('store');
  assert.deepEqual(app.all('.figures > div').map((node) => node.textContent), ['Χρήστες4.321', 'Αστέρια4,5 ★', 'Ψήφοι12', 'Τώρα7', '7 μέρες512+12%', 'Σύνολο3.200']);
  assert.match(app.text('#view'), /Έκδοση 4\.1\.7Ίδια με το GitHub/); assert.match(app.text('#view'), /Σύνολο από 1 Σεπ 2026/); assert.match(app.text('#view'), /Καμία κριτική ακόμα/);
});

test('a version that waits for approval says which one', async (t) => {
  const base = store(); const app = openApp(t, answers({ '/store': { ...base, snapshot: { ...base.snapshot, latest_release_version: '4.1.8', version_status: 'store_behind', latest_release_url: 'https://evil.example/' } } })); await app.open('store');
  assert.match(app.text('#view'), /Η 4\.1\.8 περιμένει έγκριση/);
  assert.deepEqual(app.all('#view a').map(({ href }) => new URL(href).hostname), ['chromewebstore.google.com'], 'a link that is not a release of this repository is left out');
});

test('missing numbers are dashes, never zeros or made up; one source down leaves the other', async (t) => {
  for (const [state, said] of [['not_configured', /Δεν έχει συνδεθεί/], ['unavailable', /δεν απαντάει τώρα/]]) {
    const app = openApp(t, answers({ '/analytics': analytics({ state, message: 'PRIVATE' }) })); await app.open('store');
    assert.match(app.text('#view'), said); assert.match(app.text('#view'), /Τώρα—7 μέρες—Σύνολο—/); assert.match(app.text('#view'), /4\.321/); assert.doesNotMatch(app.text(), /PRIVATE|NaN/);
  }
  const down = openApp(t, (path) => { if (path === '/analytics') throw denied(503); if (path === '/store') return { snapshot: null, reviews: [] }; }); await down.open('store');
  assert.match(down.text('#view'), /Το store δεν έδωσε στοιχεία ακόμα/); assert.match(down.text('#view'), /Δεν φόρτωσε/);
  const flat = openApp(t, answers({ '/analytics': analytics({ previous_weekly_active: 0, weekly_change_percent: null, quality: { sampled: true } }) })); await flat.open('store');
  assert.doesNotMatch(flat.text('.figures'), /%/); assert.match(flat.text('#view'), /δείγμα, όχι όλοι/);
});

test('old store numbers say how old they are', async (t) => {
  const base = store(); const app = openApp(t, answers({ '/store': { ...base, snapshot: { ...base.snapshot, fetched_at: NOW - 3 * 3_600_000 } } })); await app.open('store');
  assert.match(app.text('#view'), /Παλιά στοιχεία, από πριν 3 ώρες/);
});

test('new reviews are read by being shown, stay marked while the page is open, and the icon follows', async (t) => {
  let unread = true;
  const app = openApp(t, (path) => path === '/store' ? withReviews([review(1, { is_new: unread }), review(2)]) : path === '/store/reviews/ack' ? (unread = false, { ok: true }) : path.startsWith('/summary') ? summary({ badge_count: unread ? 1 : 0 }) : undefined);
  await app.open('store');
  assert.deepEqual(app.calls.find(({ method }) => method === 'POST').body, { ids: [reviewId(1)] }); assert.equal(app.badges.at(-1), 0);
  assert.equal(app.all('.review .pill').length, 1); await app.refresh(); assert.equal(app.all('.review .pill').length, 1); assert.equal(app.paths('POST').length, 1);
  await app.open('home'); await app.open('store'); assert.equal(app.all('.review .pill').length, 0);
});

test('three reviews show, the rest fold; a notification opens the one it was about', async (t) => {
  const reviews = [5, 2, 4, 1, 3].map((n) => review(n, { rating: n }));
  const app = openApp(t, answers({ '/store': withReviews(reviews) })); await app.open('store');
  assert.deepEqual(cards(app), ['Χρήστης 1', 'Χρήστης 2', 'Χρήστης 3', 'Χρήστης 4', 'Χρήστης 5']); assert.equal(app.keyed('older-reviews').open, false); assert.equal(app.keyed('older-reviews').querySelectorAll('.review').length, 2);
  assert.equal(app.one('.stars').getAttribute('aria-label'), '1 από 5 αστέρια');
  const linked = openApp(t, answers({ '/store': withReviews(reviews) }), { url: `https://diagnostics.test/?review=${reviewId(5).toUpperCase()}` }); await settle();
  assert.equal(linked.text('h1'), 'Store'); assert.equal(linked.keyed('older-reviews').open, true); assert.equal(linked.document.activeElement.dataset.reviewId, reviewId(5));
});

test('a long review opens in place and stays open through a refresh; its text is only text', async (t) => {
  const body = `<script>alert(1)</script> ${'πολλά λόγια '.repeat(60)}`;
  const app = openApp(t, answers({ '/store': withReviews([review(1, { body }), review(2, { body: '  ' }), { id: 'bad' }, review(1)]) })); await app.open('store');
  assert.equal(app.all('.review').length, 2); assert.equal(app.all('#view script').length, 0); assert.match(app.text('.review'), /<script>/); assert.match(app.all('.review')[1].textContent, /Χωρίς κείμενο/);
  const more = () => app.keyed(`more-${reviewId(1)}`);
  assert.equal(more().textContent, 'Όλο το κείμενο'); await app.click(more()); await app.refresh();
  assert.equal(more().getAttribute('aria-expanded'), 'true'); assert.equal(app.one('.review .clamped'), null); await app.click(more()); assert.ok(app.one('.review .clamped'));
});
