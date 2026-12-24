// Tur 2 kötü niyet testi (19 Aralık 2026): 18 Aralık yetki kararının (sorumluyu ve doğrulamayı işi yöneten değiştirir)
// arka kapıları ve iz bırakmadan silme. Her test doğrudan istekle (API'nin kullandığı servis) dener; ekranda
// gizlemek yetmez.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspaceService } from '../../src/shared/workspaceService.js';
import { createTaskCommands } from '../../src/shared/taskCommands.js';

const ADMIN = 'deniz@x.test';
const LIDER = 'ece@x.test';
const ALI = 'ali@x.test';
const AYSE = 'ayse@x.test';
const NOW = Date.parse('2026-12-19T09:00:00Z');

function setup() {
  const data = { workspaces: [], members: {}, states: {}, revisions: {}, policies: {}, notifications: [], comments: [], activities: [], times: [], files: [] };
  let counter = 0;
  const newId = () => 'id' + ++counter;
  const service = createWorkspaceService({ load: () => data, persist: () => {}, newId, now: () => NOW });
  const commands = createTaskCommands(service, { newId, now: () => NOW });
  const { id } = service.post(ADMIN, { action: 'create', name: 'Depo' });
  for (const email of [LIDER, ALI, AYSE]) {
    service.post(ADMIN, { action: 'member', id, email, name: email, department: '', role: 'editor', active: true, originalEmail: '' });
  }
  data.states[id].teams.push({ id: 't1', name: 'Sevkiyat', members: [LIDER, ALI, AYSE], leads: [LIDER], active: true, workTypes: [] });
  data.states[id].teams.push({ id: 't2', name: 'Mal kabul', members: [ALI], leads: [], active: true, workTypes: [] });
  return { data, service, commands, id };
}

/** Kişinin gördüğü durumu alır, değiştirir ve iş bazlı (patch) kaydeder: arayüzün ve API'nin yolu. */
function patchTask(service, id, actor, taskId, change) {
  const ws = service.get(actor, id);
  const base = ws.state.tasks.find((t) => t.id === taskId);
  const next = change ? change(structuredClone(base)) : null;
  return service.post(actor, { action: 'patch', id, patch: { tasks: [{ id: taskId, base, next }] }, reason: '' });
}

test('üye kendini koordinatör yapıp başkasının işini devralamaz ve kendi işini doğrulayamaz', () => {
  const { data, service, commands, id } = setup();
  const is = commands.createTask(LIDER, { baslik: 'Forklift günlük kontrol', ekip: 't1', sorumlular: [AYSE] });
  assert.throws(() => patchTask(service, id, ALI, is.id, (t) => ({ ...t, coordinator: ALI })), /yöneten değiştirebilir/);
  assert.equal(data.states[id].tasks.find((t) => t.id === is.id).coordinator, '');
  assert.throws(() => commands.assignTask(ALI, { isId: is.id, sorumlular: [ALI] }), /Sorumluyu yalnız ekip lideri/);
  // Lider koordinatörü atar; atanan koordinatör yönetir
  patchTask(service, id, LIDER, is.id, (t) => ({ ...t, coordinator: ALI }));
  assert.deepEqual(commands.assignTask(ALI, { isId: is.id, sorumlular: [ALI] }).sorumlular, [ALI]);
});

test('üye işin ekibini kaldırıp ya da değiştirip liderden gizleyemez', () => {
  const { data, service, commands, id } = setup();
  // Ali açar, lider Ayşe'ye atar: işi açan ekip üyesi artık yöneten değil
  const is = commands.createTask(ALI, { baslik: 'Etiket yazıcı arızası', ekip: 't1' });
  commands.assignTask(LIDER, { isId: is.id, sorumlular: [AYSE] });
  assert.throws(() => patchTask(service, id, ALI, is.id, (t) => ({ ...t, teamId: '' })), /yöneten değiştirebilir/);
  assert.throws(() => patchTask(service, id, ALI, is.id, (t) => ({ ...t, teamId: 't2' })), /yöneten değiştirebilir/);
  assert.equal(data.states[id].tasks.find((t) => t.id === is.id).teamId, 't1');
  // Lider ilgili ekip ekler; üye o ekibi çıkaramaz, ekleyebilir (üyesi olduğu ekip)
  patchTask(service, id, LIDER, is.id, (t) => ({ ...t, relatedTeamIds: [] }));
  patchTask(service, id, ALI, is.id, (t) => ({ ...t, relatedTeamIds: ['t2'] }));
  assert.throws(() => patchTask(service, id, AYSE, is.id, (t) => ({ ...t, relatedTeamIds: [] })), /yöneten değiştirebilir/);
  // Lider ilgili ekibi çıkarır, yönetici başka ekibe taşır
  patchTask(service, id, LIDER, is.id, (t) => ({ ...t, relatedTeamIds: [] }));
  patchTask(service, id, ADMIN, is.id, (t) => ({ ...t, teamId: 't2' }));
  assert.equal(data.states[id].tasks.find((t) => t.id === is.id).teamId, 't2');
});

