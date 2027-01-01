// MCP kapısı entegrasyon testleri: gerçek HTTP sunucusu + SQLite + resmi MCP istemcisi.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { loadConfig } from '../../server/config.js';
import { openStore } from '../../server/store.js';
import { createApp } from '../../server/app.js';
import { ADMIN_TOOL_NAMES, MCP_TOOL_NAMES } from '../../server/mcp.js';

const ADMIN = 'deniz@sirket.test';
const ECE = 'ece@sirket.test';
const ADMIN_KEY = 'a'.repeat(40);
const ECE_KEY = 'e'.repeat(40);
const HTML = Buffer.from('<!doctype html><title>Pusula</title>');

const running = new Set();
test.after(async () => { for (const close of running) await close(); });

async function start(env = {}) {
  const config = loadConfig({
    APP_URL: 'http://localhost:0/', AUTH_MODE: 'dev', PUSULA_ADMINS: ADMIN, DATA_DIR: mkdtempSync(join(tmpdir(), 'pusula-mcp-')),
    MCP_ENABLED: 'true', MCP_TOKENS: `${ADMIN}:${ADMIN_KEY},${ECE}:${ECE_KEY}`, ...env,
  });
  assert.deepEqual(config.errors, []);
  const store = openStore(config.dbFile);
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  config.appUrl = base + '/';
  const app = createApp({ config, store, auth: null, html: HTML, log: () => {} });
  server.on('request', app.handle);
  const close = () => new Promise((r) => { server.close(() => { store.close(); r(); }); server.closeAllConnections(); });
  running.add(close);
  return { base, app, store };
}

async function connect(base, key) {
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(base + '/mcp'), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
  return client;
}

const parse = (result) => JSON.parse(result.content[0].text);

test('ayarlar: MCP varsayılan kapalı; kişisel anahtar isteğe bağlı ama en az 32 karakter', () => {
  const base = { APP_URL: 'http://localhost:8080/', AUTH_MODE: 'dev', PUSULA_ADMINS: ADMIN };
  assert.equal(loadConfig(base).mcpEnabled, false);
  assert.deepEqual(loadConfig({ ...base, MCP_ENABLED: 'true' }).errors, []);
  assert.match(loadConfig({ ...base, MCP_TOKENS: `${ADMIN}:kisa` }).errors.join(), /en az 32 karakter/);
});

test('kapalıyken /mcp yok; anahtarsız ya da yanlış anahtarla erişilemez', async () => {
  const off = await start({ MCP_ENABLED: 'false', MCP_TOKENS: '' });
  assert.equal((await fetch(off.base + '/mcp', { method: 'POST' })).status, 404);
  const { base } = await start();
  const post = (headers) => fetch(base + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers }, body: '{}' });
  assert.equal((await post({})).status, 401);
  assert.equal((await post({ Authorization: 'Bearer ' + 'x'.repeat(40) })).status, 401);
  assert.equal((await post({ Authorization: `Bearer ${ADMIN_KEY}`, Origin: 'https://kotu.example' })).status, 403);
  assert.equal((await fetch(base + '/mcp', { headers: { Authorization: `Bearer ${ADMIN_KEY}` } })).status, 405);
});

test('araç listesi ve yetki: üye olmayan anahtar sahibi reddedilir', async () => {
  const { base } = await start();
  const admin = await connect(base, ADMIN_KEY);
  const { tools } = await admin.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), [...MCP_TOOL_NAMES, ...ADMIN_TOOL_NAMES].sort());
  assert.equal(tools.find((t) => t.name === 'gundemim').annotations.readOnlyHint, true);
  assert.equal(tools.find((t) => t.name === 'is_olustur').annotations.readOnlyHint, false);
  // Claude bağlayıcı dizini şartı: her aracın başlığı ve okuma/yazma ek açıklaması olmalı.
  for (const t of tools) {
    assert.ok(t.title && /^[\x20-\x7E–]+$/.test(t.title), `${t.name}: İngilizce başlık yok`);
    assert.equal(typeof t.annotations?.readOnlyHint, 'boolean', `${t.name}: readOnlyHint yok`);
    assert.equal(typeof t.annotations?.destructiveHint, 'boolean', `${t.name}: destructiveHint yok`);
  }
  assert.equal(tools.find((t) => t.name === 'sorumlu_ata').annotations.destructiveHint, true);
  // Ece'nin anahtarı var ama henüz Pusula üyesi değil
  await assert.rejects(connect(base, ECE_KEY), /403|erişimin/);
});

