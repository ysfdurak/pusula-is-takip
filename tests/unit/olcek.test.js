// Ölçek değişiklikleri (yük testi, Aralık 2026): iş bazlı kayıt, fark eşitleme, arşiv, alan başına depolama.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { demoGet, demoPost, setDemoActor, resetDemoData } from '../../src/demo/demoServer.js';
import { applyDelta, applyPatch, makePatch } from '../../src/shared/statePatch.js';
import { openStore } from '../../server/store.js';
import { createWorkspaceService } from '../../src/shared/workspaceService.js';
import { taskSchema } from '../../src/shared/workspaceModel.js';

const OWNER = 'deniz@example.test';
const fresh = (actor = OWNER) => (resetDemoData(), setDemoActor(actor), demoGet('design'));
const editable = (ws) => ws.state.tasks.filter((t) => !['done', 'cancelled'].includes(t.status));

test('makePatch / applyPatch: yalnız değişen iş gider, farklı işler çakışmaz', () => {
  const base = { tasks: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }], teams: [], workRules: {}, templates: [], projects: [], decisions: [], blockers: [] };
  const mine = structuredClone(base);
  mine.tasks[0].title = 'A2';
  const patch = makePatch(base, mine);
  assert.equal(patch.tasks.length, 1);
  assert.deepEqual(patch.sections, {});
  // Bu sırada başkası B'yi değiştirdi: çakışma yok, ikisi de korunur
  const server = structuredClone(base);
  server.tasks[1].title = 'B2';
  const r = applyPatch(server, patch);
  assert.deepEqual(r.conflicts, []);
  assert.deepEqual(r.state.tasks.map((t) => t.title), ['A2', 'B2']);
  // Başkası da A'yı değiştirdiyse çakışma yalnız A için
  server.tasks[0].title = 'A-başka';
  assert.deepEqual(applyPatch(server, patch).conflicts, ['a']);
});

test('patch: aynı alanda iki kişi farklı işleri eski sürümle kaydedebilir', () => {
  const ws = fresh();
  const [t1, t2] = editable(ws);
  // Birinci kayıt
  const s1 = structuredClone(ws.state);
  s1.tasks.find((t) => t.id === t1.id).title += ' (1)';
  const r1 = demoPost({ action: 'patch', id: 'design', revision: ws.revision, since: ws.revision, v: ws.version, patch: makePatch(ws.state, s1), reason: '' });
  // İkinci kişi hâlâ eski sürümde, başka bir işi değiştiriyor: eskiden "Kayıt değişti" olurdu
  const s2 = structuredClone(ws.state);
  s2.tasks.find((t) => t.id === t2.id).title += ' (2)';
  const r2 = demoPost({ action: 'patch', id: 'design', revision: ws.revision, since: ws.revision, v: ws.version, patch: makePatch(ws.state, s2), reason: '' });
  assert.equal(r2.revision, r1.revision + 1);
  const now = demoGet('design');
  assert.match(now.state.tasks.find((t) => t.id === t1.id).title, /\(1\)$/);
  assert.match(now.state.tasks.find((t) => t.id === t2.id).title, /\(2\)$/);
  // Fark istemcide uygulanınca sunucudakiyle aynı sonuç
  const merged = applyDelta(ws.state, r2.stateDelta);
  assert.deepEqual(merged.tasks.map((t) => t.title).sort(), now.state.tasks.map((t) => t.title).sort());
});

test('patch: aynı işi başkası değiştirdiyse çakışma o iş için', () => {
  const ws = fresh();
  const [t1] = editable(ws);
  const a = structuredClone(ws.state);
  a.tasks.find((t) => t.id === t1.id).title = 'Birinci';
  demoPost({ action: 'patch', id: 'design', revision: ws.revision, patch: makePatch(ws.state, a), reason: '' });
  const b = structuredClone(ws.state);
  b.tasks.find((t) => t.id === t1.id).title = 'İkinci';
  assert.throws(
    () => demoPost({ action: 'patch', id: 'design', revision: ws.revision, patch: makePatch(ws.state, b), reason: '' }),
    (err) => /Kayıt değişti/.test(err.message) && err.conflicts.includes(t1.id),
  );
});

