// Tarih ve sayı yazımı (çok gözlü tarama M31, M41, M42, M43; 15 Aralık 2026): kartta "gecikti" kaç gün olduğunu
// söylemiyordu, başka yılın tarihi yılsız yazılıyordu, İngilizcede yüzde "%53" çıkıyordu.
import test from 'node:test';
import assert from 'node:assert/strict';
import { formatPercent, isTaskLate, lateDays, lateText, shortDate } from '../../src/shared/dateText.js';

const now = Date.parse('2026-12-15T09:00:00+03:00');

test('gecikme eki gün sayısını söyler; bugün geçen saatli termin "gecikti"', () => {
  const t = { status: 'todo', dueAt: '2026-11-18T20:59:00Z' }; // 18 Kas 23:59 İstanbul
  assert.equal(isTaskLate(t, now), true);
  assert.equal(lateDays(t, now), 27);
  assert.equal(lateText(t, now), ' · 27 gün gecikti');
  const sabah = { status: 'doing', dueAt: '2026-12-15T05:00:00Z' }; // bugün 08:00
  assert.equal(isTaskLate(sabah, now), true);
  assert.equal(lateText(sabah, now), ' · gecikti');
  const gunluk = { status: 'todo', date: '2026-12-14' };
  assert.equal(lateText(gunluk, now), ' · 1 gün gecikti');
  assert.equal(isTaskLate({ status: 'done', date: '2026-12-01' }, now), false);
  assert.equal(isTaskLate({ status: 'todo', date: '2026-12-15' }, now), false);
});

test('kısa tarih: bu yılın tarihi yılsız, başka yılınki yıllı', () => {
  assert.equal(shortDate('2026-11-18', { now }), '18 Kas');
  assert.equal(shortDate('2025-11-18', { now }), '18 Kas 2025');
  assert.equal(shortDate('2027-01-04T06:00:00Z', { now, time: true }), '4 Oca 2027 09:00');
});

test('yüzde dilin kuralıyla yazılır', () => {
  assert.equal(formatPercent(53), '%53');
  assert.equal(formatPercent(53, 'en-GB'), '53%');
  assert.equal(formatPercent(0), '%0');
});