test('yönetici olmayan iş, proje, karar ve engel silemez (silme izi yoktu); iptal serbest', () => {
  const { data, service, commands, id } = setup();
  const is = commands.createTask(LIDER, { baslik: 'Sayım farkı', ekip: 't1', sorumlular: [AYSE] });
  for (const actor of [ALI, AYSE, LIDER]) {
    assert.throws(() => patchTask(service, id, actor, is.id, null), /yalnız alan yöneticisi silebilir/);
  }
  assert.ok(data.states[id].tasks.some((t) => t.id === is.id));
  // Bölümler: proje ve karar
  const ws = service.get(LIDER, id);
  const projects = [{ id: 'p1', name: 'Sayım', goal: '', scope: '', excluded: '', date: '' }];
  const decisions = [{ id: 'd1', project: 'p1', title: '3 vardiya', reason: '', impact: '', date: '2026-12-19' }];
  service.post(LIDER, { action: 'patch', id, patch: { tasks: [], sections: { projects: { base: ws.state.projects, next: projects }, decisions: { base: ws.state.decisions, next: decisions } } } });
  for (const name of ['projects', 'decisions']) {
    const cur = service.get(ALI, id).state[name];
    assert.throws(() => service.post(ALI, { action: 'patch', id, patch: { tasks: [], sections: { [name]: { base: cur, next: [] } } } }), /yalnız alan yöneticisi silebilir/);
  }
  const blockers = [{ id: 'b1', project: '', task: is.id, title: 'Forklift yok', owner: '', resolved: false }];
  service.post(LIDER, { action: 'patch', id, patch: { tasks: [], sections: { blockers: { base: service.get(LIDER, id).state.blockers, next: blockers } } } });
  assert.throws(() => service.post(ALI, { action: 'patch', id, patch: { tasks: [], sections: { blockers: { base: service.get(ALI, id).state.blockers, next: [] } } } }), /yalnız alan yöneticisi silebilir/);
  // Tam kayıt (save) yolu da kapalı
  const full = service.get(AYSE, id);
  const state = structuredClone(full.state);
  state.tasks = state.tasks.filter((t) => t.id !== is.id);
  assert.throws(() => service.post(AYSE, { action: 'save', id, revision: full.revision, state, reason: '' }), /yalnız alan yöneticisi silebilir/);
  // İptal serbest (sorumlu), yönetici silebilir
  assert.equal(commands.changeStatus(AYSE, { isId: is.id, durum: 'cancelled' }).durum, 'cancelled');
  patchTask(service, id, ADMIN, is.id, null);
  assert.ok(!data.states[id].tasks.some((t) => t.id === is.id));
});

test('başkası adına işlem: yorumda yazar, kontrol adımında işaretleyen ve işi açan sahtelenemez', () => {
  const { data, service, commands, id } = setup();
  const is = commands.createTask(LIDER, { baslik: 'Mühür kontrolü', ekip: 't1', sorumlular: [ALI] });
  service.post(ALI, { action: 'comment', id, task: is.id, body: 'tamam', requestId: 'r1', author: LIDER, actor: LIDER, email: LIDER });
  assert.equal(data.comments.find((c) => c.id === 'r1').author, ALI);
  patchTask(service, id, ALI, is.id, (t) => ({
    ...t,
    createdBy: ALI,
    checklist: [{ id: 'c1', text: 'Mühür', done: true, doneBy: LIDER, doneAt: '2026-01-01T00:00:00Z' }],
  }));
  const kayit = data.states[id].tasks.find((t) => t.id === is.id);
  assert.equal(kayit.createdBy, LIDER);
  assert.equal(kayit.checklist[0].doneBy, ALI);
  assert.notEqual(kayit.checklist[0].doneAt, '2026-01-01T00:00:00Z');
});

