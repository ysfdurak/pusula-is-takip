// 19 Aralık 2026 kullanıcı kararları (Tur 2 soruları): takipçi kapsamı (B), alan yöneticisinin silmesi izli (A),
// sorumlunun kendi doğrulaması işaretli (C), eş lideri yalnız alan yöneticisi atar (B). Her kural doğrudan istekle
// (API'nin kullandığı servis) ve aşma yollarıyla (iki adım, tam kayıt) denenir.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspaceService } from '../../src/shared/workspaceService.js';
import { createTaskCommands } from '../../src/shared/taskCommands.js';

const ADMIN = 'deniz@x.test';
const LIDER = 'ece@x.test';
const ALI = 'ali@x.test';
const AYSE = 'ayse@x.test';
const DIS = 'dis@x.test'; // yalnız Mal kabul ekibinde
const NOW = Date.parse('2026-12-19T09:00:00Z');

function setup() {
  const data = { workspaces: [], members: {}, states: {}, revisions: {}, policies: {}, notifications: [], comments: [], activities: [], times: [], files: [] };
  let counter = 0;
  const newId = () => 'id' + ++counter;
  const deletions = [];
  const service = createWorkspaceService({ load: () => data, persist: () => {}, newId, now: () => NOW, onDelete: (ws, actor, items) => deletions.push({ ws, actor, items }) });
  const commands = createTaskCommands(service, { newId, now: () => NOW });
  const { id } = service.post(ADMIN, { action: 'create', name: 'Depo' });
  for (const email of [LIDER, ALI, AYSE, DIS]) {
    service.post(ADMIN, { action: 'member', id, email, name: email, department: '', role: 'editor', active: true, originalEmail: '' });
  }
  data.states[id].teams.push({ id: 't1', name: 'Sevkiyat', members: [LIDER, ALI, AYSE], leads: [LIDER], active: true, workTypes: [] });
  data.states[id].teams.push({ id: 't2', name: 'Mal kabul', members: [DIS], leads: [], active: true, workTypes: [] });
  return { data, service, commands, id, deletions };
}

function patchTask(service, id, actor, taskId, change) {
  const ws = service.get(actor, id);
  const base = ws.state.tasks.find((t) => t.id === taskId);
  const next = change ? change(structuredClone(base)) : null;
  return service.post(actor, { action: 'patch', id, patch: { tasks: [{ id: taskId, base, next }] }, reason: '' });
}

function patchTeams(service, id, actor, change) {
  const base = service.get(actor, id).state.teams;
  return service.post(actor, { action: 'patch', id, patch: { tasks: [], sections: { teams: { base, next: change(structuredClone(base)) } } } });
}

const kayit = (data, id, taskId) => data.states[id].tasks.find((t) => t.id === taskId);

