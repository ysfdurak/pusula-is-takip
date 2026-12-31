// Ön koşulu arşive giden bitmiş iş (31 Aralık 2026, ileri hoyrat turu): iki iş de bitmişken yalnız ön koşul 30 günü doldurup
// arşive gidiyor, alandaki herkes her kayıtta 400 "Bağımlılık aynı projede / iş grubunda olmalı." alıyordu.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../../server/store.js';
import { createWorkspaceService } from '../../src/shared/workspaceService.js';
import { makePatch } from '../../src/shared/statePatch.js';
import { normalizeState, validateStructure } from '../../src/shared/workspaceModel.js';

const SEF = 'sef@sirket.test';
const GUN = 864e5;

function alan(t) {
  const basla = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now: basla });
  const store = openStore(join(mkdtempSync(join(tmpdir(), 'pusula-arsiv-onkosul-')), 'pusula.db'));
  t.after(() => store.close());
  const service = createWorkspaceService({
    load: store.load, persist: store.persist, monthOf: store.monthOf, archive: store.archive, history: store.history, newId: randomUUID,
  });
  const id = service.post(SEF, { action: 'create', name: 'Depo' }).id;
  const durum = () => service.get(SEF, id).state;
  const kaydet = (degistir) => {
    const ws = service.get(SEF, id);
    const next = structuredClone(ws.state);
    degistir(next);
    return service.post(SEF, { action: 'patch', id, revision: ws.revision, patch: makePatch(ws.state, next), reason: 'deneme' });
  };
  const is = (ad, ek = {}) => ({ id: ad, project: 'p', title: ad, status: 'todo', depends: [], requireApproval: false, ...ek });
  kaydet((s) => s.projects.push({ id: 'p', name: 'P', goal: '', scope: '', excluded: '', date: '' }));
  return {
    store, service, id, durum, kaydet, is,
    gun: (n) => t.mock.timers.setTime(basla + n * GUN),
    ekle: (ad, ek) => kaydet((s) => s.tasks.push(is(ad, ek))),
    yap: (ad, status) => kaydet((s) => { s.tasks.find((x) => x.id === ad).status = status; }),
    geriAl: (ad) => service.post(SEF, { action: 'restore', id, task: ad }),
    listede: () => durum().tasks.map((x) => x.id).sort(),
  };
}

test('ön koşul, bekleyen işle birlikte arşive gider; arada kayıt kilitlenmez', (t) => {
  const a = alan(t);
  a.ekle('A');
  a.ekle('B', { depends: ['A'] });
  a.ekle('C', { depends: ['B'] });
  a.yap('A', 'done');
  a.gun(12);
  a.yap('B', 'done');
  a.yap('C', 'done');
  a.gun(31);
  a.service.sweep();
  a.ekle('yeni-1');
  a.ekle('yeni-2');
  assert.deepEqual(a.listede(), ['A', 'B', 'C', 'yeni-1', 'yeni-2']);
  a.gun(43);
  a.service.sweep();
  assert.deepEqual(a.listede(), ['yeni-1', 'yeni-2']);
  a.yap('yeni-1', 'doing');
});

test('arşivden geri alma: arşivdeki ön koşul bağı düşer, sonraki kayıtlar çalışır', (t) => {
  const a = alan(t);
  a.ekle('A');
  a.ekle('B', { depends: ['A'] });
  a.yap('A', 'done');
  a.yap('B', 'done');
  a.gun(31);
  a.service.sweep();
  assert.deepEqual(a.listede(), []);
  a.geriAl('B');
  assert.deepEqual(a.durum().tasks[0].depends, []);
  a.ekle('yeni');
  a.yap('B', 'done');
});

// Eski sürümün bıraktığı durum: B listede ve bitmiş, ön koşulu A arşivde
function eskiKilit(t) {
  const a = alan(t);
  a.ekle('A');
  a.ekle('B', { depends: ['A'] });
  a.yap('A', 'done');
  a.gun(12);
  a.yap('B', 'done');
  a.gun(13);
  // A'yı tek başına arşive taşımak için bağ geçici kaldırılır, sonra kayda doğrudan geri yazılır
  a.kaydet((s) => { s.tasks.find((x) => x.id === 'B').depends = []; });
  a.gun(31);
  a.service.sweep();
  assert.ok(!a.listede().includes('A'));
  a.store.load().states[a.id].tasks.find((x) => x.id === 'B').depends = ['A'];
  return a;
}

test('eski sürümde kilitlenmiş alan güncellemeyle açılır', (t) => {
  const a = eskiKilit(t);
  a.ekle('yeni');
  a.yap('yeni', 'doing');
});

test('bitmiş işin ön koşulu tek başına geri alınmaz; nedeni söylenir, alan çalışmayı sürdürür', (t) => {
  const a = eskiKilit(t);
  assert.throws(() => a.geriAl('A'), /ön koşul sayan bir iş/);
  a.ekle('yeni');
  a.yap('B', 'todo');
  a.geriAl('A');
  a.ekle('yeni-2');
});

test('iş sınırı aşılınca da ön koşul, bekleyen işi listede bırakıp gitmez', (t) => {
  const a = alan(t);
  a.kaydet((s) => { for (let i = 0; i < 1450; i++) s.tasks.push(a.is('acik-' + i)); });
  a.kaydet((s) => { for (let i = 0; i < 60; i++) s.tasks.push(a.is('A' + i), a.is('B' + i, { depends: ['A' + i] })); });
  const bitir = (harf) => a.kaydet((s) => { for (const x of s.tasks) if (x.id.startsWith(harf)) x.status = 'done'; });
  bitir('A');
  a.gun(1);
  bitir('B');
  a.ekle('yeni');
  const liste = new Set(a.listede());
  assert.ok(liste.size <= 1501, `listede ${liste.size} iş`);
  for (const x of a.durum().tasks) for (const dep of x.depends) assert.ok(liste.has(dep), `${x.id} ön koşulu ${dep} listede yok`);
});

test('yapı denetimi: yeni ya da bu kayıtta silinen ön koşul hâlâ reddedilir', () => {
  const HATA = 'Bağımlılık aynı projede / iş grubunda olmalı.';
  const s = normalizeState({ projects: [], decisions: [], blockers: [], tasks: [{ id: 'A', title: 'A', status: 'done', requireApproval: false }, { id: 'B', title: 'B', status: 'done', depends: ['A'], requireApproval: false }] });
  const yalnizB = { ...s, tasks: s.tasks.filter((x) => x.id === 'B') };
  assert.equal(validateStructure(yalnizB, { current: s }), HATA);
  assert.equal(validateStructure(yalnizB), HATA);
  assert.equal(validateStructure(yalnizB, { current: yalnizB }), null);
  const yok = { ...yalnizB, tasks: [{ ...yalnizB.tasks[0], depends: ['A', 'yok'] }] };
  assert.equal(validateStructure(yok, { current: yalnizB }), HATA);
});
