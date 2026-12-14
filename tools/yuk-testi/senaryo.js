// Pusula yük testi (k6): gerçek kullanıcı gibi davranan sanal kullanıcılar.
// Çalıştırma: k6 run -e HEDEF=http://localhost:8080 -e KISI=100 -e VERI=./tmp/yuk-veri/kullanicilar.json tools/yuk-testi/senaryo.js
// Ayrıntı ve varsayımlar: docs/YUK_TESTI.md
//
// Her sanal kullanıcı bir oturum yaşar: giriş → çalışma alanını açar → kişi tipine göre işler (iş açma, durum değiştirme,
// yorum, bildirim okuma) → arada düşünür ve sekme açıkken arayüz gibi 20 sn'de bir yeniler → çıkar.
import http from 'k6/http';
import { sleep, check } from 'k6';
import { Counter, Trend } from 'k6/metrics';
import exec from 'k6/execution';

const HEDEF = __ENV.HEDEF || 'http://localhost:8080';
const KISI = Number(__ENV.KISI || 5);
const ARTIS = __ENV.ARTIS || '5m'; // vardiya başı: herkes bu sürede girer
const SURE = __ENV.SURE || '20m'; // yoğun kullanım
const KULLANICILAR = JSON.parse(open(__ENV.VERI || '../../tmp/yuk-veri/kullanicilar.json'));
const ZIYARETCI_DAKIKA = __ENV.ZIYARETCI_DAKIKA !== undefined ? Number(__ENV.ZIYARETCI_DAKIKA) : Math.max(1, Math.round(KISI / 200));

export const options = {
  scenarios: {
    vardiya: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [{ duration: ARTIS, target: KISI }, { duration: SURE, target: KISI }, { duration: '2m', target: 0 }],
      gracefulRampDown: '30s',
    },
    // Portföy ziyaretçisi: giriş yapmadan "Girişsiz demoyu aç"a basar, örnek alanına bakar, birkaç kez yeniler, çıkar.
    // Sayı vardiya kalabalığının küçük bir payı (ZIYARETCI_DAKIKA, varsayılan kişi/200 dakikada; 1000 kişide 5/dk).
    // Sunucu DEMO_MODE=true ile açılmalı; kapalıysa bu senaryo hiç çalışmaz (ZIYARETCI_DAKIKA=0).
    ...(ZIYARETCI_DAKIKA > 0 && {
      ziyaretci: {
        executor: 'constant-arrival-rate',
        exec: 'ziyaretci',
        rate: ZIYARETCI_DAKIKA,
        timeUnit: '1m',
        duration: SURE,
        startTime: ARTIS,
        preAllocatedVUs: Math.max(5, Math.ceil(ZIYARETCI_DAKIKA * 2)),
        maxVUs: Math.max(20, ZIYARETCI_DAKIKA * 4),
      },
    }),
  },
  thresholds: {
    'http_req_duration{islem:acilis}': ['p(95)<1000'],
    'http_req_duration{islem:yenileme}': ['p(95)<500'],
    'http_req_duration{islem:kaydet}': ['p(95)<1000'],
    'http_req_duration{islem:misafir_ac}': ['p(95)<1500'],
    hata: ['count<1'],
  },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

const cakisma = new Counter('cakisma'); // "Kayıt değişti": başkası aynı anda kaydetti (gerçek arayüz yenileyip tekrar dener)
const hata = new Counter('hata'); // 5xx, zaman aşımı ya da beklenmeyen ret
const kayitSuresi = new Trend('kayit_toplam_ms', true); // kullanıcının gördüğü: tazele + kaydet (+ çakışmada tekrar)

// ORIGIN: uygulamanın kendi adresi (APP_URL). Ortak yük testi k6'yı kabın IP'sine doğrudan gönderir (HEDEF), ama
// sunucu POST'ta kaynağın APP_URL olmasını ister; ikisi ayrı verilir. Verilmezse HEDEF kullanılır (eski davranış).
const json = { 'Content-Type': 'application/json', Origin: __ENV.ORIGIN || HEDEF };
const bekle = (a, b) => sleep(a + Math.random() * (b - a));
const sec = (x) => x[Math.floor(Math.random() * x.length)];

function istek(yontem, yol, govde, islem, okuGovde = true, ek = {}) {
  const p = Object.assign({ tags: { islem }, headers: govde ? json : undefined, responseType: okuGovde ? 'text' : 'none', timeout: '30s' }, ek);
  const res = yontem === 'GET' ? http.get(HEDEF + yol, p) : http.post(HEDEF + yol, JSON.stringify(govde), p);
  if (res.status === 0 || res.status >= 500 || (res.status >= 400 && res.status !== 409)) {
    hata.add(1, { islem, durum: String(res.status) });
    if (__ENV.AYRINTI) console.warn(`${islem} ${res.status} ${String(res.body || '').slice(0, 160)}`);
  }
  return res;
}