test('yenileme: değişiklik yoksa kısa cevap, varsa yalnız fark', () => {
  const ws = fresh();
  const quiet = demoGet('design', '', '', { since: ws.revision, v: ws.version });
  assert.deepEqual(quiet, { unchanged: true, revision: ws.revision, version: ws.version });
  const [t1] = editable(ws);
  const s = structuredClone(ws.state);
  s.tasks.find((t) => t.id === t1.id).title = 'Yeni başlık';
  demoPost({ action: 'patch', id: 'design', revision: ws.revision, patch: makePatch(ws.state, s), reason: '' });
  const delta = demoGet('design', '', '', { since: ws.revision, v: ws.version });
  assert.equal(delta.state, undefined);
  assert.deepEqual(delta.stateDelta.tasks.map((t) => t.id), [t1.id]);
  // Yorum durumu değiştirmez ama sayaç artar: kısa cevap gelmez, iş listesi boş fark olur
  const after = demoGet('design');
  demoPost({ action: 'comment', id: 'design', task: t1.id, body: 'Not', requestId: 'r-1' });
  const d2 = demoGet('design', '', '', { since: after.revision, v: after.version });
  assert.equal(d2.unchanged, undefined);
  assert.deepEqual(d2.stateDelta.tasks, []);
});

test('iş ayrıntısı: yalnız yorum/geçmiş/dosya döner', () => {
  const ws = fresh();
  const d = demoGet('design', ws.state.tasks[0].id, '', { detail: true });
  assert.deepEqual(Object.keys(d).sort(), ['activities', 'comments', 'fileCounts', 'files']);
});

test('arşiv: süresi dolan kapanmış işler taşınır, listelenir, raporda sayılır, yeniden açılır', () => {
  const data = { workspaces: [], members: {}, states: {}, revisions: {}, policies: {}, notifications: [], comments: [], activities: [], times: [], files: [] };
  let n = 0;
  const service = createWorkspaceService({ load: () => data, persist: () => {}, newId: () => 'id' + ++n });
  const A = 'yonetici@example.test';
  const { id } = service.post(A, { action: 'create', name: 'Depo' });
  const ws = service.get(A, id);
  const task = (title, status) => ({ ...taskSchema.parse({ id: title, title, assignees: [A], status: 'todo', requireApproval: false }), status });
  const s = structuredClone(ws.state);
  s.tasks = [task('kapanan', 'done'), task('acik', 'todo')];
  service.post(A, { action: 'patch', id, revision: ws.revision, patch: makePatch(ws.state, s), reason: '' });
  // 20 gün sonra: 30 günlük süre dolmadı
  assert.equal(service.sweep(Date.now() + 20 * 864e5), 0);
  // 40 gün sonra: kapanan iş arşive, açık iş yerinde
  assert.equal(service.sweep(Date.now() + 40 * 864e5), 1);
  const snap = service.get(A, id);
  assert.deepEqual(snap.state.tasks.map((t) => t.id), ['acik']);
  // Rapor özeti: kapanışı son 31 günde (bugün) olduğu için sayılır
  assert.deepEqual(snap.state.archivedRecent.map((t) => t.id), ['kapanan']);
  const list = service.get(A, id, '', '', { archive: { q: 'kapa' } }).archive;
  assert.equal(list.total, 1);
  assert.equal(service.get(A, id, '', '', { archived: 'kapanan' }).archivedTask.title, 'kapanan');
  // Fark eşitleme: arşive taşınan iş istemciden kaldırılır
  const delta = service.get(A, id, '', '', { since: ws.revision + 1, v: 0 }).stateDelta;
  assert.ok(delta.removed.includes('kapanan'));
  // Ayar: yalnız 7/30/90
  service.post(A, { action: 'archive_days', id, days: 7 });
  assert.equal(service.get(A, id).archiveDays, 7);
  assert.throws(() => service.post(A, { action: 'archive_days', id, days: 3 }), /7, 30 ya da 90/);
  // Yeniden aç: panoya "yapılacak" olarak döner, arşivden çıkar
  service.post(A, { action: 'restore', id, task: 'kapanan' });
  const back = service.get(A, id).state.tasks.find((t) => t.id === 'kapanan');
  assert.equal(back.status, 'todo');
  assert.equal(back.completedAt, '');
  assert.equal(service.get(A, id, '', '', { archive: {} }).archive.total, 0);
});

