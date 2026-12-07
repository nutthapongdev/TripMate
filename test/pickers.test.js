import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarDays, formatTime, shiftMonth } from '../public/pickers.js';

test('calendar presents Sunday-first consecutive weeks including leap day', () => {
  const days = calendarDays('2028-02-19');
  assert.equal(days.length, 42);
  assert.equal(days[0], '2028-01-30');
  assert.ok(days.includes('2028-02-29'));
  assert.equal(days.at(-1), '2028-03-11');
});

test('month navigation preserves a valid day and crosses year boundaries', () => {
  assert.equal(shiftMonth('2028-01-31', 1), '2028-02-29');
  assert.equal(shiftMonth('2026-01-31', -1), '2025-12-31');
  assert.equal(shiftMonth('2026-12-12', 1), '2027-01-12');
});

test('the clock accepts any valid minute and rejects invalid 24-hour values', () => {
  assert.equal(formatTime('0', '5'), '00:05');
  assert.equal(formatTime('23', '59'), '23:59');
  assert.equal(formatTime('24', '00'), '');
  assert.equal(formatTime('09', '60'), '');
  assert.equal(formatTime('', '00'), '');
});