test('MCP App: panom aracı arayüz kaynağına işaret eder; kaynak HTML döner; veri hem yapılandırılmış hem metin', async () => {
  const { base } = await start();
  const admin = await connect(base, ADMIN_KEY);
  const { tools } = await admin.listTools();
  const board = tools.find((t) => t.name === 'panom');
  assert.equal(board._meta.ui.resourceUri, 'ui://pusula/panom.html');
  const { contents } = await admin.readResource({ uri: 'ui://pusula/panom.html' });
  assert.equal(contents[0].mimeType, 'text/html;profile=mcp-app');
  assert.match(contents[0].text, /<!doctype html>/i);
  assert.deepEqual(contents[0]._meta.ui.csp, { connectDomains: [], resourceDomains: [] });
  // Tanınmayan alan her araçta reddedilir ve söylenir (MCP turu, 24 Aralık 2026)
  for (const { name } of (await admin.listTools()).tools) { const y = await admin.callTool({ name, arguments: { boyle_bir_alan_yok: 1 } }); assert.ok(y.isError && /boyle_bir_alan_yok/.test(y.content[0].text), name); }
  const result = await admin.callTool({ name: 'panom', arguments: {} });
  assert.equal(result.structuredContent.kullanici, ADMIN);
  assert.ok(result.structuredContent.calismaAlani);
  assert.deepEqual(result.structuredContent.geciken, []);
  assert.match(result.content[0].text, /^Pano: 0 geciken/);
});

test('MCP App giriş noktası (ext-apps 2.2): panom sohbetsiz açılabilir; {} ile birden fazla alanda hata değil seçim listesi', async () => {
  const { base, app } = await start();
  const admin = await connect(base, ADMIN_KEY);
  const board = (await admin.listTools()).tools.find((t) => t.name === 'panom');
  // Host bu aracı kendi arayüzünden {} ile çağırır: zorunlu parametre olmamalı, araç yalnız okumalı
  assert.deepEqual(board._meta.ui.entrypoints, [{ type: 'global' }, { type: 'thread' }]);
  assert.deepEqual(board.inputSchema.required ?? [], []);
  assert.equal(board.annotations.readOnlyHint, true);
  // Kullanımdan kalkan appCapabilities.availableDisplayModes görünümün kaynağında yok (derlenmiş sayfada kütüphanenin şeması geçer)
  assert.doesNotMatch(readFileSync('src/mcp-app/panom.js', 'utf8'), /availableDisplayModes/);

  const ikinci = app.service.post(ADMIN, { action: 'create', name: 'Güney Depo' }).id;
  const secim = await admin.callTool({ name: 'panom', arguments: {} });
  assert.notEqual(secim.isError, true);
  assert.equal(secim.structuredContent.secim.length, 2);
  assert.ok(secim.structuredContent.secim.some((w) => w.id === ikinci && w.ad === 'Güney Depo'));
  assert.equal(secim.structuredContent.geciken, undefined, 'seçim yapılmadan pano verisi dönmez');
  assert.match(secim.content[0].text, /^Birden fazla çalışma alanın var, birini seç: .*Güney Depo/);
  const en = await admin.callTool({ name: 'panom', arguments: { dil: 'en' } });
  assert.match(en.content[0].text, /^You have more than one workspace, choose one: /);
  // Seçilen alanla pano gelir
  const secilen = await admin.callTool({ name: 'panom', arguments: { calismaAlani: ikinci } });
  assert.equal(secilen.structuredContent.calismaAlani, ikinci);
  assert.deepEqual(secilen.structuredContent.geciken, []);
});

// Hep gelecekte kalan ama 10 yıllık termin sınırının içinde bir yıl (2099 artık reddediliyor)
const FUTURE_YEAR = new Date().getUTCFullYear() + 2;

test('uçtan uca: iş aç, ata, termin değiştir, tamamla; kurallar ve denetim kaydı', async () => {
  const { base, app, store } = await start();
  const admin = await connect(base, ADMIN_KEY);
  const [space] = parse(await admin.callTool({ name: 'calisma_alanlarim', arguments: {} }));
  assert.equal(space.rol, 'owner');
  app.service.post(ADMIN, { action: 'member', id: space.id, email: ECE, name: 'Ece', department: '', role: 'editor', active: true, originalEmail: '' });

  const created = parse(await admin.callTool({ name: 'is_olustur', arguments: { baslik: 'Rampa 2 sayımı', sorumlular: [ECE], termin: `${FUTURE_YEAR}-01-10` } }));
  assert.deepEqual(created.sorumlular, [ECE]);

  const ece = await connect(base, ECE_KEY);
  const agenda = parse(await ece.callTool({ name: 'isleri_listele', arguments: { sorumlu: 'ben' } }));
  assert.equal(agenda.toplam, 1);

  // Gerekçesiz termin değişikliği iş kuralı hatası olarak döner (isError), bağlantı kopmaz
  const noReason = await ece.callTool({ name: 'termin_degistir', arguments: { isId: created.id, termin: `${FUTURE_YEAR}-01-12`, gerekce: ' ' } });
  assert.equal(noReason.isError, true);
  assert.match(noReason.content[0].text, /gerekçe/);
  const moved = parse(await ece.callTool({ name: 'termin_degistir', arguments: { isId: created.id, termin: `${FUTURE_YEAR}-01-12`, gerekce: 'Araç gecikti' } }));
  assert.equal(moved.ilkTermin, `${FUTURE_YEAR}-01-10`);

  const done = parse(await ece.callTool({ name: 'durum_degistir', arguments: { isId: created.id, durum: 'done' } }));
  assert.equal(done.durum, 'done');
  // Web arayüzünün gördüğü veri aynı (tek çekirdek)
  const web = app.service.get(ADMIN, space.id);
  assert.equal(web.state.tasks.find((t) => t.id === created.id).status, 'done');
  // Yazma işlemleri denetim kaydına düşer
  const audits = store.db.prepare("SELECT email, action FROM audit WHERE action LIKE 'mcp:%'").all().map((r) => `${r.email} ${r.action}`);
  assert.ok(audits.includes(`${ECE} mcp:durum_degistir`));
  assert.ok(audits.includes(`${ADMIN} mcp:is_olustur`));
});

