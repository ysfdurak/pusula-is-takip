// Kurulumun saat dilimi (27 Aralık 2026): Türkiye dışındaki kurumda termin, gecikme, takvim, tekrar ve özet kurumun saatiyledir.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { saatDilimiKur } from '../../src/shared/saat-dilimi.js';
import { terminAni, terminIso } from '../../src/shared/termin.js';
import { dueFromDay } from '../../src/shared/taskCommands.js';
import { isTaskLate, shortDate, dueDay } from '../../src/shared/dateText.js';
import { localClock } from '../../src/shared/digest.js';
import { nextDue, recurringCopy } from '../../src/shared/recurrence.js';
import { buildDashboardStats } from '../../src/shared/dashboardStats.js';
import { loadConfig } from '../../server/config.js';
import { withoutZone } from './saatDilimiYardimci.js';

afterEach(() => saatDilimiKur(''));
const t = (s) => Date.parse(s);
const iso = (ms) => new Date(ms).toISOString();

test('günlük termin kurulumun gün sonudur; gecikme ona göre başlar', () => {
  const task = { status: 'todo', date: '2027-01-15' };
  assert.equal(terminAni(task), t('2027-01-15T20:59:59.999Z'), 'Türkiye');
  saatDilimiKur('America/New_York');
  assert.equal(terminIso(task), '2027-01-16T04:59:59.999Z');
  assert.equal(dueFromDay('2027-01-15', t('2027-01-01T12:00:00Z')), '2027-01-16T04:59:59.999Z');
  assert.equal(isTaskLate(task, t('2027-01-15T22:00:00Z')), false, 'New York 17.00: gün bitmedi');
  assert.equal(isTaskLate(task, t('2027-01-16T05:00:00Z')), true);
  assert.equal(dueDay({ dueAt: '2027-01-16T04:59:59.999Z' }), '2027-01-15');
  assert.equal(shortDate('2027-01-16T04:59:59.999Z', { time: true, now: t('2027-01-10T12:00:00Z') }), '15 Oca 23:59');
  assert.equal(shortDate('2027-01-15', { now: t('2027-01-10T12:00:00Z') }), '15 Oca', 'yalnız gün kaymaz');
});

test('tekrar eden iş yaz saati değişince aynı saatte kalır', () => {
  saatDilimiKur('Europe/London');
  // Londra 28 Mart 2027'de saati ileri alır: 09.00 = 09:00Z → 08:00Z
  assert.equal(iso(nextDue('2027-03-27T09:00:00.000Z', 'daily', t('2027-03-27T10:00:00Z'))), '2027-03-28T08:00:00.000Z');
  assert.equal(iso(nextDue('2027-03-26T09:00:00.000Z', 'weekdays', t('2027-03-26T10:00:00Z'))), '2027-03-29T08:00:00.000Z');
  assert.equal(iso(nextDue('2027-03-22T09:00:00.000Z', 'weekly', t('2027-03-22T10:00:00Z'))), '2027-03-29T08:00:00.000Z');
  assert.equal(iso(nextDue('2027-01-31T23:59:59.999Z', 'monthly', t('2027-02-01T10:00:00Z'), 31)), '2027-02-28T23:59:59.999Z');
  const copy = recurringCopy({ id: 'a', dueAt: '2027-03-22T09:00:00.000Z', plannedStart: '2027-03-22T08:00:00.000Z', recurrence: 'weekly', checklist: [] }, 'b', () => 'x', t('2027-03-22T10:00:00Z'));
  assert.equal(copy.plannedStart, '2027-03-29T07:00:00.000Z', 'başlangıç da 08.00 kalır');
});

test('7 günlük takvim saatin geri alındığı haftada günü iki kez yazmaz', () => {
  saatDilimiKur('America/New_York'); // 7 Kasım 2027: 25 saatlik gün
  const ws = { tasks: [{ id: '1', status: 'todo', assignees: [], date: '2027-11-08', watchers: [], checklist: [], depends: [] }], projects: [], blockers: [], teams: [] };
  const s = buildDashboardStats(ws, [], [], t('2027-11-05T15:00:00Z'));
  assert.deepEqual(s.upcoming.map((d) => d.date), ['2027-11-05', '2027-11-06', '2027-11-07', '2027-11-08', '2027-11-09', '2027-11-10', '2027-11-11']);
  assert.deepEqual(s.upcoming.map((d) => d.tasks.length), [0, 0, 0, 1, 0, 0, 0]);
  const g = buildDashboardStats(ws, [], [], t('2027-11-10T15:00:00Z'));
  assert.deepEqual(g.trend.map((d) => d.date), ['2027-11-04', '2027-11-05', '2027-11-06', '2027-11-07', '2027-11-08', '2027-11-09', '2027-11-10']);
});

test('sabah özetinin saati ve haftanın günü kurulumundur', () => {
  saatDilimiKur('America/New_York');
  assert.deepEqual(localClock(t('2027-01-11T02:30:00Z')), { day: '2027-01-10', hour: 21, weekday: 0 });
  assert.deepEqual(localClock(t('2027-07-12T12:00:00Z')), { day: '2027-07-12', hour: 8, weekday: 1 });
});

test('tanınmayan ad sunucuyu açık bir iletiyle durdurur', () => {
  assert.match(loadConfig({ AUTH_MODE: 'dev', PUSULA_SAAT_DILIMI: 'Londra' }).errors.join(), /PUSULA_SAAT_DILIMI tanınmadı: Londra/);
  assert.doesNotMatch(loadConfig({ AUTH_MODE: 'dev', PUSULA_SAAT_DILIMI: 'Europe/London' }).errors.join(), /SAAT_DILIMI/);
});

test('kaynakta sabit Türkiye saati kalmadı', () => {
  assert.deepEqual(withoutZone(execFileSync), []);
});
