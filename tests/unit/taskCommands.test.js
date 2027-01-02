// İnce servis katmanı: komutlar kuralları kopyalamadan `save` üzerinden çalışır.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspaceService } from '../../src/shared/workspaceService.js';
import { createTaskCommands } from '../../src/shared/taskCommands.js';

const ADMIN = 'deniz@x.test';
const ECE = 'ece@x.test';
const SELIN = 'selin@x.test';
const NOW = Date.parse('2026-11-11T09:00:00Z');

/** Bellekte çalışan servis + komutlar; bir yönetici, bir üye ve bir görüntüleyiciyle. */
function setup() {
  const data = { workspaces: [], members: {}, states: {}, revisions: {}, policies: {}, notifications: [], comments: [], activities: [], times: [], files: [] };
  let counter = 0;
  const newId = () => 'id' + ++counter;
  const service = createWorkspaceService({ load: () => data, persist: () => {}, newId });
  const commands = createTaskCommands(service, { newId, now: () => NOW });
  const { id } = service.post(ADMIN, { action: 'create', name: 'Depo' });
  for (const [email, role] of [[ECE, 'editor'], [SELIN, 'viewer']]) {
    service.post(ADMIN, { action: 'member', id, email, name: email, department: '', role, active: true, originalEmail: '' });
  }
  return { data, service, commands, id };
}

test('çalışma alanı tekse otomatik seçilir', () => {
  const { commands, id } = setup();
  assert.equal(commands.resolveWorkspace(ADMIN), id);
});

test('iş oluşturma: termin gün sonuna çevrilir, "ben" kullanıcının kendisidir', () => {
  const { commands } = setup();
  const task = commands.createTask(ECE, { baslik: 'Rampa 3 sayımı', sorumlular: ['ben'], termin: '2026-11-12', oncelik: 'high' });
  assert.equal(task.baslik, 'Rampa 3 sayımı');
  assert.deepEqual(task.sorumlular, [ECE]);
  assert.equal(task.termin, '2026-11-12');
  assert.equal(task.ilkTermin, '2026-11-12');
  assert.equal(task.geciken, false);
});

test('iş oluşturma: görüntüleyici ve ekip dışı sorumlu reddedilir', () => {
  const { commands } = setup();
  assert.throws(() => commands.createTask(SELIN, { baslik: 'x' }), /Görüntüleme rolünde/);
  assert.throws(() => commands.createTask(ADMIN, { baslik: 'x', sorumlular: ['yabanci@x.test'] }), /Aktif ekip üyesi/);
  assert.throws(() => commands.createTask(ADMIN, { baslik: 'x', sorumlular: [SELIN] }), /Aktif ekip üyesi/);
});

test('durum: tamamlama kuralları sunucu tarafında da uygulanır', () => {
  const { commands, data, id } = setup();
  const task = commands.createTask(ADMIN, { baslik: 'Kapanış raporu', sorumlular: [ECE] });
  // Zorunlu kontrol listesi olan iş, adım bitmeden tamamlanamaz
  const stored = data.states[id].tasks.find((t) => t.id === task.id);
  stored.checklistRequired = true;
  stored.checklist = [{ id: 'k1', text: 'Sayım imzalandı', done: false, doneBy: '', doneAt: '' }];
  assert.throws(() => commands.changeStatus(ECE, { isId: task.id, durum: 'done' }), /henüz tamamlanamaz/);
  commands.toggleChecklistItem(ECE, { isId: task.id, maddeId: 'k1', tamam: true });
  assert.equal(commands.changeStatus(ECE, { isId: task.id, durum: 'done' }).durum, 'done');
  // Geçmişe durum değişikliği yazılır (kural workspaceService'te, komutta değil)
  assert.ok(data.activities.some((a) => a.task === task.id && a.kind === 'status' && a.after === 'done'));
});

