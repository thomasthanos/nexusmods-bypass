import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { mountPushManager } from '../public/push.js';
import { createUi } from '../public/ui.js';

const key = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString('base64url');
const subscription = (vapid = key) => ({
  endpoint: 'https://web.push.apple.com/test', expirationTime: null,
  options: { applicationServerKey: Uint8Array.from(Buffer.from(vapid, 'base64url')).buffer },
  toJSON: () => ({ endpoint: 'https://web.push.apple.com/test', expirationTime: null, keys: { p256dh: key, auth: 'a'.repeat(22) } }),
  unsubscribe: async () => true
});
const settle = async () => { for (let turn = 0; turn < 8; turn++) await new Promise((resolve) => setImmediate(resolve)); };
async function setup(t, { permission = 'default', local = null, ios = false, standalone = false, requestOverride, permissionResult = 'granted', getSubscription, view = 'device' } = {}) {
  const dom = new JSDOM('<main id="push"></main>', { url: 'https://diagnostics.test' }); t.after(() => dom.window.close());
  const win = dom.window; const calls = []; const notifications = []; const order = []; let current = local;
  Object.defineProperty(win, 'isSecureContext', { value: true });
  Object.defineProperty(win.navigator, 'userAgent', { value: ios ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' : 'Desktop test' });
  Object.defineProperty(win.navigator, 'standalone', { value: standalone });
  win.matchMedia = () => ({ matches: standalone });
  win.PushManager = function PushManager() {};
  win.Notification = { permission, requestPermission() { order.push('permission'); win.Notification.permission = permissionResult; return Promise.resolve(permissionResult); } };
  const manager = { getSubscription: getSubscription ?? (async () => current), subscribe: async (options) => { order.push('subscribe'); assert.equal(options.userVisibleOnly, true); assert.equal(new Uint8Array(options.applicationServerKey)[0], 4); current = subscription(); return current; } };
  const registration = { active: {}, pushManager: manager };
  Object.defineProperty(win.navigator, 'serviceWorker', { value: { register: async (url, options) => { order.push('register'); assert.equal(url, '/sw.js'); assert.equal(options.scope, '/'); return registration; }, ready: Promise.resolve(registration) } });
  async function request(path, options = {}) {
    calls.push({ path, options }); order.push(path);
    if (requestOverride) { const result = await requestOverride(path, options); if (result !== undefined) return result; }
    if (path === '/push/config') return { public_key: key };
    if (path === '/push/subscriptions' && options.method === 'POST') return { subscription: { id: 11, provider: 'apple', user_agent: 'iPhone', expiration_time: null, created_at: 1, updated_at: 1 } };
    if (path === '/push/subscriptions') return { items: [{ id: 11, provider: 'apple', user_agent: 'iPhone', expiration_time: null, created_at: 1, updated_at: 1 }] };
    if (options.method === 'DELETE') return null;
    if (path === '/push/test') return { state: 'delivered', attempted: 1, delivered: 1, failed: 0, expired: 0, retryable: false };
    throw Error(`Unexpected ${path}`);
  }
  const container = win.document.querySelector('#push');
  const mounted = mountPushManager(container, { ui: createUi(win.document), request, notify: (...args) => notifications.push(args), view }); t.after(() => mounted.dispose());
  await settle();
  const button = (action) => container.querySelector(`[data-key="${action}"]`);
  const press = async (action) => { button(action).click(); await settle(); };
  return { press, container, mounted, win, calls, notifications, order, button, manager };
}

test('nothing asks for permission until the button is pressed, and then the question comes inside the tap', async (t) => {
  const f = await setup(t);
  assert.equal(f.order.includes('permission'), false); assert.match(f.container.textContent, /Σε αυτή τη συσκευήΚλειστές/);
  assert.equal(f.button('test'), null); assert.equal(f.button('disable'), null);
  f.order.length = 0; f.button('enable').click(); assert.deepEqual(f.order, ['permission'], 'before anything that waits');
  await settle();
  assert.deepEqual(f.order, ['permission', 'subscribe', '/push/subscriptions']); assert.match(f.container.textContent, /Ανοιχτές/);
  assert.deepEqual(f.calls.at(-1).options.body, { endpoint: 'https://web.push.apple.com/test', expirationTime: null, keys: { p256dh: key, auth: 'a'.repeat(22) } });
  assert.ok(f.button('test')); assert.ok(f.button('disable')); assert.equal(f.button('enable'), null);
});

test('a refused permission is said and leaves everything closed', async (t) => {
  const f = await setup(t, { permissionResult: 'denied' }); await f.press('enable');
  assert.equal(f.order.includes('subscribe'), false); assert.match(f.container.textContent, /ρυθμίσεις της συσκευής/); assert.equal(f.button('enable').disabled, true);
});

test('Safari on an iPhone explains the Home Screen step and never asks', async (t) => {
  const f = await setup(t, { ios: true });
  assert.match(f.container.textContent, /Προσθήκη στην οθόνη Αφετηρίας/); assert.equal(f.button('enable').disabled, true); assert.equal(f.order.includes('register'), false);
  const installed = await setup(t, { ios: true, standalone: true }); assert.equal(installed.button('enable').disabled, false);
});

test('a device that already has them on tells the server by itself', async (t) => {
  const f = await setup(t, { permission: 'granted', local: subscription() });
  assert.equal(f.calls.filter(({ options }) => options.method === 'POST').length, 1); assert.match(f.container.textContent, /Ανοιχτές/); assert.equal(f.order.includes('permission'), false);
});

test('turning them off tells the server first and keeps the subscription when it cannot', async (t) => {
  let blocked = true; let removed = 0;
  const local = { ...subscription(), unsubscribe: async () => { removed++; return true; } };
  const f = await setup(t, { permission: 'granted', local, requestOverride: (path, { method }) => { if (method === 'DELETE' && blocked) throw Object.assign(new Error('PRIVATE'), { status: 403 }); } });
  await f.press('disable');
  assert.equal(removed, 0); assert.match(f.container.textContent, /Cloudflare/); assert.doesNotMatch(f.container.textContent, /PRIVATE/); assert.equal(f.notifications.at(-1)[1], 'error');
  blocked = false; await f.press('disable');
  assert.equal(removed, 1); assert.match(f.container.textContent, /Κλειστές/); assert.ok(f.button('enable'));
});

test('a new server key or an expired subscription is renewed with one button, never silently', async (t) => {
  const old = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 2)]).toString('base64url'); const removed = [];
  for (const local of [subscription(old), { ...subscription(), expirationTime: 1 }]) {
    const f = await setup(t, { permission: 'granted', local: { ...local, unsubscribe: async () => { removed.push(1); return true; } } });
    assert.equal(f.calls.some(({ options }) => options.method === 'POST'), false); assert.match(f.container.textContent, /Θέλουν ανανέωση/); assert.equal(f.button('test'), null);
    await f.press('renew'); assert.ok(f.order.includes('subscribe')); assert.match(f.container.textContent, /Ανοιχτές/);
  }
  assert.equal(removed.length, 2);
});