// Arayüz gibi: ilk açılışta tam veri, sonra yalnız fark (YENI=0 ile eski davranış: her seferinde tam veri)
const YENI = __ENV.YENI !== '0';
let elde = null; // { state, revision, version }

function anlik(alan) {
  const res = istek('GET', `/api/workspace?id=${alan}`, null, 'acilis');
  if (res.status !== 200) return null;
  const s = res.json();
  // Yük üretecinin belleği için yalnız kişinin kendi işleri tutulur (gerçek arayüz tümünü tutar; sunucu yükü aynıdır)
  elde = { state: { tasks: benimkiler(s.state.tasks) }, revision: s.revision, version: s.version };
  return true;
}
const benimkiler = (tasks) => tasks.filter((t) => t.assignees.includes(KIM));
let KIM = '';

// Arayüzdeki applyDelta'nın sadeleştirilmiş eşi
function farkiUygula(d) {
  const sil = new Set(d.removed || []);
  const yeni = new Map((d.tasks || []).map((t) => [t.id, t]));
  const tasks = [];
  for (const t of elde.state.tasks) {
    if (sil.has(t.id)) continue;
    if (yeni.has(t.id)) { tasks.push(yeni.get(t.id)); yeni.delete(t.id); } else tasks.push(t);
  }
  for (const t of yeni.values()) tasks.push(t);
  elde.state = { tasks: benimkiler(tasks) };
}

function yenile(k) {
  if (!YENI || !elde) {
    istek('GET', `/api/workspace?id=${k.alan}`, null, 'yenileme', false);
    return;
  }
  const res = istek('GET', `/api/workspace?id=${k.alan}&since=${elde.revision}&v=${elde.version}`, null, 'yenileme');
  if (res.status !== 200) return;
  const s = res.json();
  if (s.unchanged) return;
  if (s.stateDelta) farkiUygula(s.stateDelta);
  else if (s.state) elde.state = { tasks: benimkiler(s.state.tasks) };
  elde.revision = s.revision;
  elde.version = s.version;
}

// Kendi açık işlerinden birinin durumunu ilerletir (yapılacak → devam → tamam).
// Yeni düzen: yalnız değişen iş gönderilir (patch); eski düzen: tüm alan (save).
function durumDegistir(k) {
  const t0 = Date.now();
  for (let deneme = 0; deneme < 2; deneme++) {
    if (!elde || (deneme > 0 && !anlik(k.alan))) return;
    const acik = elde.state.tasks.filter((t) => t.assignees.includes(k.email) && ['todo', 'doing'].includes(t.status));
    if (!acik.length) return;
    const once = sec(acik);
    const t = JSON.parse(JSON.stringify(once));
    t.status = t.status === 'todo' ? 'doing' : 'done';
    if (t.status === 'done') {
      t.checklist.forEach((c) => Object.assign(c, { done: true, doneBy: k.email, doneAt: new Date().toISOString() }));
      t.completedAt = t.closedAt = new Date().toISOString();
    }
    let govde;
    if (YENI) {
      govde = { action: 'patch', id: k.alan, revision: elde.revision, since: elde.revision, v: elde.version, patch: { tasks: [{ id: t.id, base: once, next: t }], sections: {} }, reason: '' };
    } else {
      const state = Object.assign({}, elde.state, { tasks: elde.state.tasks.map((x) => (x.id === t.id ? t : x)) });
      govde = { action: 'save', id: k.alan, revision: elde.revision, state, reason: '' };
    }
    const res = istek('POST', '/api/workspace', govde, 'kaydet');
    if (res.status === 409) { cakisma.add(1); continue; }
    if (res.status === 200) {
      const r = res.json();
      if (r.stateDelta) farkiUygula(r.stateDelta);
      else if (r.state) elde.state = { tasks: benimkiler(r.state.tasks) };
      elde.revision = r.revision;
      if (r.version !== undefined) elde.version = r.version;
    }
    break;
  }
  kayitSuresi.add(Date.now() - t0);
}

function isAc(k) {
  const benim = elde.state.tasks.filter((t) => t.assignees.includes(k.email));
  const t = sec(benim);
  if (t) istek('GET', `/api/workspace?id=${k.alan}&task=${t.id}${YENI ? '&detail=1' : ''}`, null, 'is-ac', false);
  return t;
}