test('termin değişikliği: gerekçe zorunlu, ilk termin korunur', () => {
  const { commands } = setup();
  const task = commands.createTask(ADMIN, { baslik: 'Sevkiyat planı', termin: '2026-11-12' });
  assert.throws(() => commands.changeDue(ADMIN, { isId: task.id, termin: '2026-11-15', gerekce: ' ' }), /gerekçe/);
  const moved = commands.changeDue(ADMIN, { isId: task.id, termin: '2026-11-15', gerekce: 'Araç gecikti' });
  assert.equal(moved.termin, '2026-11-15');
  assert.equal(moved.ilkTermin, '2026-11-12');
  assert.equal(moved.terminRevizyonu, 1);
});

test('liste: geciken, "benim" ve "açık" filtreleri', () => {
  const { commands, service } = setup();
  commands.createTask(ADMIN, { baslik: 'Geçmiş', sorumlular: [ECE], termin: '2026-11-11' });
  commands.createTask(ADMIN, { baslik: 'Gelecek', sorumlular: [ADMIN], termin: '2026-11-20' });
  assert.equal(commands.listTasks(ECE, { sorumlu: 'ben' }).toplam, 1);
  assert.equal(commands.listTasks(ADMIN, { durum: 'acik' }).toplam, 2);
  assert.equal(commands.listTasks(ADMIN, { geciken: true }).toplam, 0);
  // Üç gün sonra 11 Kasım terminli iş gecikmiş sayılır
  const later = createTaskCommands(service, { newId: () => 'x', now: () => NOW + 3 * 864e5 });
  assert.deepEqual(later.listTasks(ADMIN, { geciken: true }).isler.map((t) => t.baslik), ['Geçmiş']);
});

test('çakışma: arada başka biri kaydederse komut güncel veriyle yeniden dener', () => {
  const { commands, service, id } = setup();
  const task = commands.createTask(ADMIN, { baslik: 'Etiketleme', sorumlular: [ECE] });
  const other = commands.createTask(ADMIN, { baslik: 'Diğer iş' });
  // İlk okumadan hemen sonra başka bir kullanıcı kaydetmiş gibi davran
  const realGet = service.get;
  let interfered = false;
  service.get = (actor, ws, t) => {
    const snap = realGet(actor, ws, t);
    if (ws && !interfered) {
      interfered = true;
      // Başkası (yönetici) kendi gördüğü durumdan kaydeder; ekipsiz "Diğer iş" ECE'ye görünmez (18 Ara kararı)
      const next = structuredClone(realGet(ADMIN, ws).state);
      next.tasks.find((x) => x.id === other.id).priority = 'urgent';
      service.post(ADMIN, { action: 'save', id, revision: snap.revision, state: next, reason: '' });
    }
    return snap;
  };
  assert.equal(commands.changeStatus(ECE, { calismaAlani: id, isId: task.id, durum: 'doing' }).durum, 'doing');
  service.get = realGet;
  // Başkasının değişikliği ezilmedi
  assert.equal(commands.listTasks(ADMIN, {}).isler.find((x) => x.id === other.id).oncelik, 'urgent');
});

test('yorum ve ayrıntı: eksikler ve son yorumlar döner', () => {
  const { commands } = setup();
  const task = commands.createTask(ADMIN, { baslik: 'Palet kontrolü', sorumlular: [ECE] });
  commands.addComment(ECE, { isId: task.id, metin: 'Başladım' });
  const detail = commands.taskDetail(ADMIN, { isId: task.id });
  assert.equal(detail.sonYorumlar[0].metin, 'Başladım');
  assert.deepEqual(detail.tamamlamakIcinEksikler, []);
});

test('gündem: sabah özetiyle aynı hesap; geciken, bugün, bu hafta ayrılır', () => {
  const { commands, service } = setup();
  commands.createTask(ADMIN, { baslik: 'Bugün', sorumlular: [ECE], termin: '2026-11-11' });
  commands.createTask(ADMIN, { baslik: 'Hafta', sorumlular: [ECE], termin: '2026-11-14' });
  commands.createTask(ADMIN, { baslik: 'Başkasının', sorumlular: [ADMIN], termin: '2026-11-11' });
  const agenda = commands.myAgenda(ECE);
  assert.deepEqual(agenda.bugun.map((t) => t.baslik), ['Bugün']);
  assert.deepEqual(agenda.buHafta.map((t) => t.baslik), ['Hafta']);
  const later = createTaskCommands(service, { newId: () => 'x', now: () => NOW + 864e5 });
  assert.deepEqual(later.myAgenda(ECE).geciken.map((t) => t.baslik), ['Bugün']);
});

