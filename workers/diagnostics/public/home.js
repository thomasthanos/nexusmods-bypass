import { ago, calendarDay, counted, number, since } from './text.js';
import { problemRow } from './problems.js';

const SVG = 'http://www.w3.org/2000/svg';
const WIDTH = 100;
const HEIGHT = 100;

/** «Όλα καλά», the last two weeks, and one tile for everything else worth a look. */
export function mountHome(root, ctx) {
  const { doc, ui, openSheet, navigate } = ctx;
  const { el, tile, card, cardTitle, rows } = ui;

  function header({ problems: count, last_own_at: last }) {
    if (count.own_open) return ui.pageHeader(counted(count.own_open, 'ανοιχτό πρόβλημα', 'ανοιχτά προβλήματα'), last ? `Τελευταία φορά ${ago(last)}` : '', { dot: 'amber' });
    return ui.pageHeader('Όλα καλά', last ? `Κανένα πρόβλημα ${since(last)}` : 'Κανένα πρόβλημα στο extension', { dot: 'green' });
  }
  function hero() {
    const picture = el('img', 'hero'); picture.src = '/icons/hero.svg'; picture.alt = ''; picture.width = 200; picture.height = 172;
    return picture;
  }
  function gridTile({ key, icon, tone, title, sub, subTone, value, action }) {
    const node = el('button', 'card square', el('span', 'square-top', tile(icon, { tone }), value === undefined ? null : el('strong', 'square-value', value)),
      el('strong', 'words-title', title), el('span', 'words-sub', sub));
    if (subTone) node.lastElementChild.dataset.tone = subTone;
    node.type = 'button'; node.dataset.key = key; node.addEventListener('click', action); return node;
  }
  function wideTile(options) { const node = ui.row({ chevron: false, ...options }); node.classList.add('card'); return node; }

  const VERSION = { up_to_date: ['Ίδια με το GitHub'], store_behind: ['Περιμένει έγκριση η', 'amber'], store_ahead: ['Πιο νέα από το GitHub'], unknown: ['Στο Chrome Web Store'] };
  function tiles({ problems: count, store, github }) {
    const [versionText, versionTone] = VERSION[store?.version_status] ?? VERSION.unknown;
    const others = count.other_open ? `${counted(count.other_open, 'άλλο', 'άλλα')} δεν φταίμε εμείς` : 'Κανένα';
    return el('div', 'grid',
      gridTile({ key: 'problems', icon: 'bug', tone: count.own_open ? 'active' : '', title: 'Προβλήματα', value: number(count.own_open),
        sub: count.own_new ? counted(count.own_new, 'νέο', 'νέα') : others, subTone: count.own_new ? 'amber' : '', action: () => navigate('problems') }),
      gridTile({ key: 'users', icon: 'users', title: 'Χρήστες', value: number(store?.users ?? null), sub: 'Στο Chrome', action: () => navigate('store') }),
      el('div', 'grid-wide', wideTile({ key: 'version', icon: 'package', tone: 'active', title: store ? `Έκδοση ${store.version ?? '—'} στο store` : 'Έκδοση στο store',
        sub: store ? '' : 'Δεν υπάρχουν στοιχεία ακόμα', note: store ? `${versionText}${versionTone ? ` ${store.latest_release_version ?? 'νέα'}` : ''}` : '', noteTone: versionTone, action: () => navigate('store') })),
      wideTile({ key: 'reviews', icon: 'star', title: 'Κριτικές', sub: store?.new_review_count ? '' : store?.rating_average ? `${number(store.rating_average, 1)} ★ από ${number(store.rating_count)}` : 'Καμία ακόμα',
        note: store?.new_review_count ? counted(store.new_review_count, 'νέα', 'νέες') : '', noteTone: 'amber', action: () => navigate('store') }),
      wideTile({ key: 'github', icon: 'github', title: 'GitHub', sub: github?.unread ? '' : 'Τίποτα νέο', note: github?.unread ? counted(github.unread, 'νέο', 'νέα') : '', noteTone: 'amber', action: () => openSheet('github') }));
  }

  /** All failures in blue, the extension's own in orange. A finger on the chart reads any day. */
  function chart(days) {
    const top = niceTop(Math.max(...days.map(({ total }) => total)));
    const x = (index) => days.length < 2 ? WIDTH : index * WIDTH / (days.length - 1);
    const y = (value) => HEIGHT - value * HEIGHT / top;
    const line = (name) => smooth(days.map((day, index) => [x(index), y(day[name])]));
    const svg = doc.createElementNS(SVG, 'svg'); svg.setAttribute('viewBox', `0 0 ${WIDTH} ${HEIGHT}`); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('aria-hidden', 'true');
    const path = (d, className) => { const node = doc.createElementNS(SVG, 'path'); node.setAttribute('d', d); node.setAttribute('class', className); svg.append(node); };
    path(`${line('total')}L${WIDTH} ${HEIGHT}L0 ${HEIGHT}Z`, 'area-total'); path(line('total'), 'line-total'); path(line('own'), 'line-own');
    const dots = ['total', 'own'].map((name) => el('span', `chart-dot dot-${name}`));
    const cursor = el('span', 'chart-cursor');
    const plot = el('div', 'chart-plot', svg, cursor, ...dots); plot.tabIndex = 0; plot.dataset.key = 'chart'; plot.setAttribute('role', 'img');
    const values = ['total', 'own'].map(() => [el('strong'), el('span')]);
    const legend = [['total', 'Αποτυχίες'], ['own', 'Του extension']].map(([name, label], index) => el('div', 'chart-figure',
      el('span', 'chart-label', el('span', `chart-key key-${name}`), label), el('span', 'chart-value', ...values[index])));
    let shown = days.length - 1;
    function show(index) {
      shown = Math.min(days.length - 1, Math.max(0, index));
      const day = days[shown];
      ['total', 'own'].forEach((name, at) => {
        values[at][0].textContent = number(day[name]); values[at][1].textContent = shown === days.length - 1 ? 'σήμερα' : calendarDay(day.date);
        dots[at].style.left = `${x(shown)}%`; dots[at].style.top = `${y(day[name])}%`;
      });
      cursor.style.left = `${x(shown)}%`; cursor.hidden = shown === days.length - 1;
    }
    const pointed = (event) => { const box = plot.getBoundingClientRect(); if (box.width) show(Math.round((event.clientX - box.left) / box.width * (days.length - 1))); };
    plot.addEventListener('pointerdown', pointed); plot.addEventListener('pointermove', pointed);
    for (const name of ['pointerleave', 'pointercancel', 'blur']) plot.addEventListener(name, () => show(days.length - 1));
    plot.addEventListener('pointerup', (event) => { if (event.pointerType !== 'mouse') show(days.length - 1); });
    plot.addEventListener('keydown', (event) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (step) { event.preventDefault(); show(shown + step); }
    });
    plot.setAttribute('aria-label', `Αποτυχίες τις τελευταίες ${days.length} μέρες`);
    const table = el('table', 'sr-only', el('caption', '', 'Αποτυχίες ανά μέρα'), el('thead', '', el('tr', '', ...['Μέρα', 'Όλες', 'Του extension'].map((label) => el('th', '', label)))),
      el('tbody', '', days.map((day) => el('tr', '', el('td', '', calendarDay(day.date)), el('td', '', number(day.total)), el('td', '', number(day.own))))));
    show(shown);
    return el('section', 'card chart', el('h2', 'sr-only', `Τελευταίες ${days.length} μέρες`), el('div', 'chart-figures', legend),
      el('div', 'chart-body', el('span', 'grid-line grid-top', number(top)), el('span', 'grid-line grid-middle', number(top / 2)), plot),
      el('div', 'chart-days', el('span', '', calendarDay(days[0]?.date)), el('span', '', calendarDay(days[Math.floor((days.length - 1) / 2)]?.date)), el('span', '', 'σήμερα')), table);
  }

  const load = ctx.loader(root, () => ctx.loadSummary(), (data) => [header(data), hero(), data.chart?.length ? chart(data.chart) : null,
    data.attention?.length ? card(cardTitle('Θέλουν προσοχή', number(data.problems.own_open), 'amber'), rows(data.attention.map((issue) => problemRow(issue, ctx))),
      data.problems.own_open > data.attention.length ? ui.button(`Δες και τα ${number(data.problems.own_open)}`, () => navigate('problems'), { key: 'all-problems' }) : null) : null,
    tiles(data)]);
  void load();
  return { refresh: load };
}

