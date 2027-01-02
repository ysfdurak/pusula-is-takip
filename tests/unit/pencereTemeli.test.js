// Pencere, açılırken gördüğü kayda göre kaydeder: ötekinin yazdığı uyarısız silinmez (2 Ocak 2027).
import test from 'node:test';
import assert from 'node:assert/strict';
import { gorulenKayit, isDustu, pencereTemeli } from '../../src/lib/pencereTemeli.js';
import { buildConflictReport } from '../../src/lib/conflicts.js';
import { applyPatch, makePatch } from '../../src/shared/statePatch.js';
import { createWorkspaceService } from '../../src/shared/workspaceService.js';

const BOS = { tasks: [], teams: [], workRules: {}, templates: [], projects: [], decisions: [], blockers: [] };
/** Ekranın yaptığı: önce yalnız fark, sunucu reddederse üç yönlü birleştirme. */
function kaydet(sunucu, temel, yeni) {
  const y = applyPatch(sunucu, makePatch(temel, yeni));
  if (!y.conflicts.length) return { state: y.state, sorulan: [] };
  const r = buildConflictReport(temel, yeni, sunucu);
  return { state: r.state, sorulan: r.details.map((d) => d.id + '.' + d.field) };
}

test('pencere: ayrı alanlar birleşir, aynı alan sorulur, kaldırılan kayıt sessizce geri gelmez', () => {
  const ilk = { ...BOS, teams: [{ id: 'e', name: 'Ekip', workTypes: ['Sayım'] }] };
  const gorulen = gorulenKayit(ilk, 'group', 'e');
  const guncel = { ...ilk, teams: [{ id: 'e', name: 'Ekip', workTypes: ['Sayım', 'İade'] }] };
  const yaz = (alan) => ({ ...guncel, teams: [{ ...gorulen.kayit, ...alan }] });
  assert.deepEqual(kaydet(guncel, pencereTemeli(guncel, gorulen), yaz({ name: 'Yeni' })), { state: { ...guncel, teams: [{ id: 'e', name: 'Yeni', workTypes: ['Sayım', 'İade'] }] }, sorulan: [] });
  assert.deepEqual(kaydet(guncel, pencereTemeli(guncel, gorulen), yaz({ workTypes: ['Sevk'] })).sorulan, ['e.workTypes']);
  const silinen = { ...ilk, teams: [] };
  assert.deepEqual(kaydet(silinen, pencereTemeli(silinen, gorulen), { ...silinen, teams: [{ ...gorulen.kayit, name: 'Yeni' }] }).sorulan, ['e.record']);
  assert.equal(gorulenKayit(ilk, 'group', 'yeni'), null);
  assert.equal(gorulenKayit(ilk, 'search'), null);
  assert.equal(pencereTemeli(ilk, null), ilk);
});

test('rastgele sıra: iki kişi aynı kayıtları değiştirir, hiçbir değişiklik sorulmadan kaybolmaz', () => {
  for (let tohum = 1; tohum <= 400; tohum++) {
    let t = tohum * 7919;
    const z = (n) => (t = (t * 1103515245 + 12345) % 2147483648) % n;
    const [tur, bolum] = [['task', 'tasks'], ['group', 'teams'], ['project', 'projects'], ['decision', 'decisions'], ['blocker', 'blockers']][z(5)];
    let sunucu = { ...BOS, [bolum]: ['a', 'b', 'c'].map((id) => ({ id, name: id, x: 0, y: 0, l: [] })) };
    let sayac = 0;
    const alanlar = ['name', 'x', 'y', 'l'];
    const degis = (k) => { const a = alanlar[z(4)]; return { ...k, [a]: a === 'l' ? [...k.l, ++sayac] : ++sayac }; };
    const oteki = () => { const i = z(3); sunucu = { ...sunucu, [bolum]: sunucu[bolum].map((k, j) => (j === i ? degis(k) : k)) }; };
    for (let tur2 = 0; tur2 < 4; tur2++) {
      const ekran = sunucu; // pencere bu hâlden açılır
      const kimlik = 'abc'[z(3)];
      const gorulen = gorulenKayit(ekran, tur, kimlik);
      let form = structuredClone(gorulen.kayit);
      for (let i = z(3); i > 0; i--) oteki();
      const cizilen = z(2) ? sunucu : ekran; // pencere açıkken yenisi çizildi ya da çizilmedi
      for (let i = z(3); i > 0; i--) form = degis(form);
      if (z(2)) oteki();
      const once = sunucu;
      const sonuc = kaydet(sunucu, pencereTemeli(cizilen, gorulen), { ...cizilen, [bolum]: cizilen[bolum].map((k) => (k.id === kimlik ? form : k)) });
      for (const k of once[bolum]) {
        const s = sonuc.state[bolum].find((q) => q.id === k.id);
        for (const a of alanlar) {
          if (sonuc.sorulan.includes(k.id + '.' + a)) continue;
          const benim = k.id === kimlik && JSON.stringify(form[a]) !== JSON.stringify(gorulen.kayit[a]);
          assert.deepEqual(s[a], benim ? form[a] : k[a], `tohum ${tohum}: ${k.id}.${a}`);
          if (benim) assert.ok([JSON.stringify(gorulen.kayit[a]), JSON.stringify(form[a])].includes(JSON.stringify(k[a])), `tohum ${tohum}: ${a} sorulmadan ezildi`);
        }
      }
      sunucu = sonuc.state;
    }
  }
});

