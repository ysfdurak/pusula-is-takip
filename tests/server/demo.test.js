// Ziyaretçi demo alanları (DEMO_MODE=true): kişiye özel örnek alan, yalıtım, kurgusal üye kuralı, süre sonunda silme.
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
const CAN = 'can@gmail.test';
const AYSE_KEY = 'k'.repeat(40);

const running = new Set();
test.after(async () => { for (const close of running) await close(); });

async function start(env = {}, dir = mkdtempSync(join(tmpdir(), 'pusula-demo-'))) {
  const config = loadConfig({ APP_URL: 'http://localhost:0/', AUTH_MODE: 'dev', PUSULA_ADMINS: ADMIN, DATA_DIR: dir, DEMO_MODE: 'true',
    MCP_ENABLED: 'true', MCP_TOKENS: `${AYSE}:${AYSE_KEY}`, ...env });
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
    running.delete(close);
    return new Promise((r) => { server.close(() => { store.close(); r(); }); server.closeAllConnections(); });
  };
  running.add(close);
  const login = (email) => fetch(`${base}/auth/dev?email=${encodeURIComponent(email)}`, { redirect: 'manual' });
  const cookieOf = (r) => r.headers.get('set-cookie').split(';')[0];
  const api = (cookie, body) => fetch(base + '/api/workspace', body
    ? { method: 'POST', headers: { Cookie: cookie, Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : { headers: { Cookie: cookie } });
  return { base, app, store, login, cookieOf, api, dir, close };
}

test('ayarlar: demo varsayılan kapalı; şirket girişiyle birlikte açılamaz', () => {
  const base = { APP_URL: 'http://localhost:8080/', AUTH_MODE: 'dev', PUSULA_ADMINS: ADMIN };
  assert.equal(loadConfig(base).demoMode, false);
  assert.match(loadConfig({ ...base, APP_URL: 'https://p.example/', AUTH_MODE: 'entra', ENTRA_TENANT_ID: 't', ENTRA_CLIENT_ID: 'c', ENTRA_CLIENT_SECRET: 's', DEMO_MODE: 'true' }).errors.join(), /DEMO_MODE/);
});

test('demo: oturumsuz açılış ucu 200 + demo:true (giriş ekranı demoyu anlatır), korumalı API 401', async () => {
  const { base, close } = await start();
  const r = await fetch(base + '/api/session');
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { session: false, demo: true, misafir: true, demoDays: 7, guestHours: 24 });
  assert.equal((await fetch(base + '/api/workspace')).status, 401);
  await close();
});

test('ilk giriş: kendi örnek alanı açılır, karşılama sayfası süreyi söyler; ikinci girişte aynı alan', async () => {
  const { base, login, cookieOf, api } = await start();
  const first = await login(AYSE);
  assert.equal(first.status, 200);
  const html = await first.text();
  assert.match(html, /Demo alanın hazır/);
  assert.match(html, /7 gün sonra silinir/);
  const cookie = cookieOf(first);
  const { workspaces } = await (await api(cookie)).json();
  assert.equal(workspaces.length, 1);
  assert.equal(workspaces[0].role, 'owner');
  assert.match(workspaces[0].name, /^Demo · /);
  const ws = await (await fetch(`${base}/api/workspace?id=${workspaces[0].id}`, { headers: { Cookie: cookie } })).json();
  // Örnek verideki yönetici (Nihat) ziyaretçinin kendisi oldu: işler ona atanmış
  assert.ok(ws.state.tasks.some((t) => t.assignees.includes(AYSE)));
  assert.ok(!JSON.stringify(ws).includes('nihat@example.test'));
  const again = await login(AYSE);
  assert.equal(again.status, 302);
  assert.equal((await (await api(cookieOf(again))).json()).workspaces.length, 1);
});

