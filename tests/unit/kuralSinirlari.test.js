// Yazılı kuralların sınırları (31 Aralık 2026). Koda her seferinde tek bir yanlış yazılıp (tests/bozma.json) takım koşturuldu;
// aşağıdaki kurallar bozulunca takım yeşil kalıyordu. Buradaki her test, adındaki kural bozulunca kırmızı olur.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDashboardStats } from '../../src/shared/dashboardStats.js';
import { mailStatus, teamLeads } from '../../src/shared/notificationRules.js';
import { recurringCopy } from '../../src/shared/recurrence.js';
import { projectSummaries, wholePercent } from '../../src/shared/projectStats.js';
import { taskObstacles } from '../../src/shared/taskRules.js';
import { createTaskCommands } from '../../src/shared/taskCommands.js';
import { normalizeState, taskFromTemplate, taskSchema, validateSchedule, validateStructure } from '../../src/shared/workspaceModel.js';
import { createWorkspaceService, memoryBlobs } from '../../src/shared/workspaceService.js';

const ADMIN = 'deniz@x.test';
const ALI = 'ali@x.test';
const AYSE = 'ayse@x.test';
const IZLEYICI = 'izleyici@x.test';
const NOW = Date.parse('2026-12-19T09:00:00Z');

// ------------------------------------------------------------ pano

const panoIsi = (id, o = {}) => ({ id, status: 'todo', assignees: ['a'], depends: [], estimatedMinutes: 0, ...o });
const pano = (tasks, { blockers = [], members } = {}) =>
  buildDashboardStats({ tasks, blockers }, members || [{ email: 'a', name: 'a', active: 1, role: 'editor' }], [], NOW);
const adlar = (liste) => liste.map((t) => t.id);

test('sorumlusu ayrılmış ya da yalnız izleyen iş sahipsiz görünür', () => {
  const members = [
    { email: 'a', name: 'a', active: 1, role: 'editor' },
    { email: 'giden', name: 'giden', active: 0, role: 'editor' },
    { email: 'izleyen', name: 'izleyen', active: 1, role: 'viewer' },
  ];
  const s = pano([panoIsi('1'), panoIsi('2', { assignees: ['giden'] }), panoIsi('3', { assignees: ['izleyen'] })], { members });
  assert.deepEqual(adlar(s.unassigned), ['2', '3']);
});

test('doğrulanan iş onay bekleyenlerde kalmaz', () => {
  const s = pano([panoIsi('1', { requireApproval: true, verified: false }), panoIsi('2', { requireApproval: true, verified: true })]);
  assert.deepEqual(adlar(s.review), ['1']);
});

test('ilk termine uyum ertelenmiş termine göre ölçülmez', () => {
  // İlk termin 10 Aralık, 17'sine ertelendi, 15'inde bitti: ertelenene göre zamanında, ilk söze göre geç.
  const s = pano([panoIsi('1', { status: 'done', completedAt: '2026-12-15T10:00:00Z', originalDueAt: '2026-12-10T10:00:00Z', dueAt: '2026-12-17T10:00:00Z' })]);
  assert.deepEqual(adlar(s.originalDated), ['1']);
  assert.deepEqual(adlar(s.originalOnTime), []);
  assert.deepEqual(adlar(s.onTime), ['1']);
});

test('hem engelli hem sahipsiz geciken iş engelli diye okunur', () => {
  const s = pano([panoIsi('1', { assignees: [], dueAt: '2026-12-10T10:00:00Z' })], { blockers: [{ id: 'b', task: '1', resolved: false }] });
  assert.deepEqual(s.lateContext, { blocked: 1, unassigned: 0, overloaded: 0, unexplained: 0 });
});

// ------------------------------------------------------------ tamamlama ve yapı

const is = (o = {}) => taskSchema.parse({ id: 't1', title: 'İş', status: 'todo', ...o });
const durum = (o = {}) => normalizeState({ projects: [], tasks: [], decisions: [], blockers: [], ...o });

test('çözülen engel işi tutmaz; süren ön koşul tutar', () => {
  const engel = (resolved) => ({ id: 'b' + resolved, task: 't1', title: 'Forklift yok', resolved });
  const alan = (status) => ({ tasks: [is({ id: 'on', title: 'Raf montajı', status })], blockers: [engel(true)] });
  const t = is({ depends: ['on'] });
  assert.deepEqual(taskObstacles(t, alan('done')), []);
  assert.deepEqual(taskObstacles(t, alan('doing')), ['Ön koşul: Raf montajı']);
  assert.deepEqual(taskObstacles(t, { ...alan('done'), blockers: [engel(true), engel(false)] }), ['Forklift yok']);
});

