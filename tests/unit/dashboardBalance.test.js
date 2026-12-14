// Ö-011 ve Ö-018: iş yükü dengesi medyanla, gecikme bağlamı koşulla okunur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDashboardStats } from '../../src/shared/dashboardStats.js';

const now = Date.parse('2026-12-14T09:00:00+03:00');
const member = (email) => ({ email, name: email, active: 1, role: 'member' });
const task = (id, assignees, extra = {}) => ({
  id,
  status: 'todo',
  assignees,
  depends: [],
  estimatedMinutes: 0,
  ...extra,
});
const late = { dueAt: '2026-12-10T12:00:00+03:00' };

function stats(tasks, blockers = [], people = ['a', 'b', 'c', 'd']) {
  return buildDashboardStats({ tasks, blockers }, people.map(member), [], now);
}

test('medyanın 1,5 katını ve medyan + 2yi aşan kişi yüklü sayılır', () => {
  const tasks = [
    ...Array.from({ length: 8 }, (_, i) => task('a' + i, ['a'])),
    task('b1', ['b']),
    task('b2', ['b']),
    task('c1', ['c']),
    task('c2', ['c']),
    task('d1', ['d']),
  ];
  const s = stats(tasks);
  assert.equal(s.balance.median, 2);
  assert.equal(s.balance.max, 8);
  assert.deepEqual(s.balance.overloaded, ['a']);
  const a = s.workload.find((m) => m.email === 'a');
  assert.equal(a.overloaded, true);
  assert.equal(a.medianRatio, 4);
});

test('ortalama yerine medyan: tek yüklü kişi ortalamayı şişirse de görünür kalır', () => {
  // Ortalama (8+2+2+1)/4 = 3,25; ortalamanın 1,5 katı ~4,9 olurdu, medyanla eşik 4.
  const tasks = [
    ...Array.from({ length: 5 }, (_, i) => task('a' + i, ['a'])),
    task('b1', ['b']),
    task('c1', ['c']),
    task('c2', ['c']),
    task('d1', ['d']),
    task('d2', ['d']),
  ];
  assert.deepEqual(stats(tasks).balance.overloaded, ['a']);
});

test('küçük farkta ve iki kişilik ekipte dengesizlik denmez', () => {
  const near = [task('a1', ['a']), task('a2', ['a']), task('a3', ['a']), task('b1', ['b']), task('c1', ['c']), task('d1', ['d'])];
  assert.deepEqual(stats(near).balance.overloaded, []);
  const two = Array.from({ length: 9 }, (_, i) => task('a' + i, ['a'])).concat(task('b1', ['b']));
  assert.deepEqual(stats(two, [], ['a', 'b']).balance.overloaded, []);
});

test('geciken her iş tek bir bağlam nedenine yazılır', () => {
  const tasks = [
    ...Array.from({ length: 7 }, (_, i) => task('a' + i, ['a'], i === 0 ? late : {})),
    task('b1', ['b'], late),
    task('b2', ['b'], late),
    task('c1', [], late),
    task('d1', ['d']),
  ];
  const blockers = [{ task: 'b1', resolved: false }];
  const s = stats(tasks, blockers);
  assert.equal(s.late.length, 4);
  assert.deepEqual(s.lateContext, { blocked: 1, unassigned: 1, overloaded: 1, unexplained: 1 });
});