test('ekip durumu ve engeller: pano hesabı ve açık engeller döner', () => {
  const { commands, data, id } = setup();
  const a = commands.createTask(ADMIN, { baslik: 'Sahipsiz' });
  const b = commands.createTask(ADMIN, { baslik: 'Engelli', sorumlular: [ECE] });
  data.states[id].blockers.push({ id: 'b1', project: '', task: b.id, title: 'Forklift arızalı', owner: 'Bakım', resolved: false });
  const status = commands.teamStatus(ADMIN);
  assert.equal(status.acik, 2);
  assert.deepEqual(status.sorumluBekleyen.map((t) => t.id), [a.id]);
  assert.deepEqual(status.engelli.map((t) => t.id), [b.id]);
  const blockers = commands.listBlockers(ECE);
  assert.deepEqual(blockers[0].engeller, ['Forklift arızalı']);
  assert.deepEqual(blockers[0].cozumSorumlulari, ['Bakım']);
  // Engelli iş tamamlanamaz
  assert.throws(() => commands.changeStatus(ECE, { isId: b.id, durum: 'done' }), /Forklift arızalı/);
});

test('termin: takvimde olmayan gün ve uzak yıl reddedilir (ajan bulgusu 2-3)', () => {
  const { commands } = setup();
  // Date.parse 30 Şubat'ı sessizce 2 Mart'a kaydırıyordu
  assert.throws(() => commands.createTask(ADMIN, { baslik: 'Şubat', termin: '2027-02-30' }), /Takvimde olmayan bir gün: 2027-02-30/);
  assert.throws(() => commands.createTask(ADMIN, { baslik: 'Nisan', termin: '2027-04-31' }), /Takvimde olmayan/);
  assert.throws(() => commands.createTask(ADMIN, { baslik: 'Uzak', termin: '9999-12-31' }), /Termin yılı 2025 ile 2036 arasında olmalı \(yazılan: 9999\)/);
  assert.throws(() => commands.createTask(ADMIN, { baslik: 'Eski', termin: '2019-01-01' }), /Termin yılı/);
  // Artık yıl 29 Şubat geçerli; sınır yılları kabul
  assert.ok(commands.createTask(ADMIN, { baslik: 'Artık yıl', termin: '2028-02-29' }));
  assert.ok(commands.createTask(ADMIN, { baslik: 'Sınır', termin: '2036-12-31' }));
  const { id: taskId } = commands.createTask(ADMIN, { baslik: 'Değişecek', termin: '2026-12-01' });
  assert.throws(() => commands.changeDue(ADMIN, { isId: taskId, termin: '2026-02-29', gerekce: 'deneme' }), /Takvimde olmayan/);
});

test('kişi bazlı iş yükü: yönetici herkesi, ekip lideri kendi ekibini görür, üye görmez (18 Aralık 2026 kararı)', () => {
  const { data, service, commands, id } = setup();
  const ALI = 'ali@x.test';
  const OZAN = 'ozan@x.test';
  for (const email of [ALI, OZAN]) {
    service.post(ADMIN, { action: 'member', id, email, name: email, department: '', role: 'editor', active: true, originalEmail: '' });
  }
  data.states[id].teams.push(
    { id: 't1', name: 'Sevkiyat', members: [ECE, ALI], leads: [ECE], active: true, workTypes: [] },
    { id: 't2', name: 'Kabul', members: [OZAN, ADMIN], leads: [ADMIN], active: true, workTypes: [] },
  );
  commands.createTask(ADMIN, { baslik: 'Rampa', ekip: 't1', sorumlular: [ALI] });
  commands.createTask(ADMIN, { baslik: 'Sayım', ekip: 't2', sorumlular: [OZAN] });
  const kisiler = (s) => s.isYuku.map((row) => row.eposta).sort();
  // Alan yöneticisi: herkes
  assert.deepEqual(kisiler(commands.teamStatus(ADMIN)), [ADMIN, ALI, ECE, OZAN].sort());
  // Ekip lideri: yalnız yönettiği ekip (Kabul'deki Ozan yok)
  assert.deepEqual(kisiler(commands.teamStatus(ECE)), [ALI, ECE].sort());
  // Üye: kişi kırılımı yok, ama ekibin toplamları ve geciken işler duruyor
  const uye = commands.teamStatus(ALI);
  assert.equal(typeof uye.isYuku, 'string');
  assert.equal(uye.isYukuDengesi, undefined);
  assert.equal(uye.acik, 1);
});