test('bireysel işte tek sorumlu; ortak işte birden çok olur', () => {
  const s = (kind) => durum({ tasks: [is({ kind, assignees: [ALI, AYSE] })] });
  assert.match(validateStructure(s('individual')), /yalnızca bir sorumlu/);
  assert.equal(validateStructure(s('shared')), null);
});

test('bağımlılık başka projeye kurulamaz, bağımlı iş öncekinden önce başlayamaz', () => {
  const projects = ['p1', 'p2'].map((id) => ({ id, name: id, goal: '', scope: '', excluded: '', date: '' }));
  const s = (o, onceki = {}) => durum({ projects, tasks: [is({ id: 'on', project: 'p1', ...onceki }), is({ project: 'p1', depends: ['on'], ...o })] });
  assert.equal(validateStructure(s({})), null);
  assert.match(validateStructure(s({ project: 'p2' })), /aynı projede/);
  assert.match(validateStructure(s({ status: 'doing' })), /Önce bağımlı olunan/);
  assert.equal(validateStructure(s({ status: 'doing' }, { status: 'done' })), null);
});

test('bekleyen işin nedeni yazılır', () => {
  assert.match(validateStructure(durum({ tasks: [is({ waitingReason: 'information' })] })), /kısa açıklama/);
  assert.equal(validateStructure(durum({ tasks: [is({ waitingReason: 'information', waitingNote: 'Müşteri onayı' })] })), null);
});

test('en uzun iş süresi tam sınır gününde kabul, bir gün sonrasında ret', () => {
  const s = (gun) => durum({ workRules: { maxDurationDays: 3, dueRequired: false }, tasks: [is({ plannedStart: '2026-11-09T07:00:00.000Z', dueAt: `2026-11-${gun}T07:00:00.000Z` })] });
  assert.equal(validateSchedule(s(12), durum()), null);
  assert.match(validateSchedule(s(13), durum()), /en fazla 3 takvim günü/);
});

test('şablondan açılan iş doğrulanmamış gelir ve ayrılmış kişiye atanmaz', () => {
  const template = { task: is({ verified: true, assignees: [ALI, 'giden@x.test'], kind: 'shared' }) };
  const t = taskFromTemplate(template, 'yeni', () => 'x', [ALI]);
  assert.equal(t.verified, false);
  assert.deepEqual(t.assignees, [ALI]);
});

test('tekrar kopyası doğrulanmış gelmez', () => {
  const t = is({ verified: true, status: 'done', recurrence: 'weekly', dueAt: '2026-12-14T10:00:00.000Z' });
  assert.equal(recurringCopy(t, 'k', () => 'x', NOW).verified, false);
});

// ------------------------------------------------------------ bildirim

test('kendi işleminin ve kapatılan ekip kuralının e-postası gitmez; kapalı ekibin liderine bildirim gitmez', () => {
  const temel = { mode: 'live', kind: 'status', recipient: ALI, actor: AYSE, member: { mail_enabled: 1, notify_self: 0 }, policy: { status: true }, task: { notifyEmail: true } };
  assert.equal(mailStatus(temel), 'queued');
  assert.equal(mailStatus({ ...temel, actor: ALI }), 'self');
  assert.equal(mailStatus({ ...temel, policy: { status: false } }), 'muted');
  const teams = [{ id: 'acik', active: true, leads: [ALI] }, { id: 'kapali', active: false, leads: [AYSE] }];
  assert.deepEqual(teamLeads({ teamId: 'acik', relatedTeamIds: ['kapali'] }, { teams }), [ALI]);
});

// ------------------------------------------------------------ servis (ekranın ve API'nin yolu)