// Denetim PUS-01 / PUS-02 (24 Aralık 2026): kuralı kapatan alan ve içerik de yetkiye bağlı
test('işi yapan, zorunlu doğrulamayı kapatıp ya da ölçütü değiştirip kendi işini bitiremez', () => {
  const { data, service, commands, id } = setup();
  const is = commands.createTask(LIDER, { baslik: 'Raf etiketi kontrolü', ekip: 't1', sorumlular: [ALI] });
  patchTask(service, id, LIDER, is.id, (t) => ({ ...t, requireApproval: true, criteria: 'Etiketlerin hepsi okunuyor' }));
  assert.throws(() => patchTask(service, id, ALI, is.id, (t) => ({ ...t, requireApproval: false })), /Doğrulama zorunluluğunu/);
  assert.throws(() => patchTask(service, id, ALI, is.id, (t) => ({ ...t, requireApproval: false, status: 'done' })), /Doğrulama zorunluluğunu/);
  assert.throws(() => patchTask(service, id, ALI, is.id, (t) => ({ ...t, criteria: 'Bakıldı' })), /Doğrulama zorunluluğunu/);
  const kayit = () => data.states[id].tasks.find((t) => t.id === is.id);
  assert.equal(kayit().requireApproval, true);
  // Sorumlu kendi işinin öteki alanlarını düzenler; lider kuralı kaldırabilir
  patchTask(service, id, ALI, is.id, (t) => ({ ...t, description: 'A koridoru bitti' }));
  patchTask(service, id, LIDER, is.id, (t) => ({ ...t, requireApproval: false }));
  assert.equal(kayit().requireApproval, false);
});

test('ekip arkadaşı başkasının işinin terminini, adını, önceliğini ve adımlarını değiştiremez; sorumlu ve yöneten değiştirir', () => {
  const { data, service, commands, id } = setup();
  const is = commands.createTask(LIDER, { baslik: 'Acil sayım', ekip: 't1', sorumlular: [AYSE], termin: '2026-12-20' });
  patchTask(service, id, LIDER, is.id, (t) => ({ ...t, checklist: [{ id: 'a1', text: 'Say', done: false, doneBy: '', doneAt: '' }] }));
  for (const degisim of [{ dueAt: '2027-01-20T15:00:00Z', date: '2027-01-20' }, { title: 'Başka iş' }, { priority: 'low' }, { description: 'x' }]) {
    assert.throws(() => patchTask(service, id, ALI, is.id, (t) => ({ ...t, ...degisim })), /yalnız sorumlusu ve işi yöneten/, JSON.stringify(degisim));
  }
  assert.throws(() => patchTask(service, id, ALI, is.id, (t) => ({ ...t, checklist: t.checklist.map((x) => ({ ...x, done: true })) })), /yalnız sorumlusu/);
  assert.throws(() => commands.changeDue(ALI, { isId: is.id, termin: '2027-01-20', gerekce: 'x' }), /yalnız sorumlusu/);
  patchTask(service, id, AYSE, is.id, (t) => ({ ...t, checklist: t.checklist.map((x) => ({ ...x, done: true })) }));
  commands.changeDue(AYSE, { isId: is.id, termin: '2026-12-22', gerekce: 'Araç gecikti' });
  patchTask(service, id, LIDER, is.id, (t) => ({ ...t, priority: 'high' }));
  assert.equal(data.states[id].tasks.find((t) => t.id === is.id).priority, 'high');
});

test('havuzdaki işi açan düzenler, üstlenen aynı kayıtta düzenler, öteki üye düzenleyemez', () => {
  const { service, commands, id } = setup();
  const is = commands.createTask(ALI, { baslik: 'Palet onarımı', ekip: 't1' });
  patchTask(service, id, ALI, is.id, (t) => ({ ...t, title: 'Palet onarımı (12 adet)' }));
  assert.throws(() => patchTask(service, id, AYSE, is.id, (t) => ({ ...t, title: 'y' })), /yalnız sorumlusu/);
  patchTask(service, id, AYSE, is.id, (t) => ({ ...t, assignees: [AYSE], priority: 'high' }));
});