/** The top of the scale: a round number that halves cleanly, so both lines have a whole label. */
export function niceTop(highest) {
  if (!(highest > 4)) return 4;
  const power = 10 ** Math.floor(Math.log10(highest));
  return [1, 2, 4, 6, 8, 10, 20].map((step) => step * power).find((value) => value >= highest && value % 2 === 0) ?? 20 * power;
}

/** A line through every point that never dips below or rises above its neighbours. */
export function smooth(points) {
  if (points.length < 2) return points.length ? `M${points[0].join(' ')}` : '';
  const slope = points.slice(1).map(([x, y], index) => (y - points[index][1]) / (x - points[index][0]));
  const tangent = points.map((_, index) => {
    const [before, after] = [slope[index - 1], slope[index]];
    if (before === undefined || after === undefined) return before ?? after;
    return before * after <= 0 ? 0 : 2 * before * after / (before + after);
  });
  const round = (value) => Math.round(value * 100) / 100;
  return points.slice(1).reduce((path, [x, y], index) => {
    const [x0, y0] = points[index]; const third = (x - x0) / 3;
    return `${path}C${[x0 + third, y0 + tangent[index] * third, x - third, y - tangent[index + 1] * third, x, y].map(round).join(' ')}`;
  }, `M${points[0].map(round).join(' ')}`);
}