function kur() {
  const data = { workspaces: [], members: {}, states: {}, revisions: {}, policies: {}, notifications: [], comments: [], activities: [], times: [], files: [] };
  let n = 0;
  const newId = () => 'id' + ++n;
  const blobs = memoryBlobs();
  const service = createWorkspaceService({ load: () => data, persist: () => {}, newId, blobs });
  const commands = createTaskCommands(service, { newId });
  const { id } = service.post(ADMIN, { action: 'create', name: 'Depo' });
  for (const [email, role] of [[ALI, 'editor'], [AYSE, 'editor'], [IZLEYICI, 'viewer']]) {
    service.post(ADMIN, { action: 'member', id, email, name: email, department: '', role, active: true, originalEmail: '' });
  }
  const degistir = (actor, taskId, change) => {
    const base = service.get(actor, id).state.tasks.find((t) => t.id === taskId);
    return service.post(actor, { action: 'patch', id, patch: { tasks: [{ id: taskId, base, next: { ...structuredClone(base), ...change } }] }, reason: '' });
  };
  const iste = (actor, task, action, ek = {}) => service.post(actor, { action, id, task, ...ek });
  return { data, blobs, service, commands, id, degistir, iste };
}

test('yalnız görüntüleyen kişiye iş atanamaz', () => {
  const { commands, degistir } = kur();
  const t = commands.createTask(ADMIN, { baslik: 'Sayım' });
  assert.throws(() => degistir(ADMIN, t.id, { assignees: [IZLEYICI] }), /Aktif ekip üyesi/);
  degistir(ADMIN, t.id, { assignees: [ALI] });
});

test('süre takibi: atanmamış kişi yazamaz, aynı anda tek sayaç, elle en çok 1440 dakika, iş bitince sayaç durur', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const { data, commands, degistir, iste } = kur();
  const ac = (baslik) => {
    const t = commands.createTask(ADMIN, { baslik });
    degistir(ADMIN, t.id, { assignees: [ALI], trackTime: true, status: 'doing', requireApproval: false });
    return t.id;
  };
  const [bir, iki] = [ac('Birinci'), ac('İkinci')];
  data.states[data.workspaces[0].id].tasks.find((t) => t.id === bir).watchers = [AYSE];
  assert.throws(() => iste(AYSE, bir, 'timer_start'), /sana atanmamış|erişimin yok/);
  assert.throws(() => iste(ALI, bir, 'manual_time', { minutes: 1441, note: 'uzun' }), /1–1440/);
  iste(ALI, bir, 'manual_time', { minutes: 1440, note: 'tam gün' });
  iste(ALI, bir, 'timer_start');
  assert.throws(() => iste(ALI, iki, 'timer_start'), /çalışan sayacını durdur/);
  t.mock.timers.tick(90_000);
  degistir(ALI, bir, { status: 'done' });
  const sayac = data.times.find((x) => x.task === bir && !x.note);
  assert.equal(sayac.seconds, 90);
  assert.ok(sayac.ended);
});

test('görüntülemeye düşen ya da kapatılan kişinin sayacı kapanır; bölüm düzeltmesi sayaca dokunmaz', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const { data, commands, degistir, iste, service, id } = kur();
  const [is, ayseninki] = [ALI, AYSE].map((kisi) => {
    const t = commands.createTask(ADMIN, { baslik: 'Sayım ' + kisi });
    degistir(ADMIN, t.id, { assignees: [kisi], trackTime: true, status: 'doing' });
    return t.id;
  });
  const uye = (email, o) => {
    const m = data.members[id].find((x) => x.email === email);
    service.post(ADMIN, { action: 'member', id, email, name: m.name, department: m.department, role: m.role, active: !!m.active, originalEmail: email, ...o });
  };
  const sayac = (email) => data.times.filter((x) => x.email === email).at(-1);
  iste(ALI, is, 'timer_start');
  iste(AYSE, ayseninki, 'timer_start');
  t.mock.timers.tick(60_000);
  uye(ALI, { department: 'Sevkiyat' });
  assert.equal(sayac(ALI).ended, null, 'rol değişmedi, sayaç sürer');
  uye(ALI, { role: 'viewer' });
  assert.equal(sayac(ALI).seconds, 60);
  assert.ok(sayac(ALI).ended);
  assert.equal(sayac(AYSE).ended, null, 'başkasının sayacı sürer');
  t.mock.timers.tick(30_000);
  uye(AYSE, { active: false });
  assert.equal(sayac(AYSE).seconds, 90);
  // Kapanmış sayacın süresi sonraki rol değişikliğinde büyümez
  t.mock.timers.tick(30_000);
  uye(ALI, { role: 'editor' });
  uye(ALI, { role: 'viewer' });
  assert.equal(sayac(ALI).seconds, 60);
  // Eski sürümde açık kalmış sayaç: görüntüleyici durdurabilir, başlatamaz
  sayac(ALI).ended = null;
  iste(ALI, is, 'timer_stop');
  assert.equal(sayac(ALI).seconds, 120);
  assert.throws(() => iste(ALI, is, 'timer_start'), /Görüntüleme rolünde/);
});

