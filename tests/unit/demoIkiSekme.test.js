// Tarayıcı içi demo ve pilot önizlemesi iki sekmede (1 Ocak 2027): her sekme kaydı açılışta bir kez okuyor, sonra bütün alanı kendi
// belleğinden yazıyordu; ikinci sekmenin ilk kaydı birincinin yaptığı işi siliyordu. Modülün iki kopyası iki sekmeyi, ortak Map depoyu temsil eder.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makePatch } from '../../src/shared/statePatch.js';

const depo = new Map();
let dolu = false;
globalThis.localStorage = {
  getItem: (k) => depo.get(k) ?? null,
  setItem: (k, v) => { if (dolu) throw Error('QuotaExceededError'); depo.set(k, String(v)); },
  removeItem: (k) => depo.delete(k),
};
let n = 0;
const sekme = () => import(`../../src/demo/demoServer.js?sekme=${++n}`);
const adlar = (m, ws = 'design') => m.demoGet(ws).state.tasks.map((t) => t.title);
function adDegistir(m, id, ad, ws = 'design') {
  const w = m.demoGet(ws), s = structuredClone(w.state);
  s.tasks.find((t) => t.id === id).title = ad;
  return m.demoPost({ action: 'patch', id: ws, revision: w.revision, since: w.revision, v: w.version, patch: makePatch(w.state, s), reason: '' });
}
async function ikiSekme() {
  depo.clear(); dolu = false;
  const a = await sekme(), b = await sekme();
  a.demoGet('design'); b.demoGet('design');
  return [a, b];
}

test('demo: iki sekmede yapılan iş de durur; yenilenen sekme ikisini de görür', async () => {
  const [a, b] = await ikiSekme();
  adDegistir(a, 'd6', 'A sekmesinin işi'); adDegistir(b, 'd1', 'B sekmesinin işi');
  for (const m of [a, b, await sekme()]) for (const ad of ['A sekmesinin işi', 'B sekmesinin işi']) assert.ok(adlar(m).includes(ad), ad);
});

test('demo: eski hâli gösteren sekmenin tam kaydı sunucudaki gibi çakışma verir, sessizce ezmez', async () => {
  const [a, b] = await ikiSekme(), eski = b.demoGet('design');
  adDegistir(a, 'd6', 'A sekmesinin işi');
  assert.throws(() => b.demoPost({ action: 'save', id: 'design', revision: eski.revision, state: eski.state, reason: '' }), /Kayıt değişti/);
  assert.ok(adlar(b).includes('A sekmesinin işi'));
});

test('demo: seçilen örnek kullanıcı sekmeye aittir', async () => {
  const [a, b] = await ikiSekme();
  b.setDemoActor('ozan@example.test'); adDegistir(a, 'd6', 'A sekmesinin işi');
  assert.equal(a.demoGet('').user, 'nihat@example.test'); assert.equal(b.demoGet('').user, 'ozan@example.test');
  assert.ok(b.demoGet('design').revision > 0);
});

test('demo: bir sekmede sıfırlanınca silinen iş öbür sekmenin kaydıyla geri gelmez', async () => {
  const [a, b] = await ikiSekme();
  adDegistir(a, 'd6', 'A sekmesinin işi'); b.demoGet('design');
  a.resetDemoData(); adDegistir(b, 'd1', 'B sekmesinin işi');
  assert.ok(!adlar(a).includes('A sekmesinin işi')); assert.ok(adlar(a).includes('B sekmesinin işi'));
});

test('demo: depo dolu, silinmiş ya da bozuksa sekme kendi işini sürdürür', async () => {
  const [a] = await ikiSekme();
  dolu = true; adDegistir(a, 'd6', 'Depoya yazılamayan iş'); assert.ok(adlar(a).includes('Depoya yazılamayan iş'));
  dolu = false; depo.clear(); assert.ok(adlar(a).includes('Depoya yazılamayan iş'));
  for (const k of ['pusula-offline-design-v5']) depo.set(k, 'bozuk{');
  assert.ok(adlar(a).includes('Depoya yazılamayan iş')); assert.equal(adlar(await sekme()).length, 12);
});

test('pilot önizlemesi: kurulum öbür sekmeye geçer, iki sekmenin işi de durur', async () => {
  depo.clear(); dolu = false;
  const a = await sekme(), b = await sekme();
  a.configurePreview(); b.configurePreview();
  assert.ok(b.previewNeedsSetup());
  a.setupPreview({ name: 'Ali', email: 'ali@x.test', workspaceName: 'Pilot' });
  assert.ok(!b.previewNeedsSetup()); assert.equal(b.demoGet('').user, 'ali@x.test');
  const ekle = (m, ad) => { const w = m.demoGet('pilot'), s = structuredClone(w.state); s.projects.push({ id: ad.slice(0, 1), name: ad, goal: '', scope: '', excluded: '', date: '' }); return m.demoPost({ action: 'patch', id: 'pilot', revision: w.revision, since: w.revision, v: w.version, patch: makePatch(w.state, s), reason: '' }); };
  ekle(a, 'A projesi'); ekle(b, 'B projesi');
  assert.deepEqual(a.demoGet('pilot').state.projects.map((x) => x.name), ['A projesi', 'B projesi']);
  a.resetDemoData(); assert.ok(b.previewNeedsSetup(), 'sıfırlanan önizleme öbür sekmede de kurulum ister');
});

test('pilot önizlemesi: iki sekme de kurulum ekranındayken ikinci kurulum birincinin alanını silmez', async () => {
  depo.clear(); dolu = false;
  const a = await sekme(), b = await sekme();
  a.configurePreview(); b.configurePreview();
  assert.ok(a.previewNeedsSetup() && b.previewNeedsSetup());
  assert.equal(a.setupPreview({ name: 'Ali', email: 'ali@x.test', workspaceName: 'Pilot A' }), true);
  const w = a.demoGet('pilot'), s = structuredClone(w.state); s.projects.push({ id: 'p', name: 'A projesi', goal: '', scope: '', excluded: '', date: '' });
  a.demoPost({ action: 'patch', id: 'pilot', revision: w.revision, since: w.revision, v: w.version, patch: makePatch(w.state, s), reason: '' });
  assert.equal(b.setupPreview({ name: 'Veli', email: 'veli@x.test', workspaceName: 'Pilot B' }), false);
  for (const m of [a, b]) { const x = m.demoGet('pilot'); assert.equal(m.demoGet('').workspaces[0].name, 'Pilot A'); assert.deepEqual(x.state.projects.map((p) => p.name), ['A projesi']); }
  assert.equal(b.demoGet('').user, 'ali@x.test');
  a.resetDemoData(); assert.equal(b.setupPreview({ name: 'Veli', email: 'veli@x.test', workspaceName: 'Pilot B' }), true, 'sıfırlanınca yeniden kurulur');
});
