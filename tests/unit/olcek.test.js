// Ölçek değişiklikleri (yük testi, Aralık 2026): iş bazlı kayıt, fark eşitleme, arşiv, alan başına depolama.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { demoGet, demoPost, setDemoActor, resetDemoData } from '../../src/demo/demoServer.js';
import { applyDelta, applyPatch, makePatch } from '../../src/shared/statePatch.js';
import { openStore } from '../../server/store.js';
import { createWorkspaceService } from '../../src/shared/workspaceService.js';
import { MAX_ACTIVE_TASKS, WARN_OPEN_TASKS, taskSchema } from '../../src/shared/workspaceModel.js';

const OWNER = 'nihat@example.test';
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

test('açık iş sınırı: sayı yalnız yöneticiye gider, kapanan iş sayılmaz, sınırda yeni iş reddedilir (PUS-07)', () => {
  const data = { workspaces: [], members: {}, states: {}, revisions: {}, policies: {}, notifications: [], comments: [], activities: [], times: [], files: [] };
  let n = 0;
  const service = createWorkspaceService({ load: () => data, persist: () => {}, newId: () => 'id' + ++n });
  const A = 'yonetici@example.test', B = 'uye@example.test';
  const { id } = service.post(A, { action: 'create', name: 'Depo' });
  service.post(A, { action: 'member', id, email: B, name: 'Üye', role: 'editor', active: true });
  const is = (i, status = 'todo') => ({ ...taskSchema.parse({ id: 't' + i, title: 'İş ' + i, assignees: [A], status: 'todo', requireApproval: false }), status });
  const yaz = (tasks) => { const ws = service.get(A, id); const s = structuredClone(ws.state); s.tasks = [...s.tasks, ...tasks]; service.post(A, { action: 'patch', id, revision: ws.revision, patch: makePatch(ws.state, s), reason: '' }); };
  yaz([...Array.from({ length: WARN_OPEN_TASKS }, (_, i) => is(i)), is('kapali', 'done')]);
  assert.equal(service.get(A, id).openTasks, WARN_OPEN_TASKS);
  assert.equal(service.get(B, id).openTasks, undefined, 'üyeye sayı gitmez');
  yaz(Array.from({ length: MAX_ACTIVE_TASKS - WARN_OPEN_TASKS - 1 }, (_, i) => is('a' + i)));
  assert.throws(() => yaz([is('b1'), is('b2')]), /en fazla 2000 aktif iş/);
  assert.ok(service.get(A, id).openTasks > WARN_OPEN_TASKS);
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
  setDemoActor('ozan@example.test');
  assert.throws(() => demoPost({ action: 'archive_days', id: 'design', days: 7 }), /yalnızca alan yöneticisi/);
  assert.throws(() => demoPost({ action: 'restore', id: 'design', task: 'x' }), /Görüntüleme rolünde/);
});

test('depo: eski düzen yedeklenip tablolara taşınır; kayıt yalnız değişen iş satırını yazar; eski arşiv diskte', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pusula-olcek-'));
  const file = join(dir, 'p.db');
  // İlk düzen: koleksiyon başına tek belge
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE documents (name TEXT PRIMARY KEY, json TEXT NOT NULL, updated INTEGER NOT NULL)');
  const put = db.prepare('INSERT INTO documents VALUES (?, ?, 0)');
  put.run('workspaces', JSON.stringify([{ id: 'w1', name: 'Bir' }, { id: 'w2', name: 'İki' }]));
  put.run('states', JSON.stringify({ w1: { tasks: [{ id: 't1', title: 'A' }, { id: 't2', title: 'B' }] }, w2: { tasks: [{ id: 'u1', title: 'C' }] } }));
  put.run('revisions', JSON.stringify({ w1: 3, w2: 5 }));
  put.run('activities', JSON.stringify([{ id: 'a1', workspace: 'w1', task: 't1', created: 2 }, { id: 'a2', workspace: 'w2', task: 'u1', created: 1 }]));
  put.run('comments', JSON.stringify([{ id: 'c1', workspace: 'w1', task: 't1', created: 3 }]));
  db.close();
  const store = openStore(file);
  const q = (sql, ...a) => store.db.prepare(sql).all(...a);
  // Taşıma: önce yedek, sonra tablolar
  assert.ok(readdirSync(join(dir, 'backups')).some((f) => f.startsWith('tasima-oncesi-pusula-')));
  assert.equal(q('SELECT COUNT(*) n FROM tasks')[0].n, 3);
  assert.equal(q('SELECT COUNT(*) n FROM history')[0].n, 3);
  assert.deepEqual(q("SELECT name FROM documents WHERE name IN ('states','activities','comments')"), []);
  assert.ok(!JSON.parse(q("SELECT json FROM documents WHERE name = 'states:w1'")[0].json).tasks);
  const data = store.load();
  assert.equal(data.revisions.w2, 5);
  assert.deepEqual(data.states.w1.tasks.map((t) => t.id), ['t1', 't2']);
  // Geçmiş belleğe yüklenmez; iş açıldığında sorgulanır
  assert.deepEqual(data.activities, []);
  assert.deepEqual(store.history.forTask('w1', 't1', 'activities').map((a) => a.id), ['a1']);
  assert.ok(store.history.has('comments', 'c1'));
  // Kayıt: yalnız t1 satırı yazılır; yeni geçmiş kaydı eklenir
  data.states.w1.tasks[0].title = 'A2';
  data.states.w1.tasks[1].title = 'B-yazılmadı';
  data.activities.unshift({ id: 'a3', workspace: 'w1', task: 't1', created: 9 });
  store.persist('w1', { tasks: { upsert: [data.states.w1.tasks[0]], remove: [] } });
  const titles = () => Object.fromEntries(q("SELECT id, json FROM tasks WHERE ws = 'w1'").map((r) => [r.id, JSON.parse(r.json).title]));
  assert.deepEqual(titles(), { t1: 'A2', t2: 'B' });
  assert.equal(q('SELECT COUNT(*) n FROM history')[0].n, 4);
  // Arşiv: yeni (bellekte) ve eski (yalnız diskte)
  const recent = new Date(Date.now() - 10 * 864e5).toISOString();
  const t2 = { ...data.states.w1.tasks[1], archivedAt: recent };
  data.states.w1.tasks.splice(1, 1);
  data.archives.w1 = [t2];
  store.persist('w1', { tasks: { remove: ['t2'] }, archive: { add: [t2] } });
  store.db.prepare('INSERT INTO archive (ws, id, archived_at, json) VALUES (?, ?, ?, ?)').run('w1', 'eski', '2020-01-10T10:00:00.000Z', JSON.stringify({ id: 'eski', archivedAt: '2020-01-10T10:00:00.000Z' }));
  store.close();
  const again = openStore(file);
  const d2 = again.load();
  assert.deepEqual(d2.states.w1.tasks.map((t) => t.title), ['A2']);
  assert.deepEqual(d2.archives.w1.map((t) => t.id), ['t2']);
  assert.deepEqual(again.archive.all('w1').map((t) => t.id).sort(), ['eski', 't2']);
  assert.equal(again.archive.removeOld('w1', 'eski').id, 'eski');
  assert.deepEqual(again.archive.all('w1').map((t) => t.id), ['t2']);
  assert.deepEqual(again.history.forTask('w1', 't1', 'activities').map((a) => a.id), ['a3', 'a1']);
  assert.deepEqual(d2.activities, []);
  // Yeniden açılışta taşıma tekrarlanmaz
  assert.equal(readdirSync(join(dir, 'backups')).filter((f) => f.startsWith('tasima-oncesi-pusula-')).length, 1);
  again.close();
});