test('yalıtım: ziyaretçi başkasının ve yöneticinin alanını göremez; yönetici demo alanı almaz', async () => {
  const { login, cookieOf, api, app } = await start();
  const ayse = cookieOf(await login(AYSE));
  const can = cookieOf(await login(CAN));
  const admin = cookieOf(await login(ADMIN));
  const ayseWs = (await (await api(ayse)).json()).workspaces[0].id;
  const canList = (await (await api(can)).json()).workspaces;
  assert.equal(canList.length, 1);
  assert.notEqual(canList[0].id, ayseWs);
  assert.throws(() => app.service.get(CAN, ayseWs), /erişimin yok/);
  const adminList = (await (await api(admin)).json()).workspaces;
  assert.deepEqual(adminList.map((w) => w.name), ['Pusula']);
});

test('demo alanına yalnızca kurgusal kişi eklenir; yeniden başlatmada ziyaretçi yöneticiliğini kaybetmez', async () => {
  const s = await start();
  const ayse = s.cookieOf(await s.login(AYSE));
  const id = (await (await s.api(ayse)).json()).workspaces[0].id;
  const member = (email) => s.api(ayse, { action: 'member', id, email, name: 'X', department: '', role: 'editor', active: true, originalEmail: '' });
  const real = await member('gercek.kisi@gmail.com');
  assert.equal(real.status, 400);
  assert.match((await real.json()).error, /kurgusal/);
  assert.equal((await member('ayse.k@example.test')).status, 200);
  // Sunucu yeniden başlar: PUSULA_ADMINS dışındaki yöneticileri düşüren kural demo alanlarına dokunmaz
  await s.close();
  const again = await start({}, s.dir);
  assert.equal(again.app.service.get(AYSE, '').workspaces[0].role, 'owner');
});

test('Claude da çalışır: ziyaretçinin panosu örnek işlerle dolu', async () => {
  const { base, login } = await start();
  await login(AYSE);
  const client = new Client({ name: 't', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(base + '/mcp'), { requestInit: { headers: { Authorization: `Bearer ${AYSE_KEY}` } } }));
  const board = (await client.callTool({ name: 'panom', arguments: {} })).structuredContent;
  assert.equal(board.kullanici, AYSE);
  assert.ok(board.geciken.length + board.bugun.length + board.buHafta.length > 0);
});

test('süre dolunca alan, verisi ve oturumu silinir; sınır dolunca yeni alan açılmaz', async () => {
  const { login, cookieOf, api, app, store } = await start({ DEMO_MAX_SANDBOXES: '1' });
  const ayse = cookieOf(await login(AYSE));
  const id = (await (await api(ayse)).json()).workspaces[0].id;
  // Yorumlar veritabanında (history tablosu), bellekte değil
  const historyCount = () => store.db.prepare('SELECT COUNT(*) AS n FROM history WHERE ws = ?').get(id).n;
  assert.ok(historyCount() > 0);
  const full = await login(CAN);
  assert.equal(full.status, 503);
  assert.match(await full.text(), /Demo şu an dolu/);

  assert.equal(app.cleanupDemo(Date.now() + 8 * 864e5), 1);
  const data = store.load();
  assert.ok(!data.workspaces.some((w) => w.id === id));
  assert.ok(!data.states[id] && !data.members[id]);
  assert.ok(!['notifications', 'comments', 'activities', 'times'].some((k) => data[k].some((x) => x.workspace === id)));
  assert.equal(historyCount(), 0);
  assert.equal((await api(ayse)).status, 401, 'oturum kapandı');
  // Yeniden giren yeni alan alır
  assert.equal((await login(AYSE)).status, 200);
});

test('güvenlik başlıkları: ana sayfa CSP ile gelir, dış adrese bağlantı ve çerçevelenme kapalı', async () => {
  const { base, login, cookieOf } = await start();
  const cookie = cookieOf(await login(AYSE));
  const r = await fetch(base + '/', { headers: { Cookie: cookie } });
  const csp = r.headers.get('content-security-policy') || '';
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /connect-src 'self'(;|$)/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.match(r.headers.get('permissions-policy') || '', /camera=\(\)/);
});

// ---- Girişsiz (misafir) demo ----
const openGuest = (base, headers = {}) => fetch(base + '/demo/misafir', { method: 'POST', redirect: 'manual', headers: { Origin: base, ...headers } });