test('eski üye formu: dokunulmayan yetki ve etkinlik geri alınmaz, aynı alan söylenir', () => {
  const data = { workspaces: [], members: {}, states: {}, revisions: {}, policies: {}, notifications: [], comments: [], activities: [], times: [], files: [] };
  let n = 0;
  const s = createWorkspaceService({ load: () => data, persist: () => {}, newId: () => 'id' + ++n });
  const { id } = s.post('deniz@x.test', { action: 'create', name: 'Depo' });
  const uye = (o) => s.post('deniz@x.test', { action: 'member', id, email: 'ali@x.test', originalEmail: 'ali@x.test', name: 'Ali', department: '', role: 'editor', active: true, ...o });
  const ali = () => { const m = data.members[id].find((x) => x.email === 'ali@x.test'); return [m.name, m.role, m.active]; };
  uye({ originalEmail: '' });
  const gorulen = { name: 'Ali', department: '', role: 'editor', active: true };
  uye({ role: 'viewer', active: false, gorulen });
  uye({ name: 'Ali Kaya', gorulen });
  assert.deepEqual(ali(), ['Ali Kaya', 'viewer', 0]);
  assert.throws(() => uye({ name: 'Ali Kara', gorulen }), /başkası değiştirdi: Ad soyad\. Hiçbir şey kaydedilmedi/);
  assert.deepEqual(ali(), ['Ali Kaya', 'viewer', 0]);
  uye({ name: 'Ali', role: 'editor' }); // formun gördüğünü göndermeyen eski sekme ve API eskisi gibi
  assert.deepEqual(ali(), ['Ali', 'editor', 1]);
});

test('bildirim kuralı ve kişisel tercih: yalnız gönderilen değişir', () => {
  const data = { workspaces: [], members: {}, states: {}, revisions: {}, policies: {}, notifications: [], comments: [], activities: [], times: [], files: [] };
  let n = 0;
  const s = createWorkspaceService({ load: () => data, persist: () => {}, newId: () => 'id' + ++n });
  const { id } = s.post('deniz@x.test', { action: 'create', name: 'Depo' });
  s.post('deniz@x.test', { action: 'policy', id, policy: { comment: false } });
  s.post('deniz@x.test', { action: 'policy', id, policy: { assigned: false, bilinmeyen: true } });
  assert.deepEqual(data.policies[id], { assigned: false, status: true, comment: false, completed: true, managers: true });
  s.post('deniz@x.test', { action: 'policy', id, policy: { comment: true } });
  assert.equal(data.policies[id].comment, true);
  const ben = () => { const m = data.members[id][0]; return [m.mail_enabled, m.notify_self, m.digest_enabled]; };
  s.post('deniz@x.test', { action: 'preferences', id, mailEnabled: false, notifySelf: false, digest: true });
  s.post('deniz@x.test', { action: 'preferences', id, notifySelf: true });
  s.post('deniz@x.test', { action: 'preferences', id, digest: false });
  assert.deepEqual(ben(), [0, 1, 0]);
});

test('yalnız kendi alanını yazan pencere: dokunulmayan alan sorulmaz, kendi alanı sorulur; düşen iş silme isteği olmaz', () => {
  const is = { id: 'a', title: 'İş', phase: '', status: 'todo', assignees: ['ali'], dueAt: '', date: '', checklist: [], verified: false, waitingReason: '', waitingNote: '' };
  const alan = (o) => ({ ...BOS, tasks: [{ ...is, ...o }] });
  const yazilan = { people: { assignees: ['ayse'] }, waiting: { waitingReason: 'information', waitingNote: 'not' }, reschedule: { dueAt: '2027-01-05T09:00:00.000Z', date: '2027-01-05' }, complete: { status: 'done' } };
  const onun = { people: { assignees: ['veli'] }, waiting: { waitingReason: 'resource' }, reschedule: { dueAt: '2027-01-09T09:00:00.000Z' }, complete: { status: 'cancelled' } };
  for (const tur of Object.keys(yazilan)) {
    const gorulen = gorulenKayit(alan({}), tur, 'a');
    const kur = (cizilen) => [pencereTemeli(cizilen, gorulen), { ...cizilen, tasks: cizilen.tasks.map((t) => ({ ...t, ...yazilan[tur] })) }];
    // Öteki, pencere açıkken başka alanı iki kez değiştirdi; ilki ekrana geldi
    const y = kaydet(alan({ phase: 'Sevk' }), ...kur(alan({ phase: 'Depo' })));
    assert.deepEqual([y.sorulan, y.state.tasks[0]], [[], { ...is, phase: 'Sevk', ...yazilan[tur] }], tur);
    // Pencerenin kendi alanı: ekrana gelmiş olsa da sorulur
    assert.ok(kaydet(alan(onun[tur]), ...kur(alan(onun[tur]))).sorulan.length, tur);
    assert.equal(isDustu(BOS, tur, 'a'), true);
    assert.equal(isDustu(alan({}), tur, 'a'), false);
  }
  for (const tur of ['task', 'group', 'minutes', 'workspace']) assert.equal(isDustu(BOS, tur, undefined), false);
});