test('takipçi: üye yalnız kendi ekibinden ekler; başka ekipten kişiyi yalnız işi yöneten ekler', () => {
  const { data, service, commands, id } = setup();
  const is = commands.createTask(LIDER, { baslik: 'Rampa 3 kapı arızası', ekip: 't1', sorumlular: [AYSE] });
  // Üye başka ekipten kişiyi ekleyemez (iş o kişiye açılırdı)
  assert.throws(() => patchTask(service, id, ALI, is.id, (t) => ({ ...t, watchers: [DIS] })), /yalnız işi yöneten ekleyebilir/);
  assert.equal(service.get(DIS, id).state.tasks.some((t) => t.id === is.id), false, 'Mal kabul üyesi işi görmez');
  // Kendi ekibinden ve kendini ekleyebilir ("Takip et")
  patchTask(service, id, ALI, is.id, (t) => ({ ...t, watchers: [AYSE, ALI] }));
  assert.deepEqual(kayit(data, id, is.id).watchers, [AYSE, ALI]);
  // Tam kayıt (save) yolu da aynı kurala takılır
  const full = service.get(ALI, id);
  const state = structuredClone(full.state);
  state.tasks.find((t) => t.id === is.id).watchers.push(DIS);
  assert.throws(() => service.post(ALI, { action: 'save', id, revision: full.revision, state, reason: '' }), /yalnız işi yöneten ekleyebilir/);
  // Yeni işte kendini koordinatör yazmak yönetici yapmaz: dışarıdan takipçi yine eklenemez
  const ws = service.get(ALI, id);
  const yeni = { id: 'yeni1', title: 'Palet sayımı', status: 'todo', teamId: 't1', assignees: [], coordinator: ALI, watchers: [DIS] };
  assert.throws(
    () => service.post(ALI, { action: 'patch', id, patch: { tasks: [{ id: 'yeni1', base: null, next: yeni }] }, reason: '' }),
    /yalnız işi yöneten ekleyebilir/,
  );
  assert.equal(ws.state.tasks.some((t) => t.id === 'yeni1'), false);
  // Lider (işi yöneten) başka ekipten ekler; eklenen kişi işi görür
  patchTask(service, id, LIDER, is.id, (t) => ({ ...t, watchers: [...t.watchers, DIS] }));
  assert.ok(service.get(DIS, id).state.tasks.some((t) => t.id === is.id));
  // Var olan dış takipçi kalır; yönetmeyen sorumlunun başka bir değişikliği ona takılmaz
  patchTask(service, id, AYSE, is.id, (t) => ({ ...t, title: 'Rampa 3 kapı arızası (acil)' }));
  // Kişisel (ekipsiz) işini açan kişi yönetir: dilediğini ekler
  const kisisel = commands.createTask(ALI, { baslik: 'Kendi notum', sorumlular: [ALI] });
  patchTask(service, id, ALI, kisisel.id, (t) => ({ ...t, watchers: [DIS] }));
  assert.deepEqual(kayit(data, id, kisisel.id).watchers, [DIS]);
});

test('silme: yalnız alan yöneticisi; her silinen kayıt başlığıyla denetim kaydına gider, arşiv silme sayılmaz', () => {
  const { service, commands, id, deletions } = setup();
  const is = commands.createTask(LIDER, { baslik: 'Yanlış açılan iş', ekip: 't1' });
  assert.throws(() => patchTask(service, id, LIDER, is.id, null), /yalnız alan yöneticisi silebilir/);
  assert.equal(deletions.length, 0);
  const ws = service.get(ADMIN, id);
  const projects = [{ id: 'p1', name: 'Sayım projesi', goal: '', scope: '', excluded: '', date: '' }];
  service.post(ADMIN, { action: 'patch', id, patch: { tasks: [], sections: { projects: { base: ws.state.projects, next: projects } } } });
  patchTask(service, id, ADMIN, is.id, null);
  const cur = service.get(ADMIN, id).state.projects;
  service.post(ADMIN, { action: 'patch', id, patch: { tasks: [], sections: { projects: { base: cur, next: [] } } } });
  assert.deepEqual(
    deletions.map((d) => [d.actor, d.items.map((i) => `${i.kind}: ${i.title}`)]),
    [[ADMIN, ['task: Yanlış açılan iş']], [ADMIN, ['project: Sayım projesi']]],
  );
});