test('a test says how many devices it was sent to, and cannot be pressed again for a minute', async (t) => {
  const answers = [[{ state: 'delivered', delivered: 1, failed: 0 }, /Στάλθηκε σε 1 συσκευή\./], [{ state: 'partial', delivered: 2, failed: 1 }, /Στάλθηκε σε 2 από 3 συσκευές/], [{ state: 'failed', delivered: 0, failed: 1 }, /Δεν στάλθηκε σε καμία/], [{ state: 'no_subscriptions' }, /Δεν υπάρχει συσκευή/]];
  for (const [answer, said] of answers) {
    const f = await setup(t, { permission: 'granted', local: subscription(), requestOverride: (path) => path === '/push/test' ? answer : undefined }); await f.press('test');
    assert.match(f.container.textContent, said); assert.equal(f.button('test').disabled, true); assert.match(f.button('test').textContent, /Δοκιμή σε (?:60|59)″/);
  }
  const limited = await setup(t, { permission: 'granted', local: subscription(), requestOverride: (path) => { if (path === '/push/test') throw Object.assign(new Error('limit'), { status: 429, retryAfter: 20 }); } }); await limited.press('test');
  assert.match(limited.container.textContent, /Περίμενε 20 δευτερόλεπτα/); assert.match(limited.button('test').textContent, /σε (?:20|19)″/);
});

test('the list names each device from its browser text, and removing one takes a second tap', async (t) => {
  const items = [{ id: 11, user_agent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604', updated_at: Date.now() }, { id: 12, user_agent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/143 Edg/143 <img src=x>', updated_at: Date.now() }, { id: 13, user_agent: 'something else', updated_at: Date.now() }, { id: 'bad' }];
  const f = await setup(t, { view: 'devices', permission: 'granted', local: subscription(), requestOverride: (path, { method }) => path === '/push/subscriptions' && method !== 'POST' ? { items } : undefined });
  assert.deepEqual([...f.container.querySelectorAll('.words-title')].map(({ textContent }) => textContent), ['iPhone', 'Windows · Edge', 'Άγνωστη συσκευή']);
  assert.match(f.container.querySelector('.row').textContent, /Αυτή η συσκευή/); assert.equal(f.container.querySelectorAll('img').length, 0);
  await f.press('remove-12'); assert.equal(f.calls.some(({ options }) => options.method === 'DELETE'), false); assert.match(f.button('remove-12').textContent, /Σίγουρα/);
  await f.press('remove-12'); assert.equal(f.calls.at(-1).path, '/push/subscriptions/12'); assert.equal(f.button('remove-12'), null);
});

test('removing this device also ends its own subscription, so it does not write itself again', async (t) => {
  let removed = 0;
  const f = await setup(t, { view: 'devices', permission: 'granted', local: { ...subscription(), unsubscribe: async () => { removed++; return true; } } });
  await f.press('remove-11'); await f.press('remove-11'); assert.equal(removed, 1); assert.match(f.container.textContent, /Καμία συσκευή/);
});

test('a failed start can be tried again; closing the page stops everything', async (t) => {
  let down = true;
  const f = await setup(t, { requestOverride: (path) => { if (down && path === '/push/config') throw new Error('PRIVATE'); } });
  assert.match(f.container.textContent, /Δεν τα κατάφερε/); down = false; await f.press('retry'); assert.ok(f.button('enable'));
  let finish; const late = await setup(t, { requestOverride: (path) => path === '/push/config' ? new Promise((resolve) => { finish = resolve; }) : undefined });
  const before = late.container.textContent; late.mounted.dispose(); finish({ public_key: key }); await settle(); assert.equal(late.container.textContent, before);
});
