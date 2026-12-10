// MCP bağlantısının kapsamı (Aralık 2026): izin ekranında seçilen çalışma alanları ve "yalnız okuma".
// Gerçek HTTP sunucusu + SQLite + resmi MCP istemcisi; izin akışı tarayıcının yapacağı gibi (form) yürütülür.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { loadConfig } from '../../server/config.js';
import { openStore } from '../../server/store.js';
import { createApp } from '../../server/app.js';
import { OUT_OF_SCOPE, READ_ONLY, WRITE_TOOL_NAMES, MCP_TOOL_KINDS, scopedService } from '../../server/mcp.js';
import { grantScope, FULL_SCOPE } from '../../server/oauth.js';

const ADMIN = 'deniz@sirket.test';
const ADMIN_KEY = 'a'.repeat(40);
const CALLBACK = 'http://localhost:9999/callback';
const sha = (v) => createHash('sha256').update(String(v)).digest('base64url');

const running = new Set();
test.after(async () => { for (const close of running) await close(); });

/** `before(dataDir)`: sunucu açılmadan önce veritabanına dokunmak için (eski şema göçü testi). */
async function start({ before } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'pusula-kapsam-'));
  const config = loadConfig({ APP_URL: 'http://localhost:0/', AUTH_MODE: 'dev', PUSULA_ADMINS: ADMIN, DATA_DIR: dataDir, MCP_ENABLED: 'true', MCP_TOKENS: `${ADMIN}:${ADMIN_KEY}` });
  assert.deepEqual(config.errors, []);
  if (before) before(config.dbFile);
  const store = openStore(config.dbFile);
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://localhost:${server.address().port}`;
  config.appUrl = base + '/';
  const app = createApp({ config, store, auth: null, html: Buffer.from('<!doctype html>'), log: () => {} });
  server.on('request', app.handle);
  const close = () => new Promise((r) => { server.close(() => { store.close(); r(); }); server.closeAllConnections(); });
  running.add(close);
  const login = async (email) => (await fetch(`${base}/auth/dev?email=${encodeURIComponent(email)}`, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
  // İki çalışma alanı daha: Kuzey (kapsama alınacak) ve Güney (kapsam dışı kalacak); Güney'de bir iş.
  const kuzey = app.service.post(ADMIN, { action: 'create', name: 'Kuzey Depo' }).id;
  const guney = app.service.post(ADMIN, { action: 'create', name: 'Güney Depo' }).id;
  const full = await connect(base, ADMIN_KEY);
  const gizli = parse(await full.callTool({ name: 'is_olustur', arguments: { calismaAlani: guney, baslik: 'Güney gizli sayım' } }));
  await full.close();
  return { base, app, store, login, kuzey, guney, gizliIs: gizli.id };
}

async function connect(base, token) {
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(base + '/mcp'), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  return client;
}
const parse = (result) => JSON.parse(result.content[0].text);
const text = (result) => result.content[0].text;

/**
 * Tarayıcıdaki izin akışı: istemci kaydı → izin ekranı → form (seçilen alanlar, yalnız okuma) → kod → anahtar.
 * `fields(html)` formda gönderilecek ek alanları döndürür; verilmezse ekrandaki varsayılanlar (hepsi işaretli) gönderilir.
 */
async function grant(s, { fields = null, cookie } = {}) {
  cookie ||= await s.login(ADMIN);
  const reg = await (await fetch(s.base + '/oauth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude (test)', redirect_uris: [CALLBACK] }) })).json();
  const verifier = randomBytes(40).toString('base64url');
  const authUrl = `${s.base}/oauth/authorize?` + new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: CALLBACK, code_challenge: sha(verifier), code_challenge_method: 'S256' });
  const html = await (await fetch(authUrl, { headers: { Cookie: cookie } })).text();
  const id = html.match(/name="id" value="([^"]+)"/)[1];
  const defaults = Object.fromEntries([...html.matchAll(/<input type="(?:checkbox|hidden)" name="([^"]+)" value="([^"]+)"([^>]*)>/g)].filter((m) => m[1] !== 'id' && (!/type="checkbox"/.test(m[0]) || / checked/.test(m[3]))).map((m) => [m[1], m[2]]));
  // fields === 'eski': güncellemeden önce açılmış izin ekranının formu (yalnız id ve karar)
  const body = { id, decision: 'allow', ...(fields === 'eski' ? {} : fields ? { kapsam_formu: '1', ...fields(html) } : defaults) };
  const r = await fetch(s.base + '/oauth/authorize', { method: 'POST', redirect: 'manual', headers: { Cookie: cookie, Origin: s.base, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
  if (r.status !== 302) return { status: r.status, html: await r.text() };
  const code = new URL(r.headers.get('location')).searchParams.get('code');
  const tokens = await (await fetch(s.base + '/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: reg.client_id, redirect_uri: CALLBACK, code_verifier: verifier }) })).json();
  return { ...tokens, client_id: reg.client_id, consentHtml: html, cookie };
}

const refresh = async (s, t) => (await fetch(s.base + '/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: t.client_id }) })).json();

/** Ham JSON-RPC araç çağrısı (dil seçimini ve istemci kütüphanesinden bağımsız yanıtı görmek için). */
const rawCall = async (s, token, name, args) => (await fetch(s.base + '/mcp', { method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: args } }) })).json();

test('izin ekranı: üye olunan alanlar hepsi işaretli listelenir, yalnız okuma kapalı gelir; hiç alan seçilmezse yeniden sorulur', async () => {
  const s = await start();
  const cookie = await s.login(ADMIN);
  const t = await grant(s, { cookie });
  assert.match(t.consentHtml, /Hangi çalışma alanları\?/);
  for (const [id, name] of [[s.kuzey, 'Kuzey Depo'], [s.guney, 'Güney Depo']]) {
    assert.match(t.consentHtml, new RegExp(`name="alan:${id}" value="1" checked><span>${name}</span>`));
  }
  assert.match(t.consentHtml, /name="yalniz_okuma" value="1">/, 'yalnız okuma varsayılan kapalı');
  // Varsayılanla (hepsi işaretli) verilen izin: kapsam kaydı "bütün alanlar, okuma + yazma"
  const row = s.store.db.prepare('SELECT workspaces, read_only FROM oauth_grants').get();
  assert.deepEqual(grantScope(row), FULL_SCOPE);

  // Hiç alan seçilmezse: hata ile aynı form yeniden çizilir (istek tüketilmez), seçim düzeltilince izin verilir.
  const bad = await grant(s, { cookie, fields: () => ({ yalniz_okuma: '1' }) });
  assert.equal(bad.status, 400);
  assert.match(bad.html, /En az bir çalışma alanı seç\./);
  assert.match(bad.html, /name="yalniz_okuma" value="1" checked>/, 'kullanıcının seçimi korunur');
  const id = bad.html.match(/name="id" value="([^"]+)"/)[1];
  const again = await fetch(s.base + '/oauth/authorize', { method: 'POST', redirect: 'manual', headers: { Cookie: cookie, Origin: s.base, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ id, decision: 'allow', kapsam_formu: '1', ['alan:' + s.kuzey]: '1' }) });
  assert.equal(again.status, 302);
  assert.ok(new URL(again.headers.get('location')).searchParams.get('code'));

  // Başka birinin alanı formla eklenemez: kullanıcının üye olmadığı kimlik yok sayılır.
  const forged = await grant(s, { cookie, fields: () => ({ ['alan:' + s.kuzey]: '1', 'alan:baskasinin-alani': '1' }) });
  const forgedRow = s.store.db.prepare('SELECT workspaces FROM oauth_grants WHERE grant_id = (SELECT grant_id FROM oauth_tokens WHERE hash = ?)').get(sha(forged.access_token));
  assert.deepEqual(JSON.parse(forgedRow.workspaces), [s.kuzey]);

  // İngilizce izin ekranı: yeni metinler çevrilir
  const enUrl = `${s.base}/oauth/authorize?lang=en&` + new URLSearchParams({ response_type: 'code', client_id: t.client_id, redirect_uri: CALLBACK, code_challenge: sha('x'.repeat(50)), code_challenge_method: 'S256' });
  const enHtml = await (await fetch(enUrl, { headers: { Cookie: cookie } })).text();
  assert.match(enHtml, /Which workspaces\?/);
  assert.match(enHtml, /Read-only/);
  assert.doesNotMatch(enHtml, /Hangi çalışma|Yalnız okuma|İşaretlersen|Hepsi işaretli/);
});

test('alanla sınırlı bağlantı: kapsam dışı alan calisma_alanlarim\'da yok, is_detayi ve yazma reddedilir, veri sızmaz', async () => {
  const s = await start();
  const t = await grant(s, { fields: (html) => ({ ['alan:' + s.kuzey]: '1' }) });
  const c = await connect(s.base, t.access_token);

  // calisma_alanlarim: yalnız Kuzey; Güney adıyla bile görünmez
  const alanlar = parse(await c.callTool({ name: 'calisma_alanlarim', arguments: {} }));
  assert.deepEqual(alanlar.map((a) => a.id), [s.kuzey]);
  assert.doesNotMatch(JSON.stringify(alanlar), /Güney/);

  // Kapsam dışı alanda is_detayi: anlaşılır ret, işin adı yok
  const detay = await c.callTool({ name: 'is_detayi', arguments: { calismaAlani: s.guney, isId: s.gizliIs } });
  assert.equal(detay.isError, true);
  assert.equal(text(detay), OUT_OF_SCOPE);
  assert.doesNotMatch(text(detay), /gizli sayım|Güney/);
  // Var olmayan alan da aynı iletiyi alır: hangi alanın var olduğu ret iletisinden anlaşılmaz
  assert.equal(text(await c.callTool({ name: 'is_detayi', arguments: { calismaAlani: 'uydurma-alan', isId: s.gizliIs } })), OUT_OF_SCOPE);
  // Alan verilmezse tek kapsam alanı seçilir; Güney'in işi orada yok
  const tahmin = await c.callTool({ name: 'is_detayi', arguments: { isId: s.gizliIs } });
  assert.equal(tahmin.isError, true);
  assert.doesNotMatch(text(tahmin), /gizli sayım/);

  // Okuma ve yazma araçlarının hepsi aynı kurala uyar
  for (const [name, args] of [
    ['isleri_listele', { calismaAlani: s.guney }], ['gundemim', { calismaAlani: s.guney }], ['ekip_durumu', { calismaAlani: s.guney }],
    ['engelleri_listele', { calismaAlani: s.guney }], ['proje_durumu', { calismaAlani: s.guney }], ['panom', { calismaAlani: s.guney }],
    ['is_olustur', { calismaAlani: s.guney, baslik: 'Sızma denemesi' }], ['durum_degistir', { calismaAlani: s.guney, isId: s.gizliIs, durum: 'doing' }],
    ['yorum_ekle', { calismaAlani: s.guney, isId: s.gizliIs, metin: 'x' }], ['sorumlu_ata', { calismaAlani: s.guney, isId: s.gizliIs, sorumlular: [] }],
    ['termin_degistir', { calismaAlani: s.guney, isId: s.gizliIs, termin: `${new Date().getFullYear() + 1}-01-10`, gerekce: 'x' }],
    ['kontrol_maddesi_isaretle', { calismaAlani: s.guney, isId: s.gizliIs, maddeId: 'm', tamam: true }],
  ]) {
    const r = await c.callTool({ name, arguments: args });
    assert.equal(r.isError, true, name);
    assert.equal(text(r), OUT_OF_SCOPE, name);
  }
  const guneyIsleri = parse(await (await connect(s.base, ADMIN_KEY)).callTool({ name: 'isleri_listele', arguments: { calismaAlani: s.guney } }));
  assert.deepEqual(guneyIsleri.isler.map((i) => i.baslik), ['Güney gizli sayım'], 'Güney\'de yeni iş açılmadı, iş değişmedi');
  assert.equal(guneyIsleri.isler[0].durum, 'todo');

  // Kapsamdaki alanda çalışır (yazma dahil); bütün demo alanlarını özetleyen yönetici aracı alanla sınırlı bağlantıda yok
  assert.equal(parse(await c.callTool({ name: 'is_olustur', arguments: { calismaAlani: s.kuzey, baslik: 'Kuzey sayımı' } })).baslik, 'Kuzey sayımı');
  assert.ok(!(await c.listTools()).tools.some((x) => x.name === 'kullanim_istatistikleri'));

  // İngilizce ret iletisi
  const en = await rawCall(s, t.access_token, 'is_detayi', { calismaAlani: s.guney, isId: s.gizliIs, dil: 'en' });
  assert.equal(en.result.isError, true);
  assert.match(en.result.content[0].text, /^This connection cannot access this workspace\./);

  // Yenilenen anahtar aynı kapsamı taşır
  const t2 = await refresh(s, t);
  assert.ok(t2.access_token);
  const c2 = await connect(s.base, t2.access_token);
  assert.deepEqual(parse(await c2.callTool({ name: 'calisma_alanlarim', arguments: {} })).map((a) => a.id), [s.kuzey]);
  assert.equal(text(await c2.callTool({ name: 'is_detayi', arguments: { calismaAlani: s.guney, isId: s.gizliIs } })), OUT_OF_SCOPE);
});

test('yalnız okuma: yazma araçları listede yok, durum_degistir anlaşılır hatayla reddedilir, okuma çalışır', async () => {
  const s = await start();
  const t = await grant(s, { fields: () => ({ ['alan:' + s.kuzey]: '1', ['alan:' + s.guney]: '1', yalniz_okuma: '1' }) });
  const c = await connect(s.base, t.access_token);
  const names = (await c.listTools()).tools.map((x) => x.name);
  for (const w of WRITE_TOOL_NAMES) assert.ok(!names.includes(w), `${w} listede olmamalı`);
  for (const r of ['calisma_alanlarim', 'gundemim', 'isleri_listele', 'is_detayi', 'panom']) assert.ok(names.includes(r), r);

  const writes = () => s.store.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action LIKE 'mcp:%'").get().n;
  const before = writes();
  // İstemci listede olmayan aracı yine de çağırırsa (eski önbellek, elle istek): nedeni söyleyen araç hatası
  const r = await c.callTool({ name: 'durum_degistir', arguments: { calismaAlani: s.guney, isId: s.gizliIs, durum: 'done' } });
  assert.equal(r.isError, true);
  assert.equal(text(r), READ_ONLY);
  for (const [name, args] of [['is_olustur', { calismaAlani: s.kuzey, baslik: 'x' }], ['yorum_ekle', { calismaAlani: s.guney, isId: s.gizliIs, metin: 'x' }], ['geri_bildirim_gonder', { metin: 'x' }]]) {
    assert.equal(text(await c.callTool({ name, arguments: args })), READ_ONLY, name);
  }
  assert.equal(writes(), before, 'denetim kaydına yazma düşmedi');
  const en = await rawCall(s, t.access_token, 'durum_degistir', { calismaAlani: s.guney, isId: s.gizliIs, durum: 'done', dil: 'en' });
  assert.match(en.result.content[0].text, /^This connection was set up with read-only permission/);
  // Okuma çalışır, iş değişmedi
  const detay = parse(await c.callTool({ name: 'is_detayi', arguments: { calismaAlani: s.guney, isId: s.gizliIs } }));
  assert.equal(detay.durum, 'todo');
  // Reddedilen yazma "son işlemler"e yapılmış gibi yazılmaz
  const list = await (await fetch(s.base + '/oauth/baglantilar', { headers: { Cookie: t.cookie } })).text();
  assert.doesNotMatch(list, /İş durumunu değiştirme/);
  assert.match(list, /İş ayrıntısını okuma/);
});

test('eski bağlantı ve eski veritabanı: kapsam kaydı olmayan izin bütün alanlara okuma + yazma ile erişir', async () => {
  // Özellikten önceki şema: oauth_codes'ta kapsam sütunu yok; açılışta güvenle eklenir, eski kayıt korunur.
  const s = await start({
    before: (dbFile) => {
      const db = new DatabaseSync(dbFile);
      db.exec(`CREATE TABLE IF NOT EXISTS oauth_codes (hash TEXT PRIMARY KEY, client_id TEXT NOT NULL, email TEXT NOT NULL, redirect_uri TEXT NOT NULL,
        challenge TEXT NOT NULL, resource TEXT NOT NULL, created INTEGER NOT NULL)`);
      db.prepare("INSERT INTO oauth_codes VALUES ('eski', 'c', 'x@y', 'r', 'ch', 'res', 0)").run();
      db.close();
    },
  });
  const cols = s.store.db.prepare('PRAGMA table_info(oauth_codes)').all().map((c) => c.name);
  assert.ok(cols.includes('scope'), 'göç: sütun eklendi');
  assert.equal(s.store.db.prepare("SELECT scope FROM oauth_codes WHERE hash = 'eski'").get().scope, null, 'eski kayıt korunur, kapsamı boş');

  // Özellikten önce verilmiş izin: anahtar var, oauth_grants kaydı yok
  const access = 'eski-erisim-' + 'x'.repeat(30);
  const t = Date.now();
  s.store.db.prepare("INSERT INTO oauth_clients (id, name, redirect_uris, created) VALUES ('eski-istemci', 'Claude (eski)', '[]', ?)").run(t);
  const ins = s.store.db.prepare('INSERT INTO oauth_tokens (hash, kind, client_id, email, resource, grant_id, expires, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  ins.run(sha(access), 'access', 'eski-istemci', ADMIN, s.base + '/mcp', 'eski-izin', t + 3600e3, t);
  ins.run(sha('eski-yenileme'), 'refresh', 'eski-istemci', ADMIN, s.base + '/mcp', 'eski-izin', t + 864e5, t);
  const c = await connect(s.base, access);
  const ids = parse(await c.callTool({ name: 'calisma_alanlarim', arguments: {} })).map((a) => a.id);
  assert.ok(ids.includes(s.kuzey) && ids.includes(s.guney) && ids.length === 3, 'bütün alanlar');
  assert.equal(parse(await c.callTool({ name: 'is_detayi', arguments: { calismaAlani: s.guney, isId: s.gizliIs } })).baslik, 'Güney gizli sayım');
  assert.equal(parse(await c.callTool({ name: 'durum_degistir', arguments: { calismaAlani: s.guney, isId: s.gizliIs, durum: 'doing' } })).durum, 'doing');
  assert.ok((await c.listTools()).tools.some((x) => x.name === 'yorum_ekle'));
  // Güncellemeden önce açılmış izin ekranının formu (kapsam alanı yok) da eski davranışla tam kapsam verir
  const eskiForm = await grant(s, { fields: 'eski' });
  assert.equal(s.store.db.prepare('SELECT COUNT(*) AS n FROM oauth_grants g JOIN oauth_tokens t ON t.grant_id = g.grant_id WHERE t.hash = ? AND g.workspaces IS NULL AND g.read_only = 0').get(sha(eskiForm.access_token)).n, 1);
  assert.equal(parse(await (await connect(s.base, eskiForm.access_token)).callTool({ name: 'calisma_alanlarim', arguments: {} })).length, 3);
  // Temizlik, anahtarı olan iznin kapsam kaydını silmez (silinseydi bağlantı tam kapsama genişlerdi)
  const sinirli = await grant(s, { fields: () => ({ ['alan:' + s.kuzey]: '1' }) });
  s.app.purgeOAuth();
  const c3 = await connect(s.base, sinirli.access_token);
  assert.deepEqual(parse(await c3.callTool({ name: 'calisma_alanlarim', arguments: {} })).map((a) => a.id), [s.kuzey]);
});

test('Bağlı uygulamalar: her bağlantının kapsamı (alan adları, yalnız okuma) görünür; İngilizce', async () => {
  const s = await start();
  const cookie = await s.login(ADMIN);
  await grant(s, { cookie });
  await grant(s, { cookie, fields: () => ({ ['alan:' + s.kuzey]: '1' }) });
  await grant(s, { cookie, fields: () => ({ ['alan:' + s.guney]: '1', yalniz_okuma: '1' }) });
  const html = await (await fetch(s.base + '/oauth/baglantilar', { headers: { Cookie: cookie } })).text();
  const lines = [...html.matchAll(/<p class="kapsam"[^>]*>([\s\S]*?)<\/p>/g)].map((m) => m[1].replace(/<[^>]+>/g, ''));
  assert.equal(lines.length, 3);
  // En yeni bağlantı en üstte
  assert.deepEqual(lines, ['Kapsam: Güney Depo · yalnız okuma', 'Kapsam: Kuzey Depo · okuma ve yazma', 'Kapsam: Bütün çalışma alanları · okuma ve yazma']);
  assert.match(html, /Yazma araçları bu bağlantıda kapalı \(yalnız okuma\)\./);

  const en = await (await fetch(s.base + '/oauth/baglantilar?lang=en', { headers: { Cookie: cookie } })).text();
  const enLines = [...en.matchAll(/<p class="kapsam"[^>]*>([\s\S]*?)<\/p>/g)].map((m) => m[1].replace(/<[^>]+>/g, ''));
  assert.deepEqual(enLines, ['Scope: Güney Depo · read-only', 'Scope: Kuzey Depo · read and write', 'Scope: All workspaces · read and write']);
  // Sayfanın kendi metinlerinde Türkçe kalmaz (alan adları ve e-posta kullanıcı verisi, hariç)
  const visible = en.replace(/<[^>]+>/g, '\n').split('\n').map((x) => x.trim()).filter(Boolean)
    .filter((x) => !/Güney Depo|Kuzey Depo|@sirket\.test/.test(x));
  const turkish = visible.filter((x) => /[çğıöşüÇĞİÖŞÜ]/.test(x));
  assert.deepEqual(turkish, [], 'İngilizce sayfada Türkçe metin kalmamalı');
});

test('kapsamlı servis: tek giriş noktası, araç türleri ek açıklamayla tutarlı', () => {
  const calls = [];
  const service = {
    get: (actor, id) => (id ? (calls.push(['get', id]), { state: {} }) : { workspaces: [{ id: 'a' }, { id: 'b' }] }),
    post: (actor, req) => (calls.push(['post', req.id]), { ok: true }),
  };
  assert.equal(scopedService(service, null), service);
  assert.equal(scopedService(service, FULL_SCOPE), service);
  const only = scopedService(service, { workspaces: ['a'], readOnly: false });
  assert.deepEqual(only.get('x', '').workspaces, [{ id: 'a' }]);
  assert.throws(() => only.get('x', 'b'), { message: OUT_OF_SCOPE });
  assert.throws(() => only.post('x', { action: 'save', id: 'b' }), { message: OUT_OF_SCOPE });
  assert.throws(() => only.post('x', { action: 'create', name: 'yeni' }), { message: OUT_OF_SCOPE }, 'kimliksiz yazma da kapsam dışı');
  only.post('x', { action: 'save', id: 'a' });
  const ro = scopedService(service, { workspaces: null, readOnly: true });
  assert.throws(() => ro.post('x', { action: 'save', id: 'a' }), { message: READ_ONLY });
  assert.equal(ro.get('x', '').workspaces.length, 2);
  assert.deepEqual(calls, [['post', 'a']]);
  // Bağlı uygulamalar sayfasındaki okuma/yazma etiketi ile yalnız okumada gizlenen araçlar aynı küme
  const writeKinds = Object.entries(MCP_TOOL_KINDS).filter(([, v]) => v[1] === 'write').map(([k]) => k).sort();
  assert.deepEqual([...WRITE_TOOL_NAMES].sort(), writeKinds);
  // Bozuk kapsam kaydı tam kapsama genişlemez
  assert.deepEqual(grantScope({ workspaces: 'bozuk', read_only: 0 }), { workspaces: [], readOnly: false });
  assert.deepEqual(grantScope({ workspaces: null, read_only: null }), FULL_SCOPE);
});