test('dil: "en" ile iletiler, özet ve hata İngilizce; kimlik ve durum kodları değişmez; ?lang=en varsayılanı', async () => {
  const { base } = await start();
  const admin = await connect(base, ADMIN_KEY);
  const board = await admin.callTool({ name: 'panom', arguments: { dil: 'en' } });
  assert.equal(board.structuredContent.dil, 'en');
  assert.equal(board.structuredContent.kullanici, ADMIN);
  assert.match(board.content[0].text, /^Board: 0 overdue, 0 today, 0 this week\./);
  const created = parse(await admin.callTool({ name: 'is_olustur', arguments: { baslik: 'Dock 2 count', termin: `${FUTURE_YEAR}-01-10`, dil: 'en' } }));
  assert.equal(created.baslik, 'Dock 2 count');
  const noReason = await admin.callTool({ name: 'termin_degistir', arguments: { isId: created.id, termin: `${FUTURE_YEAR}-01-12`, gerekce: ' ', dil: 'en' } });
  assert.equal(noReason.isError, true);
  assert.doesNotMatch(noReason.content[0].text, /[çğışöüÇĞİŞÖÜ]/);
  // Koddaki parçayla kurulan iletiler (1 Ocak 2027): söz çevrilir, yazılan ad olduğu gibi kalır
  const hata = async (name, args) => { const y = await admin.callTool({ name, arguments: { ...args, dil: 'en' } }); assert.equal(y.isError, true); return y.content[0].text; };
  assert.match(await hata('isleri_listele', { ekip: 'Onaylandı' }), /^Team not found: Onaylandı\n(Options|Did you mean): /);
  assert.match(await hata('isleri_listele', { proje: 'Tamamlandı' }), /^Project not found: Tamamlandı\n(Options|Did you mean): /);
  assert.equal(await hata('ekip_durumu', { ekip: 'Yapılacak' }), 'Team not found: Yapılacak');
  assert.equal(await hata('is_olustur', { baslik: 'X', proje: 'A: B' }), 'Project not found: A: B');
  assert.equal(await hata('isleri_listele', { sorumlu: 'yok@x.test' }), 'Person is not a member of this workspace: yok@x.test\nUse "ben" for yourself.');
  const baslik = parse(await admin.callTool({ name: 'is_olustur', arguments: { baslik: 'Engel: kapı bozuk', dil: 'en' } }));
  assert.equal(baslik.baslik, 'Engel: kapı bozuk', 'kullanıcının yazdığı başlık çevrilmez');
  assert.equal(parse(await admin.callTool({ name: 'is_olustur', arguments: { baslik: 'Yapılacak', dil: 'en' } })).baslik, 'Yapılacak', 'sözlükte olan başlık da');
  // Bağlantı adresindeki ?lang=en, dil verilmeyen çağrıların varsayılanıdır
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(base + '/mcp?lang=en'), { requestInit: { headers: { Authorization: `Bearer ${ADMIN_KEY}` } } }));
  assert.match((await client.callTool({ name: 'panom', arguments: {} })).content[0].text, /^Board:/);
  // Türkçe varsayılan değişmedi
  assert.match((await admin.callTool({ name: 'panom', arguments: {} })).content[0].text, /^Pano:/);
});

test('ad ve kimlik alanına uzun metin kabul edilmez, yanıtta geri yazılmaz', async () => {
  const { base } = await start();
  const admin = await connect(base, ADMIN_KEY);
  const uzun = 'x'.repeat(321);
  for (const [name, args] of [
    ['isleri_listele', { ekip: uzun }], ['isleri_listele', { proje: uzun }], ['isleri_listele', { sorumlu: uzun }], ['isleri_listele', { calismaAlani: uzun }],
    ['ekip_durumu', { ekip: uzun }], ['is_olustur', { baslik: 'Sayım', ekip: uzun }], ['is_olustur', { baslik: 'Sayım', proje: uzun }], ['is_olustur', { baslik: 'Sayım', sorumlular: [uzun] }],
    ['is_detayi', { isId: uzun }], ['kontrol_maddesi_isaretle', { isId: 'a', maddeId: uzun, tamam: true }],
  ]) {
    const y = await admin.callTool({ name, arguments: args });
    assert.equal(y.isError, true, name);
    assert.ok(!y.content[0].text.includes(uzun), name + ' ' + Object.keys(args).at(-1));
  }
  assert.match((await admin.callTool({ name: 'isleri_listele', arguments: { ekip: 'x'.repeat(320) } })).content[0].text, /Ekip bulunamadı/);
});
