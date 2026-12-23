// Greek words, numbers and dates, the same on every page.
const MONTHS = ['Ιαν', 'Φεβ', 'Μαρ', 'Απρ', 'Μαΐ', 'Ιουν', 'Ιουλ', 'Αυγ', 'Σεπ', 'Οκτ', 'Νοε', 'Δεκ'];
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const BROWSERS = { chrome: 'Chrome', edge: 'Edge', firefox: 'Firefox', safari: 'Safari', opera: 'Opera', brave: 'Brave', other: 'Άλλος browser' };
const SYSTEMS = { windows: 'Windows', macos: 'macOS', linux: 'Linux', android: 'Android', ios: 'iOS', chromeos: 'ChromeOS', other: 'Άλλο' };
const DESTINATIONS = { browser: 'Κατέβασμα στον browser', vortex: 'Αποστολή στο Vortex', mo2: 'Αποστολή στο Mod Organizer 2' };
const MODES = { manual: 'Χειροκίνητα', auto: 'Αυτόματα' };
const own = (table, key) => Object.hasOwn(table, key ?? '') ? table[key] : null;
const instant = (value) => {
  const time = value === null || value === undefined || value === '' ? NaN : new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
};

/** 12345,6 is 12.345,6 in Greek; anything that is not a number is a dash. */
export function number(value, decimals = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  const [whole, fraction] = Math.abs(value).toFixed(decimals).split('.');
  const sign = value < 0 && Number(value.toFixed(decimals)) !== 0 ? '−' : '';
  return `${sign}${whole.replace(/\B(?=(\d{3})+$)/g, '.')}${fraction ? `,${fraction}` : ''}`;
}
export const counted = (value, one, many) => `${number(value)} ${value === 1 ? one : many}`;
export const times = (value) => counted(value, 'φορά', 'φορές');

function span(milliseconds) {
  const elapsed = Math.max(0, milliseconds);
  if (elapsed < HOUR) return counted(Math.max(1, Math.floor(elapsed / MINUTE)), 'λεπτό', 'λεπτά');
  if (elapsed < DAY) return counted(Math.floor(elapsed / HOUR), 'ώρα', 'ώρες');
  if (elapsed < 60 * DAY) return counted(Math.floor(elapsed / DAY), 'μέρα', 'μέρες');
  return counted(Math.floor(elapsed / (30 * DAY)), 'μήνα', 'μήνες');
}
export function ago(value, now = Date.now()) {
  const time = instant(value);
  if (time === null) return '—';
  return now - time < MINUTE ? 'μόλις τώρα' : `πριν ${span(now - time)}`;
}
export function since(value, now = Date.now()) {
  const time = instant(value);
  return time === null ? '' : now - time < MINUTE ? 'μόλις τώρα' : `εδώ και ${span(now - time)}`;
}
export function dateTime(value) {
  const time = instant(value);
  if (time === null) return '—';
  const date = new Date(time);
  const year = date.getFullYear() === new Date().getFullYear() ? '' : ` ${date.getFullYear()}`;
  return `${date.getDate()} ${MONTHS[date.getMonth()]}${year}, ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}
/** A calendar day as the server sends it, 2026-12-23. */
export function calendarDay(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '');
  return match && MONTHS[match[2] - 1] ? `${Number(match[3])} ${MONTHS[match[2] - 1]}` : '—';
}
export const browserName = (value) => own(BROWSERS, value) ?? value ?? null;
export const systemName = (value) => own(SYSTEMS, value) ?? value ?? null;
export const destinationName = (value) => own(DESTINATIONS, value) ?? value ?? null;
export const modeName = (value) => own(MODES, value) ?? value ?? null;
export const browserNames = Object.freeze(Object.entries(BROWSERS));

const parts = (version) => /^(\d+)\.(\d+)\.(\d+)$/.exec(version ?? '')?.slice(1).map(Number) ?? null;
export function newerVersion(a, b) {
  const [x, y] = [parts(a), parts(b)];
  if (!x || !y) return false;
  const at = x.findIndex((value, index) => value !== y[index]);
  return at >= 0 && x[at] > y[at];
}
/** The release a fix is most likely in: one already out after the last failure, or else the next one. */
export function fixVersion(lastFailing, latest) {
  if (newerVersion(latest, lastFailing)) return latest;
  const last = parts(lastFailing);
  return last ? `${last[0]}.${last[1]}.${last[2] + 1}` : '';
}
