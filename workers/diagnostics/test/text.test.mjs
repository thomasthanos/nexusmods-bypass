import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ago, browserName, calendarDay, dateTime, fixVersion, newerVersion, number, since, times } from '../public/text.js';
import { niceTop, smooth } from '../public/home.js';

const NOW = Date.UTC(2026, 11, 23, 12);
const back = (minutes) => NOW - minutes * 60_000;

test('numbers are written the Greek way and nothing is ever NaN', () => {
  assert.deepEqual([number(0), number(999), number(1234567), number(4.56, 1), number(-1500), number(-0.2)], ['0', '999', '1.234.567', '4,6', '−1.500', '0']);
  for (const value of [null, undefined, NaN, Infinity, '12']) assert.equal(number(value), '—');
  assert.deepEqual([times(1), times(14)], ['1 φορά', '14 φορές']);
});

test('time that passed is said in the largest unit that fits', () => {
  const said = [[0, 'μόλις τώρα'], [1, 'πριν 1 λεπτό'], [59, 'πριν 59 λεπτά'], [60, 'πριν 1 ώρα'], [150, 'πριν 2 ώρες'], [1440, 'πριν 1 μέρα'], [20 * 1440, 'πριν 20 μέρες'], [70 * 1440, 'πριν 2 μήνες'], [-5, 'μόλις τώρα']];
  for (const [minutes, text] of said) assert.equal(ago(back(minutes), NOW), text);
  assert.equal(since(back(3000), NOW), 'εδώ και 2 μέρες');
  assert.equal(ago(new Date(back(60)).toISOString(), NOW), 'πριν 1 ώρα');
  for (const value of [null, undefined, '', 'soon']) { assert.equal(ago(value, NOW), '—'); assert.equal(since(value, NOW), ''); assert.equal(dateTime(value), '—'); }
  assert.match(dateTime(Date.UTC(2020, 4, 9, 12)), /^9 Μαΐ 2020, \d\d:\d\d$/);
  assert.deepEqual([calendarDay('2026-12-03'), calendarDay('2026-13-03'), calendarDay(null)], ['3 Δεκ', '—', '—']);
  assert.deepEqual([browserName('firefox'), browserName('__proto__'), browserName(null)], ['Firefox', '__proto__', null]);
});

test('the suggested fix version is one already out after the last failure, or else the next', () => {
  assert.equal(newerVersion('4.1.10', '4.1.9'), true); assert.equal(newerVersion('4.1.7', '4.1.7'), false); assert.equal(newerVersion('soon', '4.1.7'), false);
  assert.equal(fixVersion('4.1.7', '4.1.7'), '4.1.8');
  assert.equal(fixVersion('4.1.6', '4.2.0'), '4.2.0');
  assert.equal(fixVersion('4.1.9', undefined), '4.1.10');
  assert.equal(fixVersion('4.1.9-beta', '4.1.9'), '');
});

test('the chart scale is round, halves to whole numbers and holds the highest day', () => {
  assert.deepEqual([0, 3, 5, 9, 11, 35, 100, 101, 8300].map(niceTop), [4, 4, 6, 10, 20, 40, 100, 200, 10000]);
  for (let highest = 0; highest < 3000; highest += 7) { const top = niceTop(highest); assert.ok(top >= highest && Number.isInteger(top / 2), `${highest} → ${top}`); }
});

test('the chart line passes every point and never leaves the range between two of them', () => {
  assert.equal(smooth([]), ''); assert.equal(smooth([[0, 5]]), 'M0 5');
  const points = [[0, 100], [10, 20], [20, 90], [30, 90], [40, 0]];
  const curves = smooth(points).split('C').slice(1).map((part) => part.split(' ').map(Number));
  curves.forEach(([, y1, , y2, x, y], index) => {
    assert.deepEqual([x, y], points[index + 1]);
    const [low, high] = [points[index][1], points[index + 1][1]].sort((a, b) => a - b);
    for (const value of [y1, y2]) assert.ok(value >= low - 0.01 && value <= high + 0.01, `${value} between ${low} and ${high}`);
  });
});
