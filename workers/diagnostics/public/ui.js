import { createIcon } from './ui-icons.js';

/**
 * Text-only DOM builders shared by every page: cards, rows, tiles, buttons.
 * Every value is assigned through textContent or attributes; HTML is never parsed.
 */
export function createUi(doc) {
  function el(tag, className = '', ...content) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    node.append(...content.flat().filter((item) => item !== null && item !== undefined && item !== ''));
    return node;
  }
  const icon = (name) => createIcon(doc, name);
  function button(label, action, { icon: iconName, kind = '', key, type = 'button' } = {}) {
    const node = el('button', `button ${kind ? `button-${kind}` : ''}`.trim(), iconName ? icon(iconName) : null, el('span', '', label));
    node.type = type;
    if (key) node.dataset.key = key;
    if (action) node.addEventListener('click', action);
    return node;
  }
  /** The dark square an icon sits in; white when it is on, with a small dot for a state. */
  function tile(name, { tone = '', dot = '' } = {}) {
    const node = el('span', 'tile', icon(name)); node.setAttribute('aria-hidden', 'true');
    if (tone) node.dataset.tone = tone;
    if (dot) { const mark = el('span', 'tile-dot'); mark.dataset.tone = dot; node.append(mark); }
    return node;
  }
  function words(title, sub, note, noteTone) {
    const copy = el('span', 'words', el('strong', 'words-title', title), sub ? el('span', 'words-sub', sub) : null);
    if (note) { const line = el('span', 'words-note', note); if (noteTone) line.dataset.tone = noteTone; copy.append(line); }
    return copy;
  }
  /** One line of a list. A link when it has an address, a button when it does something, else plain. */
  function row({ key, icon: iconName, tone, dot, title, sub, note, noteTone, end, href, action, chevron = Boolean(action) }) {
    const node = el(href ? 'a' : action ? 'button' : 'div', 'row', iconName ? tile(iconName, { tone, dot }) : null, words(title, sub, note, noteTone), end);
    if (key) node.dataset.key = key;
    if (href) { node.href = href; node.target = '_blank'; node.rel = 'noopener noreferrer'; node.append(mark('external')); }
    else if (action) { node.type = 'button'; node.addEventListener('click', action); if (chevron) node.append(mark('chevron')); }
    return node;
  }
  function mark(name) { const node = el('span', 'row-mark', icon(name)); node.setAttribute('aria-hidden', 'true'); return node; }
  /** The number at the end of a row, with its word below it. */
  const figure = (value, unit) => el('span', 'figure', el('strong', '', value), unit ? el('span', '', unit) : null);
  function card(...content) { return el('section', 'card', ...content); }
  function cardTitle(title, count, tone) {
    const heading = el('div', 'card-title', el('h2', '', title));
    if (count !== undefined && count !== null) { const badge = el('span', 'count', String(count)); if (tone) badge.dataset.tone = tone; heading.append(badge); }
    return heading;
  }
  const rows = (items) => el('div', 'rows', items);
  function pageHeader(title, sub, { dot } = {}) {
    const header = el('header', 'page-header');
    if (dot) { const light = el('span', 'light'); light.dataset.tone = dot; light.setAttribute('aria-hidden', 'true'); header.append(light); }
    header.append(el('div', 'page-words', el('h1', '', title), sub ? el('p', '', sub) : null));
    return header;
  }
  function empty(title, text, iconName = 'check') { return el('div', 'empty', tile(iconName), words(title, text)); }
  function loading(text = 'Φορτώνει…') { const node = el('div', 'loading', el('span', 'spinner'), text); node.setAttribute('role', 'status'); return node; }
  function failure(text, retry) {
    const box = el('div', 'failure', el('p', '', text)); box.setAttribute('role', 'alert');
    if (retry) box.append(button('Ξανά', retry, { icon: 'sync', key: 'retry' }));
    return box;
  }
  function toggle({ key, title, sub, icon: iconName, checked, action }) {
    const input = el('input', 'switch'); input.type = 'checkbox'; input.checked = checked; input.dataset.key = key; input.setAttribute('role', 'switch');
    input.addEventListener('change', () => { void action(input); });
    return el('label', 'row', iconName ? tile(iconName) : null, words(title, sub), input);
  }
  /** Replaces what is shown without losing the reader's place: the focused control and the opened parts stay. */
  function swap(target, ...content) {
    const focused = target.contains(doc.activeElement) ? doc.activeElement.dataset.key : undefined;
    const open = new Set([...target.querySelectorAll('details[data-key][open]')].map((item) => item.dataset.key));
    target.replaceChildren(...content.flat().filter(Boolean));
    for (const item of target.querySelectorAll('details[data-key]')) if (open.has(item.dataset.key)) item.open = true;
    if (focused) [...target.querySelectorAll('[data-key]')].find((item) => item.dataset.key === focused)?.focus({ preventScroll: true });
  }
  return { el, icon, button, tile, row, figure, card, cardTitle, rows, pageHeader, empty, loading, failure, toggle, swap };
}