test('arşiv: açık işin bağlı olduğu kapanmış iş arşive gitmez', () => {
  const data = { workspaces: [], members: {}, states: {}, revisions: {}, policies: {}, notifications: [], comments: [], activities: [], times: [], files: [] };
  let n = 0;
  const service = createWorkspaceService({ load: () => data, persist: () => {}, newId: () => 'id' + ++n });
  const A = 'yonetici@example.test';
  const { id } = service.post(A, { action: 'create', name: 'Depo' });
  const ws = service.get(A, id);
  const s = structuredClone(ws.state);
  s.tasks = [
    { ...taskSchema.parse({ id: 'once', title: 'Önce', assignees: [A], requireApproval: false, status: 'todo' }), status: 'done' },
    taskSchema.parse({ id: 'sonra', title: 'Sonra', assignees: [A], depends: ['once'], status: 'todo' }),
  ];
  service.post(A, { action: 'patch', id, revision: ws.revision, patch: makePatch(ws.state, s), reason: '' });
  assert.equal(service.sweep(Date.now() + 40 * 864e5), 0);
});

test('arşiv: yetkisiz ayar ve görüntüleyici geri alması reddedilir', () => {
  fresh();
  setDemoActor('selin@example.test');
  assert.throws(() => demoPost({ action: 'archive_days', id: 'design', days: 7 }), /yalnızca yönetici/);
  assert.throws(() => demoPost({ action: 'restore', id: 'design', task: 'x' }), /Görüntüleme rolünde/);
});

test('depo: alan başına satır; bir alandaki kayıt diğer alanı yazmaz; eski düzen taşınır', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pusula-olcek-'));
  const file = join(dir, 'p.db');
  // Eski düzen: koleksiyon başına tek belge
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE documents (name TEXT PRIMARY KEY, json TEXT NOT NULL, updated INTEGER NOT NULL)');
  const put = db.prepare('INSERT INTO documents VALUES (?, ?, 0)');
  put.run('workspaces', JSON.stringify([{ id: 'w1', name: 'Bir' }, { id: 'w2', name: 'İki' }]));
  put.run('states', JSON.stringify({ w1: { tasks: [] }, w2: { tasks: [] } }));
  put.run('revisions', JSON.stringify({ w1: 3, w2: 5 }));
  put.run('activities', JSON.stringify([{ id: 'a1', workspace: 'w1' }, { id: 'a2', workspace: 'w2' }]));
  db.close();
  const store = openStore(file);
  const names = () => store.db.prepare('SELECT name FROM documents ORDER BY name').all().map((r) => r.name);
  assert.ok(!names().includes('states'));
  assert.ok(names().includes('states:w1') && names().some((n) => n.startsWith('activities:w2:')));
  const data = store.load();
  assert.equal(data.revisions.w2, 5);
  assert.equal(data.activities.length, 2);
  // Yalnız w1 yazılır
  const stamp = (n) => store.db.prepare('SELECT updated FROM documents WHERE name = ?').get(n).updated;
  const w2Before = stamp('states:w2');
  data.states.w1.tasks.push({ id: 't' });
  data.states.w2.tasks.push({ id: 'u' }); // w2 değişti ama w1 için kaydedildi: yazılmamalı
  store.persist('w1');
  assert.equal(stamp('states:w2'), w2Before);
  // Arşiv ayları ayrı satır
  const recent = new Date(Date.now() - 10 * 864e5).toISOString();
  data.archives.w1 = [{ id: 'z', archivedAt: recent }];
  store.persist('w1', { archiveMonths: [recent.slice(0, 7)] });
  assert.ok(names().includes('archives:w1:' + recent.slice(0, 7)));
  // Eski ay (2 aydan eski) belleğe alınmaz, gerektiğinde diskten okunur ve oradan çıkarılabilir
  data.archives.w1.push({ id: 'eski', archivedAt: '2020-01-10T10:00:00.000Z' });
  store.persist('w1', { archiveMonths: ['2020-01'] });
  store.close();
  const again = openStore(file);
  assert.deepEqual(again.load().archives.w1.map((t) => t.id), ['z']);
  assert.deepEqual(again.archive.all('w1').map((t) => t.id).sort(), ['eski', 'z']);
  assert.equal(again.archive.removeOld('w1', 'eski').id, 'eski');
  assert.deepEqual(again.archive.all('w1').map((t) => t.id), ['z']);
  assert.equal(again.load().states.w1.tasks.length, 1);
  assert.equal(again.load().states.w2.tasks.length, 0);
  again.close();
});