test('durum: başkasına atanmış işi ekip üyesi kapatamaz; sorumlu, lider ve yönetici değiştirir (18 Aralık 2026 kararı)', () => {
  const { data, service, commands, id } = setup();
  const ALI = 'ali@x.test';
  const AYSE = 'ayse@x.test';
  for (const email of [ALI, AYSE]) {
    service.post(ADMIN, { action: 'member', id, email, name: email, department: '', role: 'editor', active: true, originalEmail: '' });
  }
  data.states[id].teams.push({ id: 't1', name: 'Sevkiyat', members: [ECE, ALI, AYSE], leads: [ECE], active: true, workTypes: [] });
  const forklift = commands.createTask(ADMIN, { baslik: 'Forklift günlük kontrol', ekip: 't1', sorumlular: [AYSE] });
  // Ali işi görür ve yorum yazar, ama kapatamaz (ekran, API ve MCP aynı kuraldan geçer)
  assert.ok(commands.taskDetail(ALI, { isId: forklift.id }));
  assert.throws(() => commands.changeStatus(ALI, { isId: forklift.id, durum: 'done' }), /yalnız sorumlusu/);
  assert.throws(() => commands.changeStatus(ALI, { isId: forklift.id, durum: 'cancelled' }), /yalnız sorumlusu/);
  assert.ok(commands.addComment(ALI, { isId: forklift.id, metin: 'Sol ön teker sesli' }));
  // Sorumlu, ekip lideri ve yönetici değiştirir
  assert.equal(commands.changeStatus(AYSE, { isId: forklift.id, durum: 'doing' }).durum, 'doing');
  assert.equal(commands.changeStatus(ECE, { isId: forklift.id, durum: 'todo' }).durum, 'todo');
  assert.equal(commands.changeStatus(ADMIN, { isId: forklift.id, durum: 'doing' }).durum, 'doing');
  // Sorumlusu olmayan iş: kendini sorumlu yazan üstlenir
  const havuz = commands.createTask(ADMIN, { baslik: 'Rampa temizliği', ekip: 't1' });
  assert.throws(() => commands.changeStatus(ALI, { isId: havuz.id, durum: 'doing' }), /yalnız sorumlusu/);
  commands.assignTask(ALI, { isId: havuz.id, sorumlular: [ALI] });
  assert.equal(commands.changeStatus(ALI, { isId: havuz.id, durum: 'done' }).durum, 'done');
});