test('doğrulama: sorumlu kendi işini doğrulayabilir ama kayıt "kendi doğruladı" diye işaretlenir; sahtelenemez', () => {
  const { data, service, commands, id } = setup();
  const is = commands.createTask(LIDER, { baslik: 'Mühür kontrolü', ekip: 't1', sorumlular: [LIDER] });
  patchTask(service, id, LIDER, is.id, (t) => ({ ...t, requireApproval: true, criteria: 'Mühür no tutanakta' }));
  // İstemci "kendi doğrulamadı" diye göndermeye çalışır: sunucu yazar
  patchTask(service, id, LIDER, is.id, (t) => ({ ...t, verified: true, selfVerified: false, verifiedBy: ADMIN }));
  assert.equal(kayit(data, id, is.id).selfVerified, true);
  assert.equal(kayit(data, id, is.id).verifiedBy, LIDER);
  // Başka bir değişiklikte işaret silinemez
  patchTask(service, id, LIDER, is.id, (t) => ({ ...t, title: 'Mühür kontrolü (kapı 2)', selfVerified: false, verifiedBy: ADMIN }));
  assert.equal(kayit(data, id, is.id).selfVerified, true);
  assert.equal(kayit(data, id, is.id).verifiedBy, LIDER);
  assert.equal(commands.taskDetail(LIDER, { calismaAlani: id, isId: is.id }).kendiDogruladi, true);
  // Başkasının işini doğrulayan lider: işaret yok
  const is2 = commands.createTask(LIDER, { baslik: 'Rampa temizliği', ekip: 't1', sorumlular: [AYSE] });
  patchTask(service, id, LIDER, is2.id, (t) => ({ ...t, requireApproval: true, criteria: 'Fotoğraf', verified: true, selfVerified: true }));
  assert.equal(kayit(data, id, is2.id).selfVerified, false);
  assert.equal(kayit(data, id, is2.id).verifiedBy, LIDER);
  // Doğrulama geri alınınca işaret de kalkar
  patchTask(service, id, LIDER, is.id, (t) => ({ ...t, verified: false }));
  assert.equal(kayit(data, id, is.id).selfVerified, false);
  assert.equal(kayit(data, id, is.id).verifiedBy, '');
});

test('eş lider: lider liderlik veremez ve alamaz; üye ekleyebilir; alan yöneticisi atar', () => {
  const { data, service, id } = setup();
  const t1 = () => data.states[id].teams.find((t) => t.id === 't1');
  // Başka ekipten kişiyi önce üye sonra lider yapma (iki adım): üyelik geçer, liderlik geçmez
  patchTeams(service, id, LIDER, (teams) => teams.map((t) => (t.id === 't1' ? { ...t, members: [...t.members, DIS] } : t)));
  assert.ok(t1().members.includes(DIS));
  assert.throws(() => patchTeams(service, id, LIDER, (teams) => teams.map((t) => (t.id === 't1' ? { ...t, leads: [...t.leads, DIS] } : t))), /yalnız alan yöneticisi atar/);
  // Tek adımda üye + lider de olmaz
  assert.throws(() => patchTeams(service, id, LIDER, (teams) => teams.map((t) => (t.id === 't1' ? { ...t, leads: [...t.leads, ALI] } : t))), /yalnız alan yöneticisi atar/);
  assert.deepEqual(t1().leads, [LIDER]);
  // Alan yöneticisi eş lider atar
  patchTeams(service, id, ADMIN, (teams) => teams.map((t) => (t.id === 't1' ? { ...t, leads: [...t.leads, AYSE] } : t)));
  assert.deepEqual(t1().leads, [LIDER, AYSE]);
  // Lider öteki lideri üyelikten çıkararak liderlikten düşüremez, kendini de bırakamaz
  assert.throws(() => patchTeams(service, id, LIDER, (teams) => teams.map((t) => (t.id === 't1' ? { ...t, members: t.members.filter((e) => e !== AYSE), leads: [LIDER] } : t))), /yalnız alan yöneticisi atar/);
  assert.throws(() => patchTeams(service, id, LIDER, (teams) => teams.map((t) => (t.id === 't1' ? { ...t, leads: [AYSE] } : t))), /yalnız alan yöneticisi atar/);
  // Tam kayıt yolu da aynı
  const full = service.get(LIDER, id);
  const state = structuredClone(full.state);
  state.teams.find((t) => t.id === 't1').leads.push(ALI);
  assert.throws(() => service.post(LIDER, { action: 'save', id, revision: full.revision, state, reason: '' }), /yalnız alan yöneticisi atar/);
  assert.deepEqual(t1().leads, [LIDER, AYSE]);
});