function yorum(k, t) {
  if (!t || k.rol === 'viewer') return;
  istek('POST', '/api/workspace', { action: 'comment', id: k.alan, task: t.id, body: 'Kontrol edildi, devam ediyoruz.', requestId: `yuk-${exec.vu.idInTest}-${Date.now()}` }, 'yorum', false);
}

// Sekme açık, kullanıcı bakmıyor: arayüz 20 sn'de bir yeniler
function bosta(k, saniye) {
  for (let s = 0; s < saniye; s += 20) {
    sleep(20);
    yenile(k);
  }
}

export default function () {
  const k = KULLANICILAR[(exec.vu.idInTest - 1) % KULLANICILAR.length];
  const jar = http.cookieJar();
  jar.clear(HEDEF);
  // Giriş (test sunucusu AUTH_MODE=dev: yalnız localhost'ta açılır, üretimde kapalı)
  // Yönlendirme izlenmez: hedef APP_URL'ye (yayımlanan porta) gider; çerez zaten bu yanıtta gelir
  const g = istek('GET', `/auth/dev?email=${encodeURIComponent(k.email)}`, null, 'giris', false, { redirects: 0 });
  check(g, { 'giriş': (r) => r.status === 200 || r.status === 302 });
  istek('GET', '/api/workspace', null, 'alanlar', false);
  elde = null;
  KIM = k.email;
  const snap = anlik(k.alan);
  if (!snap) { sleep(20); return; } // açılmadıysa kullanıcı bir süre sonra yeniden dener
  bekle(3, 8); // ekranı okur

  if (k.tip === 'goruntuleyici') {
    if (Math.random() < 0.5) isAc(k);
    bosta(k, 300 + Math.random() * 300);
    return;
  }
  // Saha: vardiya başı/sonu toplu giriş, 1–3 işi günceller, sonra kısa süre açık bırakır
  // Saha yöneticisi: daha uzun kalır, birkaç işi açar, günceller, bildirim okur
  // Beyaz yaka: gün boyu dağınık; birkaç dakikada bir işlem
  const tur = k.tip === 'saha' ? 1 + Math.floor(Math.random() * 3) : k.tip === 'saha-yoneticisi' ? 3 + Math.floor(Math.random() * 4) : 2 + Math.floor(Math.random() * 3);
  for (let i = 0; i < tur; i++) {
    const t = isAc(k);
    bekle(5, 20); // işi okur
    if (Math.random() < 0.3) { bekle(20, 60); yorum(k, t); } // yorum yazar
    durumDegistir(k);
    if (k.tip === 'saha') bekle(5, 15);
    else bosta(k, k.tip === 'saha-yoneticisi' ? 60 + Math.random() * 120 : 120 + Math.random() * 120);
  }
  bosta(k, k.tip === 'saha' ? 60 + Math.random() * 120 : 120 + Math.random() * 180);
}

// Girişsiz demo ziyaretçisi. Her yineleme yeni bir ziyaretçidir (ayrı tarayıcı, ayrı IP): gerçekte de çoğu ziyaretçi
// bir kez gelir. Aynı yinelemede çerez korunur; alan sınırını yapay olarak doldurmamak için IP başına sınır testte
// yüksek tutulur (DEMO_GUEST_PER_IP) ve her ziyaretçiye ayrı adres verilir (test kabına Caddy olmadan gidilir).
export function ziyaretci() {
  const jar = http.cookieJar();
  jar.clear(HEDEF);
  const ip = `10.${exec.vu.idInTest % 250}.${exec.scenario.iterationInTest % 250}.${1 + (exec.scenario.iterationInTest >> 8) % 250}`;
  const r = http.post(HEDEF + '/demo/misafir', null, { tags: { islem: 'misafir_ac' }, headers: { Origin: __ENV.ORIGIN || HEDEF, 'CF-Connecting-IP': ip }, redirects: 0, timeout: '30s' });
  if (!check(r, { 'misafir alanı açıldı': (x) => x.status === 302 })) {
    hata.add(1, { islem: 'misafir_ac', durum: String(r.status) });
    if (__ENV.AYRINTI) console.warn(`misafir_ac ${r.status} ${String(r.body || '').slice(0, 160)}`);
    return;
  }
  const s = istek('GET', '/api/session', null, 'alanlar');
  if (s.status !== 200) return;
  const alan = s.json().workspaces?.[0]?.id;
  if (!alan) { hata.add(1, { islem: 'misafir_ac', durum: 'alan-yok' }); return; }
  KIM = '';
  if (!anlik(alan)) return;
  bekle(5, 15); // panoya bakar
  for (let i = 0; i < 3; i++) { sleep(20); yenile({ alan }); }
}
