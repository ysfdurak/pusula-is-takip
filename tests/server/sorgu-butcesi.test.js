// Sorgu bütçesi: k6 yük senaryosunun (tools/yuk-testi/senaryo.js) çağırdığı uçların SQL sayısı veriden bağımsızdır ve
// tests/server/sorgu-butcesi.json'daki bütçeyi aşmaz. Şablon: ysfdurak.com/sablonlar/sorgu-butcesi (kopya: sorgu-butcesi.mjs).
//
// Neden (25 Aralık 2026): Zimmet'te satır başına sorgu PR testlerinden geçip gece 1000 kullanıcıda p95'i 11 → 433 ms yaptı.
// Sorgu sayısı gürültüsüzdür ve PR'da sayılabilir. Veri yük testinin kendi tohumuyla (tools/yuk-testi/tohum.mjs) iki
// büyüklükte üretilir: 3 ve 15 günlük geçmiş (aynı kişiler, aynı alanlar; iş, yorum ve etkinlik 5 katı). Sayı büyürse ya da
// bütçeyi aşarsa kırmızı. Bütçeyi güncellemek: SORGU_BUTCESI_YAZ=1 node --test tests/server/sorgu-butcesi.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../../server/config.js';
import { openStore } from '../../server/store.js';
import { createApp } from '../../server/app.js';
import { sorguSayaci, nodeSqliteSay, butceDenetle, butceOku } from './sorgu-butcesi.mjs';

const HTML = Buffer.from('<!doctype html><title>Pusula</title><div id="root"></div>');
const TOHUM = new URL('../../tools/yuk-testi/tohum.mjs', import.meta.url).pathname;

async function kur(buyuk, acik) {
  const dir = join(mkdtempSync(join(tmpdir(), 'pusula-sorgu-')), 'veri');
  execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', TOHUM, dir, '60', buyuk ? '15' : '3', '4'], { stdio: 'ignore' });
  const kullanicilar = JSON.parse(readFileSync(join(dir, 'kullanicilar.json'), 'utf8'));
  const config = loadConfig({ APP_URL: 'http://localhost:8080/', AUTH_MODE: 'dev', NODE_ENV: 'development', DATA_DIR: dir, DEMO_MODE: 'true', DEMO_GUEST_MAX: '50', DEMO_GUEST_PER_IP: '50' });
  assert.deepEqual(config.errors, []);
  const store = openStore(config.dbFile);
  const app = createApp({ config, store, auth: null, html: HTML, log: () => {} });
  const server = createServer(app.handle);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  acik.push(() => new Promise((r) => { server.close(r); server.closeAllConnections(); store.close(); }));
  const kok = `http://127.0.0.1:${server.address().port}`;
  const cerez = new Map();
  const iste = async (yol, govde, { yonlendirme = false } = {}) => {
    const r = await fetch(kok + yol, { method: govde === undefined ? 'GET' : 'POST', redirect: 'manual', headers: { origin: 'http://localhost:8080', ...(govde !== undefined && govde !== null ? { 'content-type': 'application/json' } : {}), ...(cerez.size ? { cookie: [...cerez].map((x) => x.join('=')).join('; ') } : {}) }, body: govde ? JSON.stringify(govde) : undefined });
    for (const c of r.headers.getSetCookie()) { const [kv] = c.split(';'); const i = kv.indexOf('='); cerez.set(kv.slice(0, i), kv.slice(i + 1)); }
    const metin = await r.text();
    assert.ok(r.status < 300 || (yonlendirme && r.status < 400), `${yol}: ${r.status} ${metin.slice(0, 200)}`);
    try { return JSON.parse(metin); } catch { return metin; }
  };
  // İlk saha yöneticisi: k6'daki gibi alanını açar, işleri günceller ve yorum yazar
  const k = kullanicilar.find((x) => x.tip === 'saha-yoneticisi') ?? kullanicilar[0];
  await iste(`/auth/dev?email=${encodeURIComponent(k.email)}`, undefined, { yonlendirme: true });
  const anlik = await iste(`/api/workspace?id=${k.alan}`);
  const t = anlik.state.tasks.find((x) => x.status !== 'done') ?? anlik.state.tasks[0];
  const misafir = async () => {
    const r = await fetch(kok + '/demo/misafir', { method: 'POST', redirect: 'manual', headers: { origin: 'http://localhost:8080' } });
    assert.equal(r.status, 302, `/demo/misafir: ${r.status} ${(await r.text()).slice(0, 200)}`);
  };
  return { iste, k, anlik, t, misafir };
}

const UCLAR = {
  'GET /api/workspace (alanlar)': (o) => o.iste('/api/workspace'),
  'GET /api/workspace?id (açılış)': (o) => o.iste(`/api/workspace?id=${o.k.alan}`),
  'GET /api/workspace?since (yenileme)': (o) => o.iste(`/api/workspace?id=${o.k.alan}&since=${o.anlik.revision}&v=${o.anlik.version}`),
  'GET /api/workspace?task (iş aç)': (o) => o.iste(`/api/workspace?id=${o.k.alan}&task=${o.t.id}&detail=1`),
  'POST /api/workspace comment': (o) => o.iste('/api/workspace', { action: 'comment', id: o.k.alan, task: o.t.id, body: 'Kontrol edildi, devam ediyoruz.', requestId: `sorgu-${Date.now()}` }),
  'POST /api/workspace patch': async (o) => {
    const a = await o.iste(`/api/workspace?id=${o.k.alan}`);
    const once = a.state.tasks.find((x) => x.id === o.t.id);
    const next = { ...once, status: once.status === 'doing' ? 'todo' : 'doing' };
    return o.iste('/api/workspace', { action: 'patch', id: o.k.alan, revision: a.revision, since: a.revision, v: a.version, patch: { tasks: [{ id: once.id, base: once, next }], sections: {} }, reason: '' });
  },
  'GET /api/session': (o) => o.iste('/api/session'),
  // Girişsiz demo ziyaretçisi (k6 ziyaretci senaryosu): örnek alanı açar
  'POST /demo/misafir': (o) => o.misafir(),
};

test('k6 senaryosunun uçları: sorgu sayısı veriyle büyümez ve bütçede kalır', async (t) => {
  const sayac = sorguSayaci();
  await nodeSqliteSay(sayac);
  t.after(() => sayac.kaldir());
  const acik = [];
  t.after(() => Promise.all(acik.map((k) => k())));
  const { olcum, hatalar } = await butceDenetle({ sayac, uclar: UCLAR, butce: butceOku(new URL('./sorgu-butcesi.json', import.meta.url)), kur: (buyuk) => kur(buyuk, acik) });
  assert.equal(olcum.length, Object.keys(UCLAR).length);
  assert.deepEqual(hatalar, []);
});