test('sorumlu ve doğrulama: üye başkasının işini devralamaz, işi yapan kendi işini onaylamaz (18 Aralık 2026 kararı)', () => {
  const { data, service, commands, id } = setup();
  const ALI = 'ali@x.test';
  const AYSE = 'ayse@x.test';
  for (const email of [ALI, AYSE]) {
    service.post(ADMIN, { action: 'member', id, email, name: email, department: '', role: 'editor', active: true, originalEmail: '' });
  }
  data.states[id].teams.push({ id: 't1', name: 'Sevkiyat', members: [ECE, ALI, AYSE], leads: [ECE], active: true, workTypes: [] });
  const forklift = commands.createTask(ADMIN, { baslik: 'Forklift günlük kontrol', ekip: 't1', sorumlular: [AYSE] });
  // Devralma ile kapatma yolu kapalı: Ali sorumluyu kendisi yapamaz
  assert.throws(() => commands.assignTask(ALI, { isId: forklift.id, sorumlular: [ALI] }), /Sorumluyu yalnız ekip lideri/);
  assert.throws(() => commands.assignTask(AYSE, { isId: forklift.id, sorumlular: [ALI] }), /Sorumluyu yalnız ekip lideri/);
  // Lider ve yönetici değiştirir
  assert.deepEqual(commands.assignTask(ECE, { isId: forklift.id, sorumlular: [ALI] }).sorumlular, [ALI]);
  assert.deepEqual(commands.assignTask(ADMIN, { isId: forklift.id, sorumlular: [AYSE] }).sorumlular, [AYSE]);
  // Havuzdaki işi kendine almak serbest, başkasına vermek değil
  const havuz = commands.createTask(ADMIN, { baslik: 'Rampa temizliği', ekip: 't1' });
  assert.throws(() => commands.assignTask(ALI, { isId: havuz.id, sorumlular: [AYSE] }), /Sorumluyu yalnız ekip lideri/);
  assert.deepEqual(commands.assignTask(ALI, { isId: havuz.id, sorumlular: [ALI] }).sorumlular, [ALI]);
  // Doğrulama: işi yapan onaylayamaz, lider onaylar
  const state = () => data.states[id];
  const dogrula = (actor) => {
    const ws = service.get(actor, id);
    const s = structuredClone(ws.state);
    const t = s.tasks.find((x) => x.id === forklift.id);
    t.requireApproval = true; t.criteria = t.criteria || 'Lastik ve fren kontrol edildi'; t.verified = true;
    return service.post(actor, { action: 'save', id, revision: ws.revision, state: s, reason: '' });
  };
  assert.throws(() => dogrula(AYSE), /işi yapan kendi işini onaylamaz/);
  assert.ok(dogrula(ECE));
  assert.equal(state().tasks.find((x) => x.id === forklift.id).verified, true);
});

test('MCP turu: çalışma alanı adla da seçilir (büyük/küçük harf duyarsız)', () => {
  const { commands, id } = setup();
  assert.equal(commands.resolveWorkspace(ADMIN, 'depo'), id);
  assert.equal(commands.resolveWorkspace(ADMIN, 'Depo'), id);
});

test('MCP turu: bilinmeyen proje, ekip ya da kişi sessizce boş liste dönmez', () => {
  const { commands } = setup();
  assert.throws(() => commands.listTasks(ADMIN, { proje: 'Emanet' }), /Proje bulunamadı: Emanet/);
  assert.throws(() => commands.listTasks(ADMIN, { ekip: 'Olmayan' }), /Ekip bulunamadı/);
  assert.throws(() => commands.listTasks(ADMIN, { sorumlu: 'yok@x.test' }), /üye değil/);
  assert.equal(commands.listTasks(ADMIN, { sorumlu: ECE }).toplam, 0, 'üye ama işi yok: boş liste doğru cevap');
});

test('MCP turu: aynı kişi aynı başlıkla 10 dakika içinde tekrar açarsa yeni iş açılmaz, mevcut iş döner', () => {
  const { commands } = setup();
  const a = commands.createTask(ECE, { baslik: 'Rampa 3 forklift arızası', sorumlular: ['ben'] });
  const b = commands.createTask(ECE, { baslik: '  rampa 3   FORKLIFT arızası ', sorumlular: ['ben'] });
  assert.equal(b.id, a.id);
  assert.equal(b.tekrar, true);
  assert.equal(commands.listTasks(ADMIN, {}).toplam, 1);
  const c = commands.createTask(ECE, { baslik: 'Rampa 3 forklift arızası', sorumlular: ['ben'], yineDeAc: true });
  assert.notEqual(c.id, a.id, 'kullanıcı açıkça isterse ikinci iş açılır');
  const d = commands.createTask(ADMIN, { baslik: 'Rampa 3 forklift arızası', sorumlular: ['ben'] });
  assert.ok(!d.tekrar, 'başka kişinin aynı başlıklı işi tekrar sayılmaz');
});

