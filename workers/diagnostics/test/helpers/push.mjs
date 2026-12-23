// A phone as the push provider sees one: real keys, and the message it can read.
const text = (value) => new TextEncoder().encode(value);
const b64 = (value) => Buffer.from(value).toString('base64url');
const concat = (...parts) => new Uint8Array(parts.flatMap((part) => [...part]));

export async function pushDevice(name = 'device') {
  const recipient = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const vapid = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', vapid.privateKey);
  return {
    recipient,
    target: { endpoint: `https://web.push.apple.com/push/${name}`, p256dh: b64(await crypto.subtle.exportKey('raw', recipient.publicKey)), auth: b64(crypto.getRandomValues(new Uint8Array(16))) },
    vapid: { publicKey: b64(await crypto.subtle.exportKey('raw', vapid.publicKey)), privateKey: jwk.d, subject: 'mailto:admin@example.com' },
    verificationKey: vapid.publicKey
  };
}

async function hkdf(input, salt, info, bits) {
  const key = await crypto.subtle.importKey('raw', input, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bits));
}

/** Decrypts one aes128gcm push message (RFC 8291). */
export async function decryptPush(device, body) {
  const wire = new Uint8Array(body);
  const sender = wire.slice(21, 86);
  const ephemeral = await crypto.subtle.importKey('raw', sender, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: ephemeral }, device.recipient.privateKey, 256);
  const ikm = await hkdf(shared, Buffer.from(device.target.auth, 'base64url'),
    concat(text('WebPush: info\0'), Buffer.from(device.target.p256dh, 'base64url'), sender), 256);
  const salt = wire.slice(0, 16);
  const cek = await hkdf(ikm, salt, text('Content-Encoding: aes128gcm\0'), 128);
  const nonce = await hkdf(ikm, salt, text('Content-Encoding: nonce\0'), 96);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const clear = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, wire.slice(86)));
  let end = clear.length - 1;
  while (clear[end] === 0) end--;
  if (clear[end] !== 2) throw new Error('The final RFC 8188 record delimiter is missing');
  return JSON.parse(new TextDecoder().decode(clear.slice(0, end)));
}
