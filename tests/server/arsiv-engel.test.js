// Arşive taşınan kapanmış işe bağlı engel (çok gözlü tarama, 15 Aralık 2026: M1, M8).
// Portföy demosunda ilk kayıt 22 kapanmış işi arşive taşıyordu; iptal edilmiş p42 de gidince ona bağlı açık engel e2
// arayüzden düşüyor, sonraki her kayıt 400 "Engel görevi aynı projede olmalı." alıyordu.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../../server/store.js';
import { createDemoSandboxes } from '../../server/demo.js';
import { createWorkspaceService } from '../../src/shared/workspaceService.js';
import { applyDelta, makePatch } from '../../src/shared/statePatch.js';
import { normalizeState, validateStructure } from '../../src/shared/workspaceModel.js';

const OWNER = 'b@gmail.test';

function portfolioDemo() {
  const store = openStore(join(mkdtempSync(join(tmpdir(), 'pusula-arsiv-engel-')), 'pusula.db'));
  const id = createDemoSandboxes({ store, dataset: 'portfoy' }).create({ email: OWNER, name: 'B' });
  const service = createWorkspaceService({
    load: store.load, persist: store.persist, monthOf: store.monthOf, archive: store.archive, history: store.history, newId: randomUUID,
  });
  return { store, id, service };
}

/** İstemcinin yaptığı gibi: görünür durumdan fark gönderir, dönen farkı kendi durumuna uygular */
function client(service, id) {
  let ws = service.get(OWNER, id);
  let state = ws.state;
  return {
    get state() { return state; },
    save(change) {
      const next = structuredClone(state);
      change(next);
      const r = service.post(OWNER, { action: 'patch', id, revision: ws.revision, since: ws.revision, v: ws.version, patch: makePatch(state, next), reason: '' });
      state = r.stateDelta ? applyDelta(state, r.stateDelta) : r.state;
      ws = { revision: r.revision, version: r.version ?? ws.version + 1 };
      if (!r.stateDelta) ws = service.get(OWNER, id);
      return r;
    },
  };
}

const newTask = (title) => ({ id: randomUUID(), project: '', title, status: 'todo', depends: [] });

test('portföy demosu: art arda kayıtlar başarılı; arşive giden işe bağlı açık engel kaybolmaz (M1, M8)', () => {
  const { store, id, service } = portfolioDemo();
  // Saatlik tarama da (sunucu) aynı arşivlemeyi yapar
  service.sweep();
  const c = client(service, id);
  const before = c.state.blockers.map((b) => b.id).sort();
  assert.deepEqual(before, ['e1', 'e2', 'e3']);
  c.save((s) => s.tasks.push(newTask('Birinci iş')));
  c.save((s) => s.tasks.push(newTask('İkinci iş')));
  const open = c.state.tasks.find((t) => t.status === 'todo' && !t.depends.length && t.title !== 'Birinci iş');
  c.save((s) => { s.tasks.find((t) => t.id === open.id).status = 'doing'; });
  // Arşivdeki işe bağlı açık engel listede kalır ve düzenlenebilir
  assert.deepEqual(c.state.blockers.map((b) => b.id).sort(), before);
  c.save((s) => { s.blockers.find((b) => b.id === 'e2').owner = 'Başkası'; });
  assert.equal(service.get(OWNER, id).state.blockers.find((b) => b.id === 'e2').owner, 'Başkası');
  // Yeni yüklemede de görünür
  assert.ok(service.get(OWNER, id).state.blockers.some((b) => b.id === 'e2'));
  store.close();
});

test('yapı denetimi: değişmeyen eski engel yeni kaydı kilitlemez; yeni engel var olmayan işe bağlanamaz (M1)', () => {
  const base = normalizeState({
    projects: [{ id: 'p', name: 'P', goal: '', scope: '', excluded: '', date: '' }],
    tasks: [{ id: 't1', project: 'p', title: 'Açık iş', status: 'todo' }],
    decisions: [],
    blockers: [{ id: 'e', project: 'p', task: 'arsivde', title: 'Eski engel', owner: '', resolved: false }],
  });
  // Bağlı iş arşivde: aynı projede olduğu biliniyorsa geçerli
  assert.equal(validateStructure(base, { archivedTasks: [{ id: 'arsivde', project: 'p' }] }), null);
  // Değişmemiş eski engel (önceki durumda da aynı) kaydı engellemez
  assert.equal(validateStructure(base, { current: base }), null);
  // Yeni ya da değişen engel hâlâ denetlenir
  const changed = { ...base, blockers: [{ ...base.blockers[0], title: 'Değişti' }] };
  assert.equal(validateStructure(changed, { current: base }), 'Engel görevi aynı projede olmalı.');
  assert.equal(validateStructure(changed, { current: base, archivedTasks: [{ id: 'arsivde', project: 'baska' }] }), 'Engel görevi aynı projede olmalı.');
  // Bağlı iş başka projeye taşınırsa değişmemiş engel de denetlenir
  const linked = normalizeState({ ...base, projects: [...base.projects, { id: 'q', name: 'Q', goal: '', scope: '', excluded: '', date: '' }],
    blockers: [{ ...base.blockers[0], task: 't1' }] });
  const moved = { ...linked, tasks: [{ ...linked.tasks[0], project: 'q' }] };
  assert.equal(validateStructure(moved, { current: linked }), 'Engel görevi aynı projede olmalı.');
});
