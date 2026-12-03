// Yük testi için sentetik veri: ekip başına ayrı çalışma alanları, gerçekçi iş geçmişi.
// Kullanım: node tools/yuk-testi/tohum.mjs <veri-klasörü> [kişi=1000] [geçmiş-gün=22] [kişi-başı-günlük-iş=4]
// Çıktı: <veri-klasörü>/pusula.db ve <veri-klasörü>/kullanicilar.json (k6 betiği bunu okur).
//
// Varsayımlar (alan uzmanıyla netleştirildi, Aralık 2026):
//   - 1000 kişi tek alanda değil; ekip başına ayrı çalışma alanı (10–80 kişi).
//   - Kişi tipleri: saha (mavi yaka) %55, saha yöneticisi %15, beyaz yaka %20, görüntüleyici %10.
//   - Kişi başı günde 3–5 iş (ortalama 4); geçmiş işler kapalı, bugünkü işler açık.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openStore } from '../../server/store.js';
import { EMPTY_STATE, DEFAULT_NOTIFY_POLICY } from '../../src/shared/workspaceModel.js';

const [dir = './tmp/yuk-veri', kisiArg = '1000', gunArg = '22', isArg = '4'] = process.argv.slice(2);
const KISI = Number(kisiArg), GUN = Number(gunArg), GUNLUK = Number(isArg);
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });

// Sabit tohumlu basit rastgele sayı (her çalıştırmada aynı veri)
let s = 20261202;
const r = () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const sec = (a) => a[Math.floor(r() * a.length)];

const BOYUTLAR = [10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80];
const ISLER = ['Sabah sevkiyat kontrolü', 'Rampa düzeni kontrolü', 'Sayım farkını incele', 'İade alanını düzenle', 'Vardiya kapanış raporu',
  'Forklift günlük kontrolü', 'Eksik koli bildirimi', 'Raf etiketlerini yenile', 'Mal kabul kontrolü', 'Toplama hatasını incele',
  'Haftalık KPI raporu', 'Tedarikçi teslim planı', 'Stok yaşlandırma analizi', 'Kapasite planını güncelle', '5S denetimi'];
const DAY = 864e5;
const now = Date.now();
const iso = (t) => new Date(t).toISOString();