test('dosyayı ekleyen ya da alan yöneticisi siler; bir işe en çok 20 dosya eklenir', () => {
  const { data, commands, degistir, iste } = kur();
  const t = commands.createTask(ADMIN, { baslik: 'Tutanak' });
  degistir(ADMIN, t.id, { assignees: [ALI], watchers: [AYSE] });
  const ekle = (i) => iste(ALI, t.id, 'attach', { name: `f${i}.txt`, data: 'YQ==' });
  for (let i = 0; i < 20; i++) ekle(i);
  assert.throws(() => ekle(20), /en fazla 20 dosya/);
  const [ilk, ikinci] = data.files;
  assert.throws(() => iste(AYSE, t.id, 'detach', { file: ilk.id }), /yalnızca ekleyen/);
  iste(ALI, t.id, 'detach', { file: ilk.id });
  iste(ADMIN, t.id, 'detach', { file: ikinci.id });
  assert.equal(data.files.length, 18);
});

test('silinen işin dosyaları silinir, öteki işlerin dosyaları yerinde kalır', () => {
  const { data, blobs, commands, id, iste, service } = kur();
  const [silinecek, kalan] = ['Eski tutanak', 'Yeni tutanak'].map((baslik) => {
    const t = commands.createTask(ADMIN, { baslik });
    iste(ADMIN, t.id, 'attach', { name: 'a.txt', data: 'YQ==' });
    return t.id;
  });
  const base = service.get(ADMIN, id).state.tasks.find((t) => t.id === silinecek);
  service.post(ADMIN, { action: 'patch', id, patch: { tasks: [{ id: silinecek, base, next: null }] }, reason: '' });
  assert.deepEqual(data.files.map((f) => f.task), [kalan]);
  assert.equal(blobs.get(data.files[0].id), 'YQ==', 'kaydı duran dosyanın içeriği de durur');
});

// ------------------------------------------------------------ görünmeyen karakter ve yüzde (1 Ocak 2027)

test('yalnız görünmeyen karakterle zorunlu alan dolmuş sayılmaz', () => {
  const { data, service, commands, id, degistir, iste } = kur();
  const bos = '\u200b\u2060\ufeff \u00ad';
  const { id: no } = commands.createTask(ADMIN, { baslik: 'Raf sayımı' });
  assert.throws(() => commands.createTask(ADMIN, { baslik: bos }), /İşin adını yaz/);
  assert.throws(() => degistir(ADMIN, no, { title: bos }), /İşin adını yaz/);
  assert.throws(() => commands.changeDue(ADMIN, { isId: no, termin: '2026-12-28', gerekce: bos }), /gerekçe yazın/);
  const base = service.get(ADMIN, id).state.tasks.find((t) => t.id === no);
  const ertele = (reason) => service.post(ADMIN, { action: 'patch', id, patch: { tasks: [{ id: no, base, next: { ...structuredClone(base), dueAt: new Date(Date.now() + 5 * 864e5).toISOString() } }] }, reason });
  assert.throws(() => ertele(bos), /gerekçe yazın/);
  assert.throws(() => iste(ADMIN, no, 'comment', { body: bos }), /Yorumunu yaz/);
  assert.throws(() => service.post(ADMIN, { action: 'create', name: bos }), /alanı adını yaz/);
  ertele('Sayım ekibi izinde');
  iste(ADMIN, no, 'comment', { body: 'Tamam 👩\u200d🔧' });
  assert.match(JSON.stringify(data.comments), /👩\u200d🔧/, 'emoji bozulmaz');
});

test('bitmemiş iş varken proje %100 görünmez', () => {
  const isler = (n, biten) => Array.from({ length: n }, (_, i) => ({ id: 't' + i, project: 'p', status: i < biten ? 'done' : 'todo', assignees: ['a'], depends: [] }));
  const ilerleme = (n, biten) => projectSummaries({ projects: [{ id: 'p' }], tasks: isler(n, biten), blockers: [] }, NOW)[0].progress;
  assert.deepEqual([ilerleme(300, 299), ilerleme(300, 300), ilerleme(3, 2), ilerleme(3, 0)], [99, 100, 67, 0]);
  assert.equal(wholePercent(0, 0), 0);
});
