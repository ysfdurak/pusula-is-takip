// İş formu kuralları (çok gözlü tarama, 15 Aralık 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import { autoStartFor } from '../../src/lib/taskViews.js';
import { normalizeState, validateStructure } from '../../src/shared/workspaceModel.js';

test('yeni iş: otomatik başlangıç geçmiş termine uyar, ileri termin başlangıcı değiştirmez (M21)', () => {
  const opened = '2026-12-15T09:00:00.000Z';
  assert.equal(autoStartFor(opened, '2026-12-10T07:00:00.000Z'), '2026-12-10T07:00:00.000Z');
  assert.equal(autoStartFor(opened, '2026-12-20T20:59:59.000Z'), opened);
  assert.equal(autoStartFor(opened, ''), opened);
});

test('başlangıç termin sonrasıysa ileti formdaki alan adlarını kullanır ("Bitiş zamanı" yok) (M21)', () => {
  const state = normalizeState({
    tasks: [{ id: 'a', title: 'İş', status: 'todo', plannedStart: '2026-12-15T09:00:00Z', dueAt: '2026-12-10T07:00:00Z' }],
  });
  assert.equal(validateStructure(state), 'Termin başlangıçtan önce olamaz.');
});

test('engel iletileri gerçek kuralı söyler: proje uyuşmazlığı ve tamamlanmış işe yeni engel (M11)', () => {
  const base = normalizeState({
    projects: ['a', 'b'].map((id) => ({ id, name: id, goal: '', scope: '', excluded: '', date: '' })),
    tasks: [
      { id: 'bitti', title: 'Biten', status: 'done', project: 'a', completedAt: '2026-12-01T10:00:00Z', requireApproval: false },
      { id: 'acik', title: 'Açık', status: 'todo', project: 'a', requireApproval: false },
    ],
  });
  const withBlocker = (blocker) => ({ ...base, blockers: [{ id: 'e', title: 'Engel', owner: '', resolved: false, ...blocker }] });
  assert.equal(validateStructure(withBlocker({ project: 'b', task: 'acik' }), { current: base }), 'Bağlı iş seçilen projede olmalı.');
  assert.equal(validateStructure(withBlocker({ project: 'a', task: 'bitti' }), { current: base }), 'Tamamlanmış işe açık engel bağlanamaz.');
  // İşi tamamlarken açık engel: eski ileti yerinde
  const open = withBlocker({ project: 'a', task: 'acik' });
  const closing = { ...open, tasks: open.tasks.map((t) => (t.id === 'acik' ? { ...t, status: 'done' } : t)) };
  assert.equal(validateStructure(closing, { current: open }), 'Göreve bağlı açık engeli önce çözün.');
});

test('Kararlar en yeniden eskiye sıralanır; portföy verisinde de (M50)', async () => {
  const { decisionsNewestFirst } = await import('../../src/lib/taskViews.js');
  const { createPortfolioData } = await import('../../src/shared/portfolioData.js');
  assert.deepEqual(decisionsNewestFirst([{ date: '2026-11-11' }, { date: '2026-11-16' }, { date: '' }, { date: '2026-11-15' }]).map((d) => d.date),
    ['2026-11-16', '2026-11-15', '2026-11-11', '']);
  const data = createPortfolioData(Date.parse('2026-12-15T09:00:00+03:00'));
  const decisions = Object.values(data.states)[0].decisions;
  const dates = decisionsNewestFirst(decisions).map((d) => d.date);
  assert.deepEqual(dates, [...dates].sort().reverse());
});

test('Bugün boşsa sıradaki açık iş söylenir: en yakın termin, termin yoksa en son (PUS-04)', async () => {
  const { nextOpenTask } = await import('../../src/lib/taskViews.js');
  const is = (id, o = {}) => ({ id, title: id, status: 'todo', dueAt: '', date: '', createdAt: '2026-12-01T00:00:00Z', ...o });
  const gec = is('gec', { dueAt: '2026-12-29T09:00:00Z' });
  const yakin = is('yakin', { date: '2026-12-25' });
  const terminsiz = is('terminsiz');
  const bitti = is('bitti', { status: 'done', date: '2026-12-24' });
  assert.deepEqual(nextOpenTask([terminsiz, gec, bitti, yakin]), { task: yakin, count: 3 });
  assert.deepEqual(nextOpenTask([terminsiz]), { task: terminsiz, count: 1 });
  assert.equal(nextOpenTask([bitti]), null);
});
