// Kullanım ölçümü ve geri bildirim: yalnızca demo ziyaretçileri, takma kimlik, içerik yok; yönetici özeti; Claude kanalı.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { loadConfig } from '../../server/config.js';
import { openStore } from '../../server/store.js';
import { createApp } from '../../server/app.js';

const ADMIN = 'yusuf@sirket.test';
const AYSE = 'ayse@gmail.test';
const KEYS = { [ADMIN]: 'a'.repeat(40), [AYSE]: 'k'.repeat(40) };

const running = new Set();
test.after(async () => { for (const close of running) await close(); });

async function start(env = {}) {
  const config = loadConfig({ APP_URL: 'http://localhost:0/', AUTH_MODE: 'dev', PUSULA_ADMINS: ADMIN, DATA_DIR: mkdtempSync(join(tmpdir(), 'pusula-an-')), DEMO_MODE: 'true',
    MCP_ENABLED: 'true', MCP_TOKENS: Object.entries(KEYS).map(([e, k]) => `${e}:${k}`).join(','), ...env });
  assert.deepEqual(config.errors, []);
  const store = openStore(config.dbFile);
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://localhost:${server.address().port}`;
  config.appUrl = base + '/';
  const app = createApp({ config, store, auth: null, html: Buffer.from('<!doctype html>'), log: () => {} });
  server.on('request', app.handle);
  let closed = false;
  const close = () => {
    if (closed) return Promise.resolve();
    closed = true;
    return new Promise((r) => { server.close(() => { store.close(); r(); }); server.closeAllConnections(); });
  };
  running.add(close);
  const login = async (email) => (await fetch(`${base}/auth/dev?email=${encodeURIComponent(email)}`, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
  const post = (cookie, path, body, origin = base) => fetch(base + path, { method: 'POST', headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const events = () => store.db.prepare('SELECT visitor, event, channel FROM analytics_events ORDER BY id').all();
  const mcp = async (email) => {
    const client = new Client({ name: 't', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(base + '/mcp'), { requestInit: { headers: { Authorization: `Bearer ${KEYS[email]}` } } }));
    return client;
  };
  return { base, app, store, login, post, events, mcp };
}

test('yalnızca demo ziyaretçisi ölçülür; e-posta ve içerik yazılmaz; şirket kurulumunda hiç olay yok', async () => {
  const s = await start();
  const ayse = await s.login(AYSE);
  await s.login(ADMIN);
  const ws = s.app.service.get(AYSE, '').workspaces[0].id;
  // Arayüz: bir iş aç
  const snap = s.app.service.get(AYSE, ws);
  const next = structuredClone(snap.state);
  next.tasks.push({ id: 'gizli-is', title: 'Çok gizli müşteri adı', status: 'todo', assignees: [AYSE] });
  assert.equal((await s.post(ayse, '/api/workspace', { action: 'save', id: ws, revision: snap.revision, state: next, reason: '' })).status, 200);
  assert.equal((await s.post(ayse, '/api/event', { name: 'ekran:team' })).status, 200);

  const rows = s.events();
  assert.deepEqual(rows.map((r) => r.event), ['oturum:demo_acildi', 'oturum:giris', 'is:created', 'ekran:team']);
  assert.equal(new Set(rows.map((r) => r.visitor)).size, 1, 'yönetici ölçülmedi');
  const dump = JSON.stringify(s.store.db.prepare('SELECT * FROM analytics_events').all());
  assert.ok(!dump.includes(AYSE) && !dump.includes('gizli'), 'e-posta ve iş adı yok');

  // Şirket kurulumu (demo kapalı): kimse ölçülmez
  const company = await start({ DEMO_MODE: 'false' });
  await company.login(ADMIN);
  assert.equal((await company.post(await company.login(ADMIN), '/api/event', { name: 'ekran:team' })).status, 200);
  assert.equal(company.events().length, 0);
});

test('otomatik tarayıcıyla (Claude testleri, başsız Chrome) açılan demo ölçülmez; normal ziyaretçi ölçülür', async () => {
  const s = await start();
  const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/140.0.0.0 Safari/537.36';
  const r = await fetch(`${s.base}/auth/dev?email=${encodeURIComponent('bot@ornek.test')}`, { redirect: 'manual', headers: { 'User-Agent': UA } });
  const bot = r.headers.get('set-cookie').split(';')[0];
  const ev = await fetch(s.base + '/api/event', { method: 'POST', headers: { Cookie: bot, Origin: s.base, 'Content-Type': 'application/json', 'User-Agent': UA }, body: JSON.stringify({ name: 'ekran:team' }) });
  assert.deepEqual(await ev.json(), { tracked: false });
  // Aynı hesap sonra normal tarayıcı kimliğiyle gelse de (ya da Claude bağlantısından) ölçülmez.
  assert.equal((await s.post(bot, '/api/event', { name: 'ekran:tasks' })).status, 200);
  assert.equal(s.events().length, 0, 'otomatik demo hiç yazılmadı');
  await s.login(AYSE);
  assert.deepEqual(s.events().map((x) => x.event), ['oturum:demo_acildi', 'oturum:giris']);
});

test('ortak "olcum_kapali" çerezi olan tarayıcı (site sahibinin ?olcum=kapat ayarı) ölçülmez', async () => {
  const s = await start();
  const r = await fetch(`${s.base}/auth/dev?email=${encodeURIComponent('sahip@ornek.test')}`, { redirect: 'manual', headers: { Cookie: 'olcum_kapali=1' } });
  assert.ok(r.headers.get('set-cookie'));
  assert.equal(s.events().length, 0);
});

test('olay uç noktası: bilinmeyen ad ve başka siteden istek reddedilir', async () => {
  const s = await start();
  const ayse = await s.login(AYSE);
  assert.equal((await s.post(ayse, '/api/event', { name: '<script>' })).status, 400);
  assert.equal((await s.post(ayse, '/api/event', { name: 'is:created' })).status, 400, 'iş olayları sunucuda üretilir, arayüz uyduramaz');
  assert.equal((await s.post(ayse, '/api/event', { name: 'ekran:team' }, 'https://kotu.example')).status, 403);
  assert.equal((await fetch(s.base + '/api/event', { method: 'POST', body: '{}' })).status, 401);
});

test('geri bildirim: puan ve metin kuralları; e-posta yalnızca izinle; herkes gönderebilir', async () => {
  const s = await start();
  const ayse = await s.login(AYSE);
  const admin = await s.login(ADMIN);
  assert.equal((await s.post(ayse, '/api/feedback', {})).status, 400);
  assert.equal((await s.post(ayse, '/api/feedback', { rating: 9 })).status, 400);
  assert.equal((await s.post(ayse, '/api/feedback', { rating: 4, message: 'Kanban çok iyi', screen: 'tasks' })).status, 200);
  assert.equal((await s.post(ayse, '/api/feedback', { message: 'Mobilde menü zor', contact: true })).status, 200);
  assert.equal((await s.post(admin, '/api/feedback', { rating: 5 })).status, 200);
  const rows = s.store.db.prepare('SELECT email, rating, message FROM feedback ORDER BY id').all();
  assert.deepEqual(rows.map((r) => r.email), [null, AYSE, null]);
  const summary = s.app.analytics.summary();
  assert.equal(summary.geriBildirim.adet, 3);
  assert.equal(summary.geriBildirim.ortalamaPuan, 4.5);
});

test('misafir geri bildirimi: teknik adres kaydedilmez, cevap için gerçek adres istenir; eski kayıttaki teknik adres gösterilmez', async () => {
  const s = await start();
  const r = await fetch(s.base + '/demo/misafir', { method: 'POST', headers: { Origin: s.base }, redirect: 'manual' });
  const misafir = r.headers.get('set-cookie').split(';')[0];
  for (const contactEmail of [undefined, '', 'bozuk', 'misafir-1@misafir.example.test', 'a@b.co\nBcc: x@y.z']) {
    const x = await s.post(misafir, '/api/feedback', { message: 'x', contact: true, contactEmail });
    assert.equal(x.status, 400, String(contactEmail));
    assert.match((await x.json()).error, /geçerli bir e-posta/);
  }
  assert.equal((await s.post(misafir, '/api/feedback', { message: 'bir', contact: true, contactEmail: ' gercek@ornek.test ' })).status, 200);
  assert.equal((await s.post(misafir, '/api/feedback', { message: 'iki', contactEmail: 'izinsiz@ornek.test' })).status, 200);
  // Hesabı olan kişide adres hesaptan gelir; istekle başkasının adresi yazılamaz
  assert.equal((await s.post(await s.login(AYSE), '/api/feedback', { message: 'uc', contact: true, contactEmail: 'baskasi@ornek.test' })).status, 200);
  assert.deepEqual(s.store.db.prepare('SELECT email FROM feedback ORDER BY id').all().map((f) => f.email), ['gercek@ornek.test', null, AYSE]);
  s.store.db.prepare("UPDATE feedback SET email = 'misafir-abc@misafir.example.test' WHERE id = 1").run();
  assert.ok(!JSON.stringify(s.app.analytics.summary()).includes('misafir.example.test'));
});

test('yeni geri bildirim haberi: yalnız puan/ekran/kanal gider; ayar yoksa istek yok; servis kapalıysa görüş yine kaydedilir', async () => {
  const gelen = [];
  const olcum = createServer(async (req, res) => {
    let g = '';
    for await (const p of req) g += p;
    gelen.push({ yetki: req.headers.authorization, govde: JSON.parse(g) });
    res.end('{}');
  });
  await new Promise((r) => olcum.listen(0, '127.0.0.1', r));
  const ayar = { ISTATISTIK_OKUMA_ANAHTARI: 'o'.repeat(64), GERI_BILDIRIM_HABER_URL: `http://127.0.0.1:${olcum.address().port}/ic/geri-bildirim-haberi` };
  const bekle = async (n) => { for (let i = 0; i < 100 && gelen.length < n; i++) await new Promise((r) => setTimeout(r, 20)); };
  try {
    const s = await start(ayar);
    const ayse = await s.login(AYSE);
    await s.post(ayse, '/api/feedback', { rating: 4, message: 'gizli metin', screen: 'archive', contact: true });
    await bekle(1);
    assert.deepEqual(gelen, [{ yetki: 'Bearer ' + 'o'.repeat(64), govde: { p: 'pusula', r: 4, s: 'archive', k: 'web', c: true } }]);
    await (await s.mcp(AYSE)).callTool({ name: 'geri_bildirim_gonder', arguments: { metin: 'Claude içinden' } });
    await bekle(2);
    assert.deepEqual(gelen[1].govde, { p: 'pusula', r: null, s: 'claude', k: 'claude', c: false });
    const ayarsiz = await start({ ISTATISTIK_OKUMA_ANAHTARI: 'o'.repeat(64) });
    await ayarsiz.post(await ayarsiz.login(AYSE), '/api/feedback', { message: 'sessiz' });
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(gelen.length, 2);
  } finally {
    olcum.closeAllConnections();
    await new Promise((r) => olcum.close(r));
  }
  const kapali = await start(ayar);
  assert.equal((await kapali.post(await kapali.login(AYSE), '/api/feedback', { message: 'servis kapalı' })).status, 200);
  assert.equal(kapali.app.analytics.summary().geriBildirim.adet, 1);
});

test('Claude kanalı: araç kullanımı ölçülür, geri bildirim Claude\'dan da gelir; istatistik aracı yalnızca yöneticide', async () => {
  const s = await start();
  await s.login(AYSE);
  const ayse = await s.mcp(AYSE);
  await ayse.callTool({ name: 'panom', arguments: {} });
  await ayse.callTool({ name: 'geri_bildirim_gonder', arguments: { metin: 'Claude içinden pano harika', puan: 5 } });
  assert.ok(!(await ayse.listTools()).tools.some((t) => t.name === 'kullanim_istatistikleri'));
  const claudeEvents = s.events().filter((r) => r.channel === 'claude').map((r) => r.event);
  assert.ok(claudeEvents.includes('claude:geri_bildirim_gonder') && claudeEvents.includes('is:geri_bildirim'));

  const admin = await s.mcp(ADMIN);
  const stats = JSON.parse((await admin.callTool({ name: 'kullanim_istatistikleri', arguments: {} })).content[0].text);
  assert.equal(stats.ziyaretci, 1);
  assert.equal(stats.claudeKullanan, 1);
  assert.equal(stats.geriBildirim.son[0].kanal, 'claude');
});

test('yönetici sayfası: yalnızca PUSULA_ADMINS; geri bildirim metni HTML olarak çalışmaz; demo silinince sayılar kalır', async () => {
  const s = await start();
  const ayse = await s.login(AYSE);
  await s.post(ayse, '/api/feedback', { message: '<img src=x onerror=alert(1)>' });
  assert.equal((await fetch(s.base + '/yonetim/istatistik', { headers: { Cookie: ayse } })).status, 403);
  const admin = await s.login(ADMIN);
  const res = await fetch(s.base + '/yonetim/istatistik', { headers: { Cookie: admin } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy'), /default-src 'none'/);
  const html = await res.text();
  assert.match(html, /Demo kullanımı/);
  assert.ok(!html.includes('<img src=x') && html.includes('&lt;img src=x'));
  // Demo alanı silinir; takma kimlikli olaylar kalır
  s.app.cleanupDemo(Date.now() + 8 * 864e5);
  const json = await (await fetch(s.base + '/yonetim/istatistik.json', { headers: { Cookie: admin } })).json();
  assert.equal(json.ziyaretci, 1);
  assert.equal(json.yeniDemoAlani, 1);
});

test('ortak ölçüm paneli için iç özet: anahtarsız kapalı, yanlış anahtar 404, iletişim e-postası gitmez', async () => {
  const kapali = await start();
  assert.equal((await fetch(kapali.base + '/ic/istatistik.json', { headers: { Authorization: 'Bearer ' + 'x'.repeat(40) } })).status, 404);
  const ANAHTAR = 'o'.repeat(64);
  const s = await start({ ISTATISTIK_OKUMA_ANAHTARI: ANAHTAR });
  const ayse = await s.login(AYSE);
  await s.post(ayse, '/api/feedback', { message: 'iyi', rating: 5, contact: true });
  assert.equal((await fetch(s.base + '/ic/istatistik.json')).status, 404);
  assert.equal((await fetch(s.base + '/ic/istatistik.json', { headers: { Authorization: 'Bearer ' + 'y'.repeat(64) } })).status, 404);
  const r = await fetch(s.base + '/ic/istatistik.json?gun=7', { headers: { Authorization: 'Bearer ' + ANAHTAR } });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.donem.gun, 7);
  assert.equal(j.ziyaretci, 1);
  assert.equal(j.geriBildirim.son[0].metin, 'iyi');
  assert.ok(!JSON.stringify(j).includes(AYSE), 'e-posta özete girmez');
});
