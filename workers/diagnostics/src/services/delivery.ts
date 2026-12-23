import { buildPushPayload } from '@block65/webcrypto-web-push';
import { sanitizeText } from '../utils/sanitize.ts';
import type { DiscordEmbed } from './issue-message.ts';

export type DeliveryResult = {
  ok: boolean;
  status: number | null;
  retryable: boolean;
  expired: boolean;
  retry_after_ms: number | null;
  reason: 'delivered' | 'http_error' | 'network_error' | 'invalid_config' | 'invalid_subscription' | 'payload_too_large';
};

export type PushTarget = {
  endpoint: string;
  p256dh: string;
  auth: string;
  expiration_time?: number | null;
};

export type PushPayload = {
  title: string;
  body: string;
  tag: string;
  data: { url: string; issue_id: number | null; fingerprint: string | null; trigger: string; review_id?: string; github_number?: number };
  badge_count: number;
};

type DeliveryOptions = { timeoutMs?: number; now?: number };
type VapidConfig = { publicKey: string; privateKey: string; subject: string };

const MAX_PUSH_BYTES = 3993;
// How long the provider keeps one for a phone that is off or out of reach. At five minutes most were lost.
const PUSH_TTL_SECONDS = 24 * 60 * 60;
const MAX_RETRY_AFTER_MS = 86_400_000;
const MAX_TIMEOUT_MS = 5000;
const encoder = new TextEncoder();

function failure(reason: DeliveryResult['reason'], expired = false): DeliveryResult {
  return { ok: false, status: null, retryable: false, expired, retry_after_ms: null, reason };
}