const store = openStore(join(dir, 'pusula.db'));
const data = store.load();
const kullanicilar = [];
let kalan = KISI, w = 0;
while (kalan > 0) {
  const boyut = Math.min(kalan, sec(BOYUTLAR));
  kalan -= boyut;
  const id = randomUUID();
  const kisiler = Array.from({ length: boyut }, (_, i) => {
    const x = r();
    const tip = i === 0 ? 'saha-yoneticisi' : x < 0.55 ? 'saha' : x < 0.7 ? 'saha-yoneticisi' : x < 0.9 ? 'beyaz-yaka' : 'goruntuleyici';
    return { email: `a${w}-k${i}@yuk.test`, ad: `Kişi ${w}-${i}`, tip, rol: i === 0 ? 'owner' : tip === 'goruntuleyici' ? 'viewer' : 'editor' };
  });
  // 2–4 ekip; yöneticiler ekip lideri
  const ekipSayisi = Math.max(1, Math.min(4, Math.round(boyut / 15)));
  const ekipler = Array.from({ length: ekipSayisi }, (_, e) => ({ id: `e${e}`, name: `Ekip ${e + 1}`, members: [], leads: [], active: true, workTypes: [] }));
  kisiler.forEach((k, i) => {
    const ekip = ekipler[i % ekipSayisi];
    ekip.members.push(k.email);
    if (k.tip === 'saha-yoneticisi') ekip.leads.push(k.email);
    k.ekip = ekip.id;
  });
  const tasks = [];
  const yazanlar = kisiler.filter((k) => k.rol !== 'viewer');
  for (let g = GUN; g >= 0; g--) {
    const gun = now - g * DAY;
    if (new Date(gun).getDay() % 6 === 0 && g > 0) continue; // hafta sonu
    for (const k of yazanlar) {
      const adet = Math.max(1, Math.round(GUNLUK + (r() - 0.5) * 2));
      for (let n = 0; n < adet; n++) {
        const bugun = g === 0;
        const status = bugun ? sec(['todo', 'todo', 'doing']) : r() < 0.93 ? 'done' : sec(['doing', 'cancelled']);
        tasks.push({
          id: randomUUID(), teamId: k.ekip, relatedTeamIds: [], coordinator: '', workType: '', waitingReason: '', waitingNote: '', project: '',
          title: sec(ISLER), description: 'Yük testi için üretilmiş örnek iş açıklaması. Sahadaki gerçek bir işin uzunluğunda kısa bir not.',
          assignee: k.email, assignees: [k.email], watchers: [], kind: 'individual', date: '', plannedStart: iso(gun + 8 * 36e5), dueAt: iso(gun + 16 * 36e5),
          phase: '', estimatedMinutes: sec([15, 30, 45, 60, 90]),
          checklist: [1, 2, 3].map((c) => ({ id: `c${c}`, text: `Kontrol maddesi ${c}`, done: status === 'done', doneBy: status === 'done' ? k.email : '', doneAt: status === 'done' ? iso(gun + 15 * 36e5) : '' })),
          checklistRequired: false, status, priority: r() < 0.1 ? 'urgent' : 'normal', revisionCount: 0, dueRevisionCount: 0, originalDueAt: iso(gun + 16 * 36e5),
          criteria: '', verified: false, requireApproval: false, depends: [], closedAt: status === 'done' || status === 'cancelled' ? iso(gun + 15 * 36e5) : '',
          trackTime: false, notifyEmail: false, createdBy: kisiler[0].email, createdAt: iso(gun + 7 * 36e5), startedAt: '', completedAt: status === 'done' ? iso(gun + 15 * 36e5) : '',
          recurrence: '', recurrenceOf: '',
        });
      }
    }
  }
  // Yeni düzende olduğu gibi: 30 günden eski kapanmışlar ve 1500'ü aşan en eski kapanmışlar arşivde
  const kapali = (t) => ['done', 'cancelled'].includes(t.status);
  const sinir = now - 30 * DAY;
  let aktif = tasks.filter((t) => !kapali(t) || Date.parse(t.closedAt) >= sinir);
  const arsiv = tasks.filter((t) => kapali(t) && Date.parse(t.closedAt) < sinir);
  if (aktif.length > 1500) {
    const acik = aktif.filter((t) => !kapali(t));
    const kapananlar = aktif.filter(kapali).sort((a, b) => Date.parse(b.closedAt) - Date.parse(a.closedAt));
    arsiv.push(...kapananlar.slice(1500 - acik.length));
    aktif = [...acik, ...kapananlar.slice(0, 1500 - acik.length)];
  }
  // Arşive taşınma anı: kapanıştan 30 gün sonra (ya da sınır nedeniyle daha erken; en geç bugün)
  data.archives[id] = arsiv.map((t) => ({ ...t, archivedAt: iso(Math.min(now, Date.parse(t.closedAt) + 30 * DAY)), archivedRev: 0 }));
  data.workspaces.push({ id, name: `Alan ${w + 1} (${boyut} kişi)` });
  data.members[id] = kisiler.map((k) => ({ email: k.email, name: k.ad, department: k.ekip, role: k.rol, active: 1, mail_enabled: 0, notify_self: 0 }));
  data.states[id] = { ...structuredClone(EMPTY_STATE), teams: ekipler, tasks: aktif };
  data.revisions[id] = 1;
  data.policies[id] = { ...DEFAULT_NOTIFY_POLICY };
  // Geçmiş: her işe bir durum kaydı, %30'una yorum
  for (const t of tasks) {
    data.activities.push({ id: randomUUID(), workspace: id, task: t.id, actor: t.assignee, kind: 'status', created: Date.parse(t.createdAt), after: JSON.stringify({ status: t.status }) });
    if (r() < 0.3) data.comments.push({ id: randomUUID(), workspace: id, task: t.id, author: t.assignee, body: 'Kontrol edildi, eksik yok.', created: Date.parse(t.createdAt) + 36e5 });
  }
  for (const k of kisiler) kullanicilar.push({ email: k.email, alan: id, tip: k.tip, rol: k.rol });
  w++;
}
const t0 = Date.now();
store.persist(undefined, { all: true });
const boyut = (x) => (JSON.stringify(x).length / 1e6).toFixed(1) + ' MB';
writeFileSync(join(dir, 'kullanicilar.json'), JSON.stringify(kullanicilar));
console.log(JSON.stringify({ alan: w, kisi: kullanicilar.length, is: Object.values(data.states).reduce((a, x) => a + x.tasks.length, 0),
  aktif: Object.values(data.states).reduce((a, x) => a + x.tasks.length, 0), arsiv: Object.values(data.archives).reduce((a, x) => a + x.length, 0),
  states: boyut(data.states), activities: boyut(data.activities), comments: boyut(data.comments), yazmaMs: Date.now() - t0 }));
store.close();