test('MCP turu: aynı tekrar anahtarı pencere dışında ve farklı başlıkla da aynı işi döndürür', () => {
  const { commands } = setup();
  const a = commands.createTask(ECE, { baslik: 'Sayım', sorumlular: ['ben'], tekrarAnahtari: 'k-1' });
  const b = commands.createTask(ECE, { baslik: 'Sayım (yeniden)', sorumlular: ['ben'], tekrarAnahtari: 'k-1', yineDeAc: true });
  assert.equal(b.id, a.id);
  assert.equal(b.tekrar, true);
});

test('ekip ve proje adı harf, boşluk ve Unicode yazımı farkıyla da bulunur', () => {
  const { service, commands, id } = setup();
  const snap = service.get(ADMIN, id);
  const ekle = (x, liste) => [...liste, x];
  const proje = (pid, name) => ({ id: pid, name, goal: '', scope: '', excluded: '', date: '' });
  const next = structuredClone(snap.state);
  next.teams = ekle({ id: 'e1', name: 'Sevkiyat Ürün', members: [], leads: [] }, next.teams);
  next.projects = ekle(proje('p1', 'Ölçüm Çalışması'), next.projects);
  next.projects = ekle(proje('p2', 'ölçüm  çalışması 2'), next.projects);
  service.post(ADMIN, { action: 'save', id, revision: snap.revision, state: next, reason: '' });
  const ayrik = (s) => s.normalize('NFD');
  const is = commands.createTask(ADMIN, { baslik: 'Raf etiketi', ekip: ayrik('Sevkiyat Ürün'), proje: ' ÖLÇÜM çalışması' });
  const t = service.get(ADMIN, id).state.tasks.find((x) => x.id === is.id);
  assert.deepEqual([t.teamId, t.project], ['e1', 'p1']);
  assert.equal(commands.teamStatus(ADMIN, { ekip: ayrik('sevkiyat ürün') }).acik, 1);
  // Aynı anahtarlı iki projede tahmin edilmez; birebir yazılan bulunur.
  const s2 = service.get(ADMIN, id);
  const n2 = structuredClone(s2.state);
  n2.projects = ekle(proje('p3', 'ÖLÇÜM ÇALIŞMASI'), n2.projects);
  service.post(ADMIN, { action: 'save', id, revision: s2.revision, state: n2, reason: '' });
  assert.throws(() => commands.createTask(ADMIN, { baslik: 'İkinci iş', proje: 'ölçüm çalışması' }), /Proje bulunamadı/);
  assert.ok(commands.createTask(ADMIN, { baslik: 'Üçüncü iş', proje: 'ÖLÇÜM ÇALIŞMASI' }).id);
});

test('üyelik kapatılınca aynı adlı ikinci açık üyelik söylenir, kapatılmaz', () => {
  const { service, data, id } = setup();
  const uye = (email, name, active = true, originalEmail = '') => service.post(ADMIN, { action: 'member', id, email, name, department: '', role: 'editor', active, originalEmail });
  uye('ali@x.test', 'Ali Ünal');
  uye('ali.unal@firma.test', 'ALİ  ÜNAL'.normalize('NFD'));
  uye('eski@x.test', 'Ali Ünal');
  uye('eski@x.test', 'Ali Ünal', false, 'eski@x.test');
  assert.deepEqual(uye('ali@x.test', 'Ali Ünal', false, 'ali@x.test'), { ok: true, ayniAdli: ['ali.unal@firma.test'] });
  assert.equal(data.members[id].find((m) => m.email === 'ali.unal@firma.test').active, 1);
  assert.deepEqual(uye('ali@x.test', 'Ali Ünal', false, 'ali@x.test'), { ok: true }, 'zaten kapalıysa yeniden söylenmez');
  assert.deepEqual(uye(ECE, ECE, false, ECE), { ok: true });
});