test('girişsiz demo: hesap istemeden 24 saatlik alan açılır, doğrudan uygulamaya gider; Claude bağlantısı yok', async () => {
  const { base, store, api, cookieOf } = await start();
  const r = await openGuest(base);
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/');
  const cookie = cookieOf(r);
  assert.match(r.headers.get('set-cookie'), /Max-Age=86400/);
  const s = await (await fetch(base + '/api/session', { headers: { Cookie: cookie } })).json();
  assert.equal(s.session, true);
  assert.equal(s.mcpEnabled, false, 'misafir Claude bağlantısını görmez');
  assert.equal(s.workspaces.length, 1);
  assert.equal(s.workspaces[0].role, 'owner');
  assert.ok(s.guest.expires > Date.now() + 23 * 3600e3 && s.guest.expires <= Date.now() + 24 * 3600e3);
  assert.equal(s.guest.googleDays, 7, 'Google ile açılan alanın ömrü; misafir alanınınki expires (M37)');
  const w = store.load().workspaces.find((x) => x.id === s.workspaces[0].id);
  assert.equal(w.demo.guest, true);
  assert.match(w.demo.owner, /^misafir-[0-9a-f]{18}@misafir\.example\.test$/);
  // Alanın işleri satır olarak yazıldı (yeniden başlatmada kaybolmaz)
  assert.ok(store.db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE ws = ?').get(w.id).n > 0);
  const ws = await (await fetch(`${base}/api/workspace?id=${w.id}`, { headers: { Cookie: cookie } })).json();
  assert.equal(ws.mcpEnabled, false);
  // OAuth izni (Claude bağlama) misafire verilmez: izin ekranı oturumu tanımaz, Google girişine gönderir
  const oauthPage = await fetch(base + '/oauth/baglantilar', { headers: { Cookie: cookie }, redirect: 'manual' });
  assert.equal(oauthPage.status, 403);
  assert.match(await oauthPage.text(), /Google ile gir/);
  // İkinci kez basan zaten oturumluysa yeni alan açılmaz
  assert.equal((await openGuest(base, { Cookie: cookie })).status, 302);
  assert.equal(store.load().workspaces.filter((x) => x.demo?.guest).length, 1);
  void api;
});

test('girişsiz demo: yalnız POST ve yalnız bu siteden; şirket kurulumunda ve DEMO_GUEST=false iken kapalı', async () => {
  const a = await start();
  assert.equal((await fetch(a.base + '/demo/misafir', { redirect: 'manual' })).status, 302, 'GET alan açmaz, ana sayfaya döner');
  assert.equal(a.store.load().workspaces.filter((x) => x.demo).length, 0);
  assert.equal((await openGuest(a.base, { Origin: 'https://kotu.example' })).status, 403);
  assert.equal(a.store.load().workspaces.filter((x) => x.demo).length, 0);
  const b = await start({ DEMO_GUEST: 'false' });
  assert.equal((await openGuest(b.base)).status, 404);
  assert.deepEqual(await (await fetch(b.base + '/api/session')).json(), { session: false, demo: true, misafir: false, demoDays: 7, guestHours: 24 });
  const c = await start({ DEMO_MODE: 'false' });
  assert.equal((await openGuest(c.base)).status, 404);
  // Kurum kurulumu (ayar verilmeden): demo, girişsiz demo, MCP ve ölçüm panelinin okuması kapalı
  const kurum = loadConfig({ APP_URL: 'http://localhost:8080/', AUTH_MODE: 'dev' });
  assert.deepEqual([kurum.demoMode, kurum.demoGuest, kurum.mcpEnabled, kurum.statsReadKey], [false, false, false, '']);
});

test('girişsiz demo: IP başına günlük sınır ve toplam sınır; Google ile girene yer kalır', async () => {
  const { base, login } = await start({ DEMO_GUEST_PER_IP: '2', DEMO_GUEST_MAX: '3', DEMO_MAX_SANDBOXES: '4' });
  // Adres ters vekilin (Caddy) yazdığı X-Forwarded-For'dan okunur; ziyaretçinin kendi yazdığı CF-Connecting-IP sayılmaz
  const ip = (x) => ({ 'X-Forwarded-For': x, 'CF-Connecting-IP': `198.51.100.${Math.floor(Math.random() * 250)}` });
  assert.equal((await openGuest(base, ip('203.0.113.1'))).status, 302);
  assert.equal((await openGuest(base, ip('203.0.113.1'))).status, 302);
  const limited = await openGuest(base, ip('203.0.113.1'));
  assert.equal(limited.status, 429);
  assert.match(await limited.text(), /Google ile gir/);
  assert.equal((await openGuest(base, ip('203.0.113.2'))).status, 302);
  const full = await openGuest(base, ip('203.0.113.3'));
  assert.equal(full.status, 503, 'misafir üst sınırı (3) doldu');
  assert.equal((await login(AYSE)).status, 200, 'Google ile giren yine alan alır');
});

test('girişsiz demo: alan süresi dolunca silinir; Google alanına dokunulmaz; misafir adresi üye eklenemez', async () => {
  const { base, store, app, login, cookieOf, api } = await start();
  const g = await openGuest(base);
  const gCookie = cookieOf(g);
  const ayse = cookieOf(await login(AYSE));
  const ayseWs = (await (await api(ayse)).json()).workspaces[0].id;
  const guestEmail = store.load().workspaces.find((w) => w.demo?.guest).demo.owner;
  // Misafirin adresi başka bir demo alanına üye olarak eklenemez
  const add = await api(ayse, { action: 'member', id: ayseWs, email: guestEmail, name: 'X', role: 'member' });
  assert.equal(add.status, 400);
  const tasksBefore = store.db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE ws = ?').get(ayseWs).n;
  assert.equal(app.cleanupDemo(Date.now() + 25 * 3600e3), 1, 'yalnız misafir alanı (24 saat) silinir');
  assert.equal(store.load().workspaces.filter((w) => w.demo?.guest).length, 0);
  assert.equal((await api(gCookie)).status, 401, 'misafir oturumu kapandı');
  assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE ws = ?').get(ayseWs).n, tasksBefore, 'Google alanı yerinde');
  // Silinen alan yeniden açılışta geri gelmez (belgeler de silindi)
  const names = store.db.prepare("SELECT name FROM documents WHERE name LIKE '%:%'").all().map((r) => r.name);
  assert.ok(names.every((n) => n.endsWith(':' + ayseWs) || !n.includes(':') || !/^(members|states|policies|revisions|notifications|times|files):/.test(n) || names.filter((m) => m === n).length === 1));
  const ids = new Set(store.load().workspaces.map((w) => w.id));
  assert.ok(names.filter((n) => /^(members|states|policies|revisions):/.test(n)).every((n) => ids.has(n.split(':')[1])));
});

test('demo alanı açmak yalnız o alanı yazar: başka alanların iş satırlarına dokunmaz', async () => {
  const { base, store, login } = await start();
  await login(AYSE);
  const before = store.db.prepare('SELECT rowid, ws, id FROM tasks ORDER BY rowid').all();
  await openGuest(base);
  const after = store.db.prepare('SELECT rowid, ws, id FROM tasks ORDER BY rowid').all();
  // Eski satırlar aynı rowid ile yerinde (tam yazım silip yeniden ekleseydi rowid değişirdi)
  for (const row of before) assert.ok(after.some((x) => x.rowid === row.rowid && x.ws === row.ws && x.id === row.id));
  assert.ok(after.length > before.length);
});

test('portföy demosu: süresi dolmuş kapanmış işler alan açılırken arşivde; ilk kayıt sayıları değiştirmez (M7)', async () => {
  // Önceden Arşiv açılışta "0 iş" diyordu; ilk kayıt 22 işi taşıyınca toplamlar 108 → 86 düşüyordu.
  const { login, cookieOf, api, app } = await start({ DEMO_DATASET: 'portfoy' });
  const cookie = cookieOf(await login(AYSE));
  const id = (await (await api(cookie)).json()).workspaces[0].id;
  const first = app.service.get(AYSE, id);
  const archived = app.service.get(AYSE, id, '', '', { archive: {} }).archive;
  const cutoff = Date.now() - 30 * 864e5;
  // Demo tarihleri artık açılış gününe göre (M13): süresi dolmuş iş olmayabilir; olan varsa panoda kalmamalı.
  // Arşiv kancasının açılışta çağrıldığı ayrıca denetlenir (portfoy.test.js).
  for (const t of first.state.tasks) {
    if (['done', 'cancelled'].includes(t.status)) assert.ok(Date.parse(t.closedAt || t.completedAt) >= cutoff, `${t.id} süresi dolduğu hâlde panoda`);
  }
  const r = await api(cookie, { action: 'patch', id, revision: first.revision, since: first.revision, v: first.version, reason: '',
    patch: { tasks: [{ id: 'yeni-is', base: null, next: { id: 'yeni-is', project: '', title: 'Birinci iş', status: 'todo' } }], sections: {} } });
  assert.equal(r.status, 200, await r.clone().text());
  assert.deepEqual((await r.json()).stateDelta.removed, [], 'ilk kayıt işleri arşive taşımamalı');
  assert.equal(app.service.get(AYSE, id).state.tasks.length, first.state.tasks.length + 1);
  assert.equal(app.service.get(AYSE, id, '', '', { archive: {} }).archive.total, archived.total);
});

// Çok gözlü tarama M2 (15 Aralık 2026): APP_URL localhost iken 127.0.0.1 ile açılan girişte "Örnek veriyle dene"
// 403 "Demo isteği başka bir siteden geldi." veriyordu; sayfa kanonik adrese yönlendirilmeli, ret sayfası doğru adresi vermeli.
test('girişsiz demo: başka yerel adla (127.0.0.1) açılan sayfa APP_URL adresine yönlenir; ret sayfası doğru adresi verir (M2)', async () => {
  const { base, close } = await start();
  const alias = base.replace('localhost', '127.0.0.1');
  const r = await fetch(alias + '/?lang=tr', { redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), base + '/?lang=tr');
  assert.equal((await fetch(base + '/', { redirect: 'manual' })).status, 200, 'kanonik adres yönlenmez');
  const denied = await fetch(alias + '/demo/misafir', { method: 'POST', redirect: 'manual', headers: { Origin: alias } });
  assert.equal(denied.status, 403);
  assert.ok((await denied.text()).includes(`href="${base}/"`));
  await close();
});

// Karar (15 Aralık 2026, M14): girişsiz misafir her zaman kurgusal depo ekibini görür; portföy verisi yalnız Google ile girende.
test('DEMO_DATASET=portfoy iken misafir kurgusal depo ekibini kendi dilinde görür; portföy ayrı kalır', async () => {
  const { base, api, app, cookieOf, close } = await start({ DEMO_DATASET: 'portfoy' });
  for (const [lang, title] of [['tr', 'Sabah sevkiyat kontrolü'], ['en', 'Morning shipping check']]) {
    const cookie = cookieOf(await openGuest(base, { Cookie: 'pusula_dil=' + lang }));
    const space = (await (await api(cookie)).json()).workspaces[0];
    const titles = app.service.get(space.demo.owner, space.id).state.tasks.map((t) => t.title);
    assert.ok(titles.includes(title), `${lang}: ${titles.join(', ')}`);
    assert.ok(!space.name.includes('Portföy'));
    const page = await (await fetch(`${base}/api/workspace?id=${space.id}&history=comments`, { headers: { Cookie: cookie } })).json();
    assert.equal(page.history.items.length, 1, 'yorumlar sunucudan da dışa aktarılır');
  }
  await close();
});

test('girişsiz demo: aynı IPv6 bağlantısı adres değiştirerek günlük sınırı aşamaz (DIY-02)', async () => {
  const { base } = await start({ DEMO_GUEST_PER_IP: '1' });
  const ip = (x) => ({ 'X-Forwarded-For': x });
  assert.equal((await openGuest(base, ip('2a02:1:2:3::1'))).status, 302);
  assert.equal((await openGuest(base, ip('2a02:1:2:3:ffff::99'))).status, 429, 'aynı /64 bloğu tek bağlantı sayılır');
  assert.equal((await openGuest(base, ip('2a02:1:2:4::1'))).status, 302, 'başka bağlantı etkilenmez');
});