function secureUrl(value: string): URL {
  if (typeof value !== 'string' || value.length > 4096 || /[\u0000-\u0020\u007f\\#]/.test(value)) throw new Error('Invalid HTTPS URL');
  const authority = /^https:\/\/([^/?#]*)/i.exec(value)?.[1];
  if (!authority || authority.includes('@')) throw new Error('Invalid HTTPS authority');
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash || !url.hostname || url.hostname.endsWith('.')) throw new Error('Invalid HTTPS URL');
  return url;
}

function pushEndpoint(value: string): URL {
  const url = secureUrl(value);
  const host = url.hostname;
  // Provider-owned suffixes documented by Apple, Mozilla Autopush and Microsoft WNS.
  const known = host === 'fcm.googleapis.com'
    || host.endsWith('.push.apple.com')
    || host === 'push.services.mozilla.com'
    || host.endsWith('.push.services.mozilla.com')
    || host.endsWith('.notify.windows.com');
  if (!known || !/^[a-z0-9.-]+$/.test(host)) throw new Error('Unsupported push provider');
  return url;
}

function decodeKey(value: string, length: number): Uint8Array<ArrayBuffer> {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value) || value.length !== Math.ceil(length * 4 / 3)) throw new Error('Invalid key encoding');
  const decoded = atob(value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4));
  const result = Uint8Array.from(decoded, (character) => character.charCodeAt(0));
  const canonical = btoa(String.fromCharCode(...result)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  if (result.byteLength !== length || canonical !== value) throw new Error('Invalid key length');
  return result;
}

function encodeKey(value: Uint8Array): string {
  return btoa(String.fromCharCode(...value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function validateSubscription(target: PushTarget, now: number): Promise<URL> {
  const endpoint = pushEndpoint(target.endpoint);
  if (target.expiration_time !== undefined && target.expiration_time !== null && (!Number.isFinite(target.expiration_time) || target.expiration_time < 0)) throw new Error('Invalid expiration');
  if (!Number.isFinite(now) || now < 0) throw new Error('Invalid current time');
  decodeKey(target.auth, 16);
  const key = decodeKey(target.p256dh, 65);
  if (key[0] !== 4) throw new Error('Invalid public key format');
  await crypto.subtle.importKey('raw', key, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  return endpoint;
}

async function validateVapid(vapid: VapidConfig): Promise<void> {
  if (typeof vapid.subject !== 'string' || vapid.subject.length > 2048 || /[\u0000-\u0020\u007f]/.test(vapid.subject)) throw new Error('Invalid VAPID subject');
  if (vapid.subject.startsWith('mailto:')) {
    if (!/^mailto:[A-Za-z0-9.!#$%&'*+/=^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/.test(vapid.subject) || vapid.subject.includes('?') || vapid.subject.includes('#')) throw new Error('Invalid VAPID contact');
  } else {
    secureUrl(vapid.subject);
  }
  const publicBytes = decodeKey(vapid.publicKey, 65);
  decodeKey(vapid.privateKey, 32);
  if (publicBytes[0] !== 4) throw new Error('Invalid VAPID public key');
  const algorithm = { name: 'ECDSA', namedCurve: 'P-256' };
  const publicKey = await crypto.subtle.importKey('raw', publicBytes, algorithm, false, ['verify']);
  const privateKey = await crypto.subtle.importKey('jwk', {
    kty: 'EC', crv: 'P-256', x: encodeKey(publicBytes.slice(1, 33)), y: encodeKey(publicBytes.slice(33, 65)), d: vapid.privateKey,
  }, algorithm, false, ['sign']);
  // Importing JWKs alone need not prove that the private scalar matches x/y.
  const proof = encoder.encode('diagnostics-vapid-key-pair-check');
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, proof);
  if (!await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, publicKey, signature, proof)) throw new Error('VAPID key pair mismatch');
}

function retryAfter(header: string | null, now: number): number | null {
  if (!header || header.length > 128) return null;
  const value = header.trim();
  if (/^\d+(?:\.\d+)?$/.test(value)) {
    const milliseconds = Number(value) * 1000;
    return Number.isFinite(milliseconds) ? Math.min(MAX_RETRY_AFTER_MS, Math.max(0, Math.ceil(milliseconds))) : null;
  }
  if (!/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(value)) return null;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.min(MAX_RETRY_AFTER_MS, Math.max(0, date - now)) : null;
}

async function deliver(url: URL, init: RequestInit, options: DeliveryOptions, push: boolean,
  read?: (response: Response) => Promise<void>): Promise<DeliveryResult> {
  const controller = new AbortController();
  const requested = options.timeoutMs ?? MAX_TIMEOUT_MS;
  const timeout = Number.isFinite(requested) ? Math.max(1, Math.min(MAX_TIMEOUT_MS, requested)) : MAX_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url.href, { ...init, redirect: 'manual', signal: controller.signal });
    const retryable = response.status === 408 || response.status === 425 || response.status === 429 || response.status >= 500;
    const retry = retryable ? retryAfter(response.headers.get('retry-after'), options.now ?? Date.now()) : null;
    // The provider body may be unbounded and may contain subscription credentials.
    if (response.ok && read) await read(response);
    else if (response.body) void response.body.cancel().catch(() => undefined);
    return { ok: response.ok, status: response.status, retryable: !response.ok && retryable, expired: push && (response.status === 404 || response.status === 410), retry_after_ms: retry, reason: response.ok ? 'delivered' : 'http_error' };
  } catch {
    return { ok: false, status: null, retryable: true, expired: false, retry_after_ms: null, reason: 'network_error' };
  } finally {
    clearTimeout(timer);
  }
}

function checkedPayload(payload: PushPayload): PushPayload {
  if (!payload || typeof payload.title !== 'string' || typeof payload.body !== 'string' || typeof payload.tag !== 'string' || !payload.data || typeof payload.data.trigger !== 'string') throw new Error('Invalid push payload');
  if (!Number.isSafeInteger(payload.badge_count) || payload.badge_count < 0) throw new Error('Invalid badge count');
  if (payload.data.issue_id !== null && (!Number.isSafeInteger(payload.data.issue_id) || payload.data.issue_id <= 0)) throw new Error('Invalid issue ID');
  if (payload.data.fingerprint !== null && !/^[a-f0-9]{64}$/.test(payload.data.fingerprint)) throw new Error('Invalid fingerprint');
  if (payload.data.review_id !== undefined && !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(payload.data.review_id)) throw new Error('Invalid review ID');
  if (payload.data.github_number !== undefined && (!Number.isSafeInteger(payload.data.github_number) || payload.data.github_number <= 0)) throw new Error('Invalid GitHub number');
  secureUrl(payload.data.url);
  return {
    title: sanitizeText(payload.title), body: sanitizeText(payload.body), tag: payload.data.fingerprint ?? sanitizeText(payload.tag),
    data: { url: payload.data.url, issue_id: payload.data.issue_id, fingerprint: payload.data.fingerprint, trigger: sanitizeText(payload.data.trigger), ...(payload.data.review_id ? { review_id: payload.data.review_id } : {}),
      ...(payload.data.github_number ? { github_number: payload.data.github_number } : {}) }, badge_count: payload.badge_count,
  };
}

export async function sendWebPush(target: PushTarget, payload: PushPayload, vapid: VapidConfig, options: DeliveryOptions = {}): Promise<DeliveryResult> {
  let endpoint: URL;
  try {
    endpoint = await validateSubscription(target, options.now ?? Date.now());
    if (target.expiration_time !== undefined && target.expiration_time !== null && target.expiration_time <= (options.now ?? Date.now())) return failure('invalid_subscription', true);
  } catch {
    return failure('invalid_subscription');
  }
  let value: PushPayload;
  try {
    value = checkedPayload(payload);
    if (encoder.encode(JSON.stringify(value)).byteLength > MAX_PUSH_BYTES) return failure('payload_too_large');
    await validateVapid(vapid);
  } catch {
    return failure('invalid_config');
  }
  try {
    const topic = value.data.fingerprint?.slice(0, 32);
    const urgent = value.data.trigger === 'REGRESSION' || value.data.trigger === 'NEW_CRITICAL' || value.data.trigger === 'UPSTREAM_CHANGE';
    const request = await buildPushPayload({ data: { ...value }, options: { ttl: PUSH_TTL_SECONDS, urgency: urgent ? 'high' : 'normal', ...(topic ? { topic } : {}) } }, {
      endpoint: endpoint.href, expirationTime: target.expiration_time ?? null, keys: { p256dh: target.p256dh, auth: target.auth },
    }, vapid);
    return await deliver(endpoint, request, options, true);
  } catch {
    return failure('invalid_config');
  }
}

function discordWebhook(value: string, messageId: string | null): URL {
  const url = secureUrl(value);
  if (!['discord.com', 'discordapp.com', 'canary.discord.com'].includes(url.hostname) || url.search || !/^\/api\/(?:v10\/)?webhooks\/[0-9]{1,32}\/[A-Za-z0-9_-]{20,200}$/.test(url.pathname)) throw new Error('Invalid Discord webhook');
  if (messageId !== null) {
    if (!/^[0-9]{1,32}$/.test(messageId)) throw new Error('Invalid Discord message');
    url.pathname += `/messages/${messageId}`;
  }
  // With wait=true Discord stores the message before answering, and the answer names it.
  else url.searchParams.set('wait', 'true');
  return url;
}

const MAX_DISCORD_ANSWER_BYTES = 65_536;
async function postedMessageId(response: Response): Promise<string | null> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_DISCORD_ANSWER_BYTES) { void reader.cancel().catch(() => undefined); return null; }
    chunks.push(value);
  }
  try {
    const id = (JSON.parse(await new Blob(chunks as Uint8Array<ArrayBuffer>[]).text()) as { id?: unknown }).id;
    return typeof id === 'string' && /^[0-9]{1,32}$/.test(id) ? id : null;
  } catch { return null; }
}

/** Posts a message, or edits the one named. message_id is the posted message, when Discord named it. */
export async function sendDiscordMessage(webhookUrl: string, messageId: string | null, embed: DiscordEmbed,
  options: DeliveryOptions = {}): Promise<DeliveryResult & { message_id: string | null }> {
  let url: URL;
  try { url = discordWebhook(webhookUrl, messageId); }
  catch { return { ...failure('invalid_config'), message_id: null }; }
  const body = JSON.stringify({
    ...(messageId === null ? { username: 'NexusMods Bypass' } : {}),
    allowed_mentions: { parse: [] }, embeds: [embed]
  });
  let posted: string | null = null;
  const result = await deliver(url, { method: messageId === null ? 'POST' : 'PATCH', headers: { 'content-type': 'application/json' }, body },
    options, false, messageId === null ? async (response) => { posted = await postedMessageId(response); } : undefined);
  return { ...result, message_id: posted };
}
