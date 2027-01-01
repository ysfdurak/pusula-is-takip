// Pilot sunucusu entegrasyon testleri: gerçek HTTP sunucusu + SQLite; Microsoft girişi sahte token uç noktasıyla.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../../server/config.js';
import { openStore } from '../../server/store.js';
import { generateKeyPairSync, sign } from 'node:crypto';
import { createEntraAuth } from '../../server/auth.js';
import { createApp } from '../../server/app.js';

const TENANT = '11111111-2222-3333-4444-555555555555';
const CLIENT = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const HTML = Buffer.from('<!doctype html><title>Pusula — Pilot</title><div id="root"></div>');

// Başarısız bir testte de sunucular kapansın; aksi halde test süreci asılı kalır.
const running = new Set();
test.after(async () => { for (const s of running) await s.close(); });

// Sahte Microsoft: belirteçler gerçek RS256 ile imzalanır, JWKS uç noktası aynı anahtarı sunar.
const KEYS = generateKeyPairSync('rsa', { modulusLength: 2048 });
const JWK = { ...KEYS.publicKey.export({ format: 'jwk' }), kid: 'test-k1', use: 'sig' };
const jwt = (claims) => {
  const head = [{ alg: 'RS256', kid: 'test-k1', typ: 'JWT' }, claims].map((p) => Buffer.from(JSON.stringify(p)).toString('base64url')).join('.');
  return head + '.' + sign('RSA-SHA256', Buffer.from(head), KEYS.privateKey).toString('base64url');
};

/** Sunucuyu başlatır; `identity` her kod takasında hangi kullanıcı döneceğini belirler */
async function start({ dir = mkdtempSync(join(tmpdir(), 'pusula-')), mailer = null, env = {} } = {}) {
  const config = loadConfig({ APP_URL: 'http://127.0.0.1:0/', PUSULA_ADMINS: 'deniz@sirket.test', ENTRA_TENANT_ID: TENANT, ENTRA_CLIENT_ID: CLIENT, ENTRA_CLIENT_SECRET: 's', DATA_DIR: dir, ...env });
  assert.deepEqual(config.errors, []);
  const store = openStore(config.dbFile);
  const ctx = { identity: null, tokenRequests: [], dir, store };
  const fetchImpl = async (url, init) => {
    ctx.tokenRequests.push({ url, body: new URLSearchParams(init.body) });
    const { email, name = 'Ad Soyad', overrides = {} } = ctx.identity;
    const oid = ctx.identity.oid || 'oid-' + email.toLowerCase();
    const nonce = ctx.lastNonce;
    const claims = { tid: TENANT, iss: `https://login.microsoftonline.com/${TENANT}/v2.0`, aud: CLIENT, exp: Math.floor(Date.now() / 1000) + 3600, nonce, oid, preferred_username: email, name, ...overrides };
    return { ok: true, status: 200, json: async () => ({ id_token: jwt(claims) }) };
  };
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  config.appUrl = base + '/';
  config.entra.redirectUri = base + '/auth/callback';
  const auth = createEntraAuth({ ...config.entra, fetchImpl, jwksFetchImpl: async () => ({ ok: true, json: async () => ({ keys: [JWK] }) }) });
  const app = createApp({ config, store, auth, html: HTML, mailer, log: process.env.DEBUG_SERVER ? console.log : () => {} });
  server.on('request', app.handle);
  ctx.base = base;
  ctx.app = app;
  let closed = false;
  ctx.close = () => {
    running.delete(ctx);
    if (closed) return Promise.resolve();
    closed = true;
    return new Promise((r) => { server.close(() => { store.close(); r(); }); server.closeAllConnections(); });
  };
  running.add(ctx);
  /** Microsoft girişini taklit eder; oturum çerezini döner */
  ctx.login = async (email, opts = {}) => {
    ctx.identity = { email, ...opts };
    const r1 = await fetch(base + '/auth/login?return_to=' + encodeURIComponent(opts.returnTo || '/'), { redirect: 'manual' });
    assert.equal(r1.status, 302);
    const loginCookie = (r1.headers.get('set-cookie') || '').split(';')[0];
    ctx.lastLoginCookie = loginCookie;
    const authorize = new URL(r1.headers.get('location'));
    ctx.lastAuthorize = authorize;
    ctx.lastNonce = opts.nonce ?? authorize.searchParams.get('nonce');
    const state = opts.state ?? authorize.searchParams.get('state');
    const r2 = await fetch(`${base}/auth/callback?code=kod&state=${state}`, { redirect: 'manual', headers: opts.noLoginCookie ? {} : { Cookie: loginCookie } });
    const setCookie = r2.headers.get('set-cookie') || '';
    const cookie = setCookie.startsWith('pusula_sid=') ? setCookie.split(';')[0] : '';
    return { status: r2.status, cookie, setCookie, location: r2.headers.get('location'), text: await r2.text() };
  };
  ctx.api = async (cookie, { method = 'GET', query = '', body, headers = {} } = {}) => {
    const r = await fetch(`${base}/api/workspace${query}`, {
      method,
      headers: { Cookie: cookie, ...(body ? { 'Content-Type': 'application/json', Origin: base } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: await r.json() };
  };
  return ctx;
}

test('arayüz sunuluyor, API oturumsuz 401 döner, güvenlik başlıkları var', async () => {
  const s = await start();
  const page = await fetch(s.base + '/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Pusula — Pilot/);
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  assert.equal((await s.api('')).status, 401);
  assert.equal((await fetch(s.base + '/healthz')).status, 200);
  await s.close();
});

test('açılış ucu /api/session: oturumsuzda 200 + session:false (401 değil), oturumla alan listesi; korumalı uçlar 401 kalır', async () => {
  const s = await start();
  const session = async (cookie = '', init = {}) => {
    const r = await fetch(`${s.base}/api/session`, { ...init, headers: { Cookie: cookie, ...(init.headers || {}) } });
    return { status: r.status, cache: r.headers.get('cache-control'), body: await r.json() };
  };
  // Oturumsuz ziyaretçi: hata değil, beklenen durum (tarayıcı konsoluna "Failed to load resource" düşmesin)
  const none = await session();
  assert.equal(none.status, 200);
  assert.deepEqual(none.body, { session: false, demo: false, misafir: false });
  assert.equal(none.cache, 'no-store');
  assert.deepEqual((await session('pusula_sid=uydurma')).body.session, false, 'geçersiz çerez oturum sayılmaz');
  // Güvenlik gevşemedi: korumalı uçlar oturumsuz isteğe 401
  assert.equal((await s.api('')).status, 401);
  assert.equal((await fetch(`${s.base}/api/feedback`, { method: 'POST', headers: { Origin: s.base, 'Content-Type': 'application/json' }, body: '{"message":"x"}' })).status, 401);
  assert.equal((await session('', { method: 'POST' })).status, 405);
  // Oturumla: /api/workspace'in alan listesiyle aynı veri
  const admin = (await s.login('deniz@sirket.test')).cookie;
  const withSession = await session(admin);
  assert.equal(withSession.status, 200);
  assert.equal(withSession.body.session, true);
  const list = (await s.api(admin)).body;
  assert.equal(withSession.body.user, list.user);
  assert.deepEqual(withSession.body.workspaces, list.workspaces);
  assert.equal(withSession.body.mcpEnabled, false);
  // Oturum kapanınca yeniden session:false
  await fetch(`${s.base}/auth/logout`, { method: 'POST', headers: { Cookie: admin, Origin: s.base } });
  assert.equal((await session(admin)).body.session, false);
  assert.equal((await s.api(admin)).status, 401);
  await s.close();
});

test('giriş: PKCE ve state ile yönlendirme, oturum çerezi, ilk yönetici ve çalışma alanı', async () => {
  const s = await start();
  const r = await s.login('Deniz@Sirket.test', { name: 'Deniz Yılmaz' });
  assert.equal(r.status, 302);
  const a = s.lastAuthorize;
  assert.equal(a.origin + a.pathname, `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/authorize`);
  assert.equal(a.searchParams.get('client_id'), CLIENT);
  assert.equal(a.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(a.searchParams.get('redirect_uri'), s.base + '/auth/callback');
  assert.ok(s.tokenRequests[0].body.get('code_verifier'), 'kod takasında PKCE doğrulayıcısı gönderilir');
  assert.match(r.setCookie, /HttpOnly/);
  assert.match(r.setCookie, /SameSite=Lax/);
  const list = await s.api(r.cookie);
  assert.equal(list.body.user, 'deniz@sirket.test');
  assert.equal(list.body.workspaces[0].role, 'owner');
  const ws = await s.api(r.cookie, { query: `?id=${list.body.workspaces[0].id}` });
  assert.equal(ws.body.members[0].name, 'Deniz Yılmaz', 'ad Microsoft hesabından tamamlanır');
  assert.equal(ws.body.state.tasks.length, 0, 'pilot boş başlar');
  await s.close();
});

test('giriş reddi: tekrar kullanılan state, başka dizin, başka uygulama, nonce uyuşmazlığı, üye olmayan', async () => {
  const s = await start();
  const ok = await s.login('deniz@sirket.test');
  assert.equal(ok.status, 302);
  const replay = await fetch(`${s.base}/auth/callback?code=kod&state=${s.lastAuthorize.searchParams.get('state')}`, { redirect: 'manual', headers: { Cookie: s.lastLoginCookie } });
  assert.equal(replay.status, 400, 'state tek kullanımlık');
  assert.equal((await s.login('deniz@sirket.test', { overrides: { tid: 'baska-dizin' } })).status, 400);
  assert.equal((await s.login('deniz@sirket.test', { overrides: { aud: 'baska-uygulama' } })).status, 400);
  assert.equal((await s.login('deniz@sirket.test', { nonce: 'yanlis' })).status, 400);
  assert.equal((await s.login('deniz@sirket.test', { overrides: { exp: 1 } })).status, 400);
  const stranger = await s.login('yabanci@sirket.test');
  assert.equal(stranger.status, 403);
  assert.match(stranger.text, /henüz Pusula&#39;ya eklenmemiş|henüz Pusula'ya eklenmemiş/);
  assert.equal(stranger.cookie, '', 'üye olmayana oturum açılmaz');
  await s.close();
});

test('çok kullanıcı: yönetici üye ekler, üye girer; eski revizyon 409, görüntüleyici yazamaz, başka kaynak reddedilir', async () => {
  const s = await start();
  const admin = (await s.login('deniz@sirket.test')).cookie;
  const id = (await s.api(admin)).body.workspaces[0].id;
  for (const [email, role] of [['Ece@Sirket.test', 'editor'], ['selin@sirket.test', 'viewer']]) {
    const r = await s.api(admin, { method: 'POST', body: { action: 'member', id, email, name: email.split('@')[0], department: 'Depo', role, active: true, originalEmail: '' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  }
  const ece = (await s.login('ece@sirket.test', { name: 'Ece Kaya' })).cookie;
  const selin = (await s.login('selin@sirket.test')).cookie;

  const w1 = await s.api(admin, { query: `?id=${id}` });
  const next = structuredClone(w1.body.state);
  next.tasks.push({ id: 't1', title: 'Sayım', status: 'todo', assignees: ['ece@sirket.test'], createdBy: 'deniz@sirket.test' });
  const saved = await s.api(admin, { method: 'POST', body: { action: 'save', id, revision: w1.body.revision, state: next, reason: '' } });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));

  const eceView = await s.api(ece, { query: `?id=${id}` });
  assert.equal(eceView.body.state.tasks[0].title, 'Sayım');
  const stale = await s.api(ece, { method: 'POST', body: { action: 'save', id, revision: w1.body.revision, state: eceView.body.state, reason: '' } });
  assert.equal(stale.status, 409, 'eski revizyonla kayıt çakışma döner');

  const selinView = await s.api(selin, { query: `?id=${id}` });
  const denied = await s.api(selin, { method: 'POST', body: { action: 'save', id, revision: selinView.body.revision, state: selinView.body.state, reason: '' } });
  assert.equal(denied.status, 403);

  const csrf = await s.api(ece, { method: 'POST', body: { action: 'comment', id, task: 't1', body: 'x', requestId: 'r' }, headers: { Origin: 'https://kotu.site' } });
  assert.equal(csrf.status, 403);
  const flush = await s.api(ece, { method: 'POST', body: { action: 'flush', id } });
  assert.equal(flush.status, 403, 'e-posta kuyruğunu yalnızca yönetici tetikler');

  // Üyelik kaldırılınca oturum geçersizleşir
  await s.api(admin, { method: 'POST', body: { action: 'member', id, email: 'selin@sirket.test', name: 'selin', department: '', role: 'viewer', active: false, originalEmail: 'selin@sirket.test' } });
  const after = await s.api(selin);
  assert.ok([200, 401].includes(after.status));
  await s.close();
});

test('kalıcılık: sunucu yeniden başlayınca veriler ve oturum korunur; yedek alınır', async () => {
  const s1 = await start();
  const admin = (await s1.login('deniz@sirket.test')).cookie;
  const id = (await s1.api(admin)).body.workspaces[0].id;
  const w = await s1.api(admin, { query: `?id=${id}` });
  const next = structuredClone(w.body.state);
  next.tasks.push({ id: 'k1', title: 'Kalıcı iş', status: 'todo', createdBy: 'deniz@sirket.test' });
  await s1.api(admin, { method: 'POST', body: { action: 'save', id, revision: w.body.revision, state: next, reason: '' } });
  const backup = s1.store.backup(join(s1.dir, 'backups'));
  await s1.close();
  assert.ok(readdirSync(join(s1.dir, 'backups')).some((f) => backup.endsWith(f)));

  const s2 = await start({ dir: s1.dir });
  const again = await s2.api(admin, { query: `?id=${id}` });
  assert.equal(again.status, 200, 'oturum yeniden başlatmadan sonra geçerli');
  assert.equal(again.body.state.tasks.find((t) => t.id === 'k1').title, 'Kalıcı iş');
  assert.equal((await s2.api(admin)).body.workspaces.length, 1, 'ilk kurulum tekrar çalışmaz');
  await s2.close();
});

test('ek dosya: üye ekler, erişimi olmayan göremez, tür ve boyut sınırı, silinen işin eki de silinir', async () => {
  const s = await start({ env: { MAX_FILE_MB: '1' } });
  const admin = (await s.login('deniz@sirket.test')).cookie;
  const id = (await s.api(admin)).body.workspaces[0].id;
  for (const [email, role] of [['ece@sirket.test', 'editor'], ['mert@sirket.test', 'editor']]) {
    await s.api(admin, { method: 'POST', body: { action: 'member', id, email, name: email.split('@')[0], department: '', role, active: true } });
  }
  const ece = (await s.login('ece@sirket.test')).cookie;
  const mert = (await s.login('mert@sirket.test')).cookie;
  const w = await s.api(admin, { query: `?id=${id}` });
  const next = structuredClone(w.body.state);
  next.teams.push({ id: 'depo', name: 'Depo', members: ['deniz@sirket.test', 'ece@sirket.test'], leads: ['deniz@sirket.test'] });
  next.tasks.push({ id: 'f1', teamId: 'depo', title: 'Fotoğraflı iş', status: 'todo', assignees: ['ece@sirket.test'], createdBy: 'deniz@sirket.test' });
  const savedTask = await s.api(admin, { method: 'POST', body: { action: 'save', id, revision: w.body.revision, state: next, reason: '' } });
  assert.equal(savedTask.status, 200, JSON.stringify(savedTask.body));

  const png = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');
  const added = await s.api(ece, { method: 'POST', body: { action: 'attach', id, task: 'f1', name: 'raf.png', data: png } });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  assert.equal(added.body.file.type, 'image/png');
  const bad = await s.api(ece, { method: 'POST', body: { action: 'attach', id, task: 'f1', name: 'x.html', data: png } });
  assert.equal(bad.status, 400);
  const big = await s.api(ece, { method: 'POST', body: { action: 'attach', id, task: 'f1', name: 'b.pdf', data: Buffer.alloc(1024 * 1024 + 10).toString('base64') } });
  assert.match(big.body.error, /en fazla 1 MB/);

  const detail = await s.api(ece, { query: `?id=${id}&task=f1` });
  assert.equal(detail.body.files.length, 1);
  assert.equal(detail.body.fileCounts.f1, 1);
  const fileId = detail.body.files[0].id;
  const got = await s.api(ece, { query: `?id=${id}&file=${fileId}` });
  assert.equal(got.body.data, png);
  const denied = await s.api(mert, { query: `?id=${id}&file=${fileId}` });
  assert.equal(denied.status, 403, 'işi göremeyen eki de alamaz');
  assert.ok(!JSON.stringify(denied.body).includes(png));
  const notOwner = await s.api(mert, { method: 'POST', body: { action: 'detach', id, task: 'f1', file: fileId } });
  assert.notEqual(notOwner.status, 200);

  const w2 = await s.api(admin, { query: `?id=${id}` });
  const without = structuredClone(w2.body.state);
  without.tasks = without.tasks.filter((t) => t.id !== 'f1');
  await s.api(admin, { method: 'POST', body: { action: 'save', id, revision: w2.body.revision, state: without, reason: '' } });
  assert.equal(s.store.db.prepare('SELECT COUNT(*) AS n FROM blobs').get().n, 0);
  await s.close();
});

test('e-posta: durum değişince ilgiliye Outlook üzerinden gider, işlemi yapana gitmez', async () => {
  const sent = [];
  const s = await start({ mailer: { name: 'Outlook', send: async (m) => { sent.push(m); return { accepted: true }; } } });
  const admin = (await s.login('deniz@sirket.test', { name: 'Deniz Yılmaz' })).cookie;
  const id = (await s.api(admin)).body.workspaces[0].id;
  await s.api(admin, { method: 'POST', body: { action: 'member', id, email: 'ece@sirket.test', name: 'Ece Kaya', department: '', role: 'editor', active: true, originalEmail: '' } });
  let w = await s.api(admin, { query: `?id=${id}` });
  let next = structuredClone(w.body.state);
  next.tasks.push({ id: 'm1', title: 'Rampa kontrolü', status: 'todo', assignees: ['ece@sirket.test'], createdBy: 'deniz@sirket.test' });
  await s.api(admin, { method: 'POST', body: { action: 'save', id, revision: w.body.revision, state: next, reason: '' } });
  w = await s.api(admin, { query: `?id=${id}` });
  next = structuredClone(w.body.state);
  next.tasks[0].status = 'doing';
  await s.api(admin, { method: 'POST', body: { action: 'save', id, revision: w.body.revision, state: next, reason: '' } });
  await s.app.flushMail();
  assert.deepEqual(sent.map((m) => [m.to, m.subject]), [
    ['ece@sirket.test', '[Pusula] İş atandı: Rampa kontrolü'],
    ['ece@sirket.test', '[Pusula] Durum değişti: Rampa kontrolü (Devam ediyor)'],
  ]);
  assert.match(sent[1].html, /Deniz Yılmaz işin durumunu değiştirdi/);
  assert.match(sent[1].html, new RegExp(`${s.base.replace(/[.:/]/g, '\\$&')}/\\?workspace=${id}&amp;task=m1`));
  await s.close();
});

test('güvenlik incelemesi: açık yönlendirme, giriş CSRF, hesap kimliği, kaynak başlığı, oturum kapatma', async () => {
  const s = await start();
  // '/\\evil.example': tarayıcı ters bölüyü / sayar → başka siteye gider (incelemede bulunan açık)
  for (const evil of ['/\\evil.example', '//evil.example', '/\t/evil.example', 'https://evil.example/', 'javascript:alert(1)']) {
    const r = await s.login('deniz@sirket.test', { returnTo: evil });
    assert.equal(r.status, 302);
    assert.equal(r.location, '/', `dönüş adresi reddedilmeli: ${evil}`);
  }
  assert.equal((await s.login('deniz@sirket.test', { returnTo: '/?workspace=a&task=b' })).location, '/?workspace=a&task=b');
  assert.equal((await s.login('deniz@sirket.test', { returnTo: '/%5Cevil.example' })).location, '/%5Cevil.example', 'kodlanmış hali aynı sitede kalır');
  // Giriş CSRF: tarayıcıda state çerezi yoksa geri dönüş kabul edilmez
  assert.equal((await s.login('deniz@sirket.test', { noLoginCookie: true })).status, 400);
  // Aynı adres, başka Microsoft hesabı
  const other = await s.login('deniz@sirket.test', { oid: 'baska-hesap' });
  assert.equal(other.status, 403);
  assert.match(other.text, /başka bir hesaba bağlı/);

  const admin = (await s.login('deniz@sirket.test')).cookie;
  const id = (await s.api(admin)).body.workspaces[0].id;
  const noOrigin = await fetch(`${s.base}/api/workspace`, { method: 'POST', headers: { Cookie: admin, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'read', id, notification: 'x' }) });
  assert.equal(noOrigin.status, 403, 'kaynak bilgisi olmayan POST reddedilir');
  const sameSite = await fetch(`${s.base}/api/workspace`, { method: 'POST', headers: { Cookie: admin, 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' }, body: JSON.stringify({ action: 'read', id, notification: 'x' }) });
  assert.equal(sameSite.status, 200);
  const weird = await s.api(admin, { method: 'POST', body: { action: 'save', id, revision: 0, state: null, reason: '' } });
  assert.equal(weird.status, 400);
  assert.equal(weird.body.error, 'İstek işlenemedi.', 'beklenmeyen hata ayrıntısı sızmaz');
  const ownerAttempt = await s.api(admin, { method: 'POST', body: { action: 'member', id, email: 'yeni@sirket.test', name: 'Yeni', role: 'owner', active: true, originalEmail: '' } });
  assert.equal(ownerAttempt.status, 403);

  // Oturum kapatma: GET yalnızca onay sayfası, POST kapatır
  const getLogout = await fetch(`${s.base}/auth/logout`, { headers: { Cookie: admin } });
  assert.match(await getLogout.text(), /method="post"/);
  assert.equal((await s.api(admin)).status, 200, 'GET ile oturum kapanmaz');
  await fetch(`${s.base}/auth/logout`, { method: 'POST', headers: { Cookie: admin, Origin: s.base } });
  assert.equal((await s.api(admin)).status, 401);

  // Oturum kimliği veritabanında açık tutulmaz
  const fresh = (await s.login('deniz@sirket.test')).cookie.split('=')[1];
  assert.equal(s.store.db.prepare('SELECT COUNT(*) n FROM sessions WHERE id = ?').get(fresh).n, 0);
  await s.close();
});

test('hareketsiz oturum düşer; PUSULA_ADMINS dışındaki yönetici ekip üyesine düşürülür', async () => {
  const s1 = await start({ env: { PUSULA_ADMINS: 'deniz@sirket.test,ece@sirket.test', SESSION_IDLE_MINUTES: '30' } });
  const ece = (await s1.login('ece@sirket.test')).cookie;
  assert.equal((await s1.api(ece)).body.workspaces[0].role, 'owner');
  s1.store.db.prepare('UPDATE sessions SET last_seen = ?').run(Date.now() - 31 * 60e3);
  assert.equal((await s1.api(ece)).status, 401, '30 dakika hareketsiz oturum geçersiz');
  await s1.close();

  const s2 = await start({ dir: s1.dir, env: { PUSULA_ADMINS: 'deniz@sirket.test' } });
  const ece2 = (await s2.login('ece@sirket.test')).cookie;
  assert.equal((await s2.api(ece2)).body.workspaces[0].role, 'editor', 'listeden çıkarılan yönetici ekip üyesi olur');
  await s2.close();

  const s3 = await start({ dir: s1.dir, env: { PUSULA_ADMINS: 'baska@sirket.test' } });
  const deniz = (await s3.login('deniz@sirket.test')).cookie;
  assert.equal((await s3.api(deniz)).body.workspaces[0].role, 'owner', 'çalışma alanı yöneticisiz bırakılmaz');
  await s3.close();
});

test('ayarlar: üretimde dev girişi ve http adres reddedilir; eksik Microsoft bilgisi bildirilir', () => {
  assert.match(loadConfig({ AUTH_MODE: 'dev', APP_URL: 'https://pusula.sirket.test/' }).errors.join(), /yalnızca APP_URL localhost/);
  assert.match(loadConfig({ APP_URL: 'http://pusula.sirket.test/', ENTRA_TENANT_ID: 't', ENTRA_CLIENT_ID: 'c', ENTRA_CLIENT_SECRET: 's' }).errors.join(), /https/, 'NODE_ENV olmadan da https zorunlu');
  assert.match(loadConfig({ NODE_ENV: 'production', AUTH_MODE: 'dev', APP_URL: 'https://p.test/' }).errors.join(), /üretimde/);
  assert.match(loadConfig({ NODE_ENV: 'production', APP_URL: 'http://p.test/', ENTRA_TENANT_ID: 't', ENTRA_CLIENT_ID: 'c', ENTRA_CLIENT_SECRET: 's' }).errors.join(), /https/);
  assert.match(loadConfig({ APP_URL: 'https://p.test/' }).errors.join(), /ENTRA_CLIENT_ID eksik/);
  assert.match(loadConfig({ APP_URL: 'https://p.test/pusula/', ENTRA_TENANT_ID: 't', ENTRA_CLIENT_ID: 'c', ENTRA_CLIENT_SECRET: 's' }).errors.join(), /kökü olmalı/);
  assert.deepEqual(loadConfig({ APP_URL: 'http://localhost:8080/', AUTH_MODE: 'dev' }).errors, []);
});

test('giriş hata sayfası adres çubuğundaki serbest metni yazmaz (sahte uyarı gösterilemez)', async () => {
  const s = await start();
  const sahte = 'Hesabınız askıya alındı. Hemen 0555 000 00 00 numarasını arayın';
  const r = await fetch(`${s.base}/auth/callback?error=access_denied&error_description=${encodeURIComponent(sahte)}`, { redirect: 'manual' });
  assert.equal(r.status, 400);
  const html = await r.text();
  assert.ok(!html.includes('askıya'), 'error_description sayfaya yazılmamalı');
  assert.match(html, /kod: access_denied/);
  const bozuk = await (await fetch(`${s.base}/auth/callback?error=${encodeURIComponent('<b>x</b> metin')}`, { redirect: 'manual' })).text();
  assert.ok(!bozuk.includes('metin') && !bozuk.includes('kod:'), 'biçimi tutmayan hata kodu gösterilmez');
  await s.close();
});

test('yetki matrisi (GH-002): başka ekibin işi okunamaz, değiştirilemez, silinemez; rol ve ekip değişikliği anında etkili', async () => {
  const s = await start();
  const admin = (await s.login('deniz@sirket.test')).cookie;
  const id = (await s.api(admin)).body.workspaces[0].id;
  const uye = (email, role, active = true, originalEmail = '') => s.api(admin, { method: 'POST', body: { action: 'member', id, email, name: email.split('@')[0], department: 'Depo', role, active, originalEmail } });
  for (const [e, r] of [['ece@sirket.test', 'editor'], ['mert@sirket.test', 'editor'], ['selin@sirket.test', 'viewer']]) assert.equal((await uye(e, r)).status, 200);
  const ece = (await s.login('ece@sirket.test')).cookie;
  const mert = (await s.login('mert@sirket.test')).cookie;
  const selin = (await s.login('selin@sirket.test')).cookie;

  // Yönetici iki ekip ve her ekibe bir iş kurar.
  let w = await s.api(admin, { query: `?id=${id}` });
  const st = structuredClone(w.body.state);
  st.teams.push({ id: 'A', name: 'Sevkiyat', members: ['ece@sirket.test'], leads: [], active: true });
  st.teams.push({ id: 'B', name: 'Mal kabul', members: ['mert@sirket.test'], leads: ['mert@sirket.test'], active: true });
  st.tasks.push({ id: 'tA', title: 'Sevkiyat işi', status: 'todo', teamId: 'A', createdBy: 'deniz@sirket.test' });
  st.tasks.push({ id: 'tB', title: 'Gizli mal kabul işi', status: 'todo', teamId: 'B', createdBy: 'deniz@sirket.test' });
  const kayit = await s.api(admin, { method: 'POST', body: { action: 'save', id, revision: w.body.revision, state: st, reason: '' } });
  assert.equal(kayit.status, 200, JSON.stringify(kayit.body));

  // 1) Okuma: Ece yalnız kendi ekibinin işini görür; B'nin işi, yorumu ve dosyası kapalı.
  const eceW = await s.api(ece, { query: `?id=${id}` });
  assert.deepEqual(eceW.body.state.tasks.map((t) => t.id), ['tA']);
  assert.ok(!JSON.stringify(eceW.body).includes('Gizli mal kabul'), 'başka ekibin iş başlığı yanıtta yok');
  assert.equal((await s.api(ece, { query: `?id=${id}&task=tB` })).status, 403);

  // 2) Değiştirme: görmediği işi gövdeye koyup değiştiremez.
  const sahte = structuredClone(eceW.body.state);
  sahte.tasks.push({ ...st.tasks.find((t) => t.id === 'tB'), title: 'Ece değiştirdi' });
  const degis = await s.api(ece, { method: 'POST', body: { action: 'save', id, revision: eceW.body.revision, state: sahte, reason: '' } });
  assert.equal(degis.status, 403, JSON.stringify(degis.body));
  // 3) Silme: görmediği iş, gövdeden çıkarılsa da silinmez (gizli kayıtlar korunur).
  const sil = structuredClone(eceW.body.state);
  sil.tasks = sil.tasks.filter((t) => t.id !== 'tB');
  const silR = await s.api(ece, { method: 'POST', body: { action: 'save', id, revision: eceW.body.revision, state: sil, reason: '' } });
  assert.equal(silR.status, 200);
  assert.ok((await s.api(admin, { query: `?id=${id}` })).body.state.tasks.some((t) => t.id === 'tB'), 'B işi yerinde');
  // 4) Başka ekibe iş açamaz, ekip tanımını değiştiremez, kendini B'ye ekleyemez.
  let eW = await s.api(ece, { query: `?id=${id}` });
  const yeniIs = structuredClone(eW.body.state);
  yeniIs.tasks.push({ id: 'tX', title: 'B ekibine sızma', status: 'todo', teamId: 'B', createdBy: 'ece@sirket.test' });
  const sizma = await s.api(ece, { method: 'POST', body: { action: 'save', id, revision: eW.body.revision, state: yeniIs, reason: '' } });
  assert.equal(sizma.status, 403, JSON.stringify(sizma.body));
  const ekip = structuredClone(eW.body.state);
  ekip.teams.find((t) => t.id === 'B').members.push('ece@sirket.test');
  assert.equal((await s.api(ece, { method: 'POST', body: { action: 'save', id, revision: eW.body.revision, state: ekip, reason: '' } })).status, 403);
  // 5) Yorum ve sayaç: erişemediği işe yorum yazamaz, sayaç başlatamaz.
  assert.equal((await s.api(ece, { method: 'POST', body: { action: 'comment', id, task: 'tB', body: 'merhaba', requestId: 'r1' } })).status, 403);
  assert.equal((await s.api(ece, { method: 'POST', body: { action: 'timer_start', id, task: 'tB' } })).status, 403);
  // 6) Yönetici işlemleri: üye/rol, bildirim kuralı, e-posta kuyruğu yalnız yönetici.
  assert.equal((await s.api(ece, { method: 'POST', body: { action: 'member', id, email: 'ece@sirket.test', name: 'ece', department: '', role: 'owner', active: true, originalEmail: 'ece@sirket.test' } })).status, 403);
  assert.equal((await s.api(ece, { method: 'POST', body: { action: 'policy', id, policy: {} } })).status, 403);
  // 7) Görüntüleyici hiçbir yazma işlemi yapamaz.
  const sW = await s.api(selin, { query: `?id=${id}` });
  assert.equal((await s.api(selin, { method: 'POST', body: { action: 'comment', id, task: 'tA', body: 'x', requestId: 'r2' } })).status, 403);
  assert.equal((await s.api(selin, { method: 'POST', body: { action: 'save', id, revision: sW.body.revision, state: sW.body.state, reason: '' } })).status, 403);
  // 8) Ekip lideri (Mert) kendi ekibini düzenler ama Ece'nin ekibine dokunamaz.
  const mW = await s.api(mert, { query: `?id=${id}` });
  const mA = structuredClone(mW.body.state);
  mA.teams.find((t) => t.id === 'A').members.push('mert@sirket.test');
  assert.equal((await s.api(mert, { method: 'POST', body: { action: 'save', id, revision: mW.body.revision, state: mA, reason: '' } })).status, 403);
  // 9) Ekipten çıkarılınca erişim anında kalkar (devir).
  w = await s.api(admin, { query: `?id=${id}` });
  const cikar = structuredClone(w.body.state);
  cikar.teams.find((t) => t.id === 'A').members = [];
  assert.equal((await s.api(admin, { method: 'POST', body: { action: 'save', id, revision: w.body.revision, state: cikar, reason: '' } })).status, 200);
  assert.deepEqual((await s.api(ece, { query: `?id=${id}` })).body.state.tasks.map((t) => t.id), []);
  assert.equal((await s.api(ece, { query: `?id=${id}&task=tA` })).status, 403);
  // 10) Pasifleştirilen üyenin oturumu düşer.
  assert.equal((await uye('mert@sirket.test', 'editor', false, 'mert@sirket.test')).status, 200);
  assert.equal((await s.api(mert)).status, 401);
  await s.close();
});

test('yetki tablosu (18 Ara): ekipsiz iş kişiye özel; yetki geçmişi yalnız yöneticiye, eski → yeni rolle', async () => {
  const s = await start();
  const admin = (await s.login('deniz@sirket.test')).cookie;
  const id = (await s.api(admin)).body.workspaces[0].id;
  for (const [email, role] of [['ece@sirket.test', 'editor'], ['mert@sirket.test', 'editor']]) {
    await s.api(admin, { method: 'POST', body: { action: 'member', id, email, name: email.split('@')[0], department: '', role, active: true, originalEmail: '' } });
  }
  const ece = (await s.login('ece@sirket.test')).cookie;
  const mert = (await s.login('mert@sirket.test')).cookie;
  // Ece ekip seçmeden kendine bir iş açar: Mert görmez, yönetici görür
  const w = await s.api(ece, { query: `?id=${id}` });
  const next = structuredClone(w.body.state);
  next.tasks.push({ id: 'kisisel', title: 'Kendi notum', status: 'todo', assignees: ['ece@sirket.test'], createdBy: 'ece@sirket.test' });
  assert.equal((await s.api(ece, { method: 'POST', body: { action: 'save', id, revision: w.body.revision, state: next, reason: '' } })).status, 200);
  const ids = async (c) => (await s.api(c, { query: `?id=${id}` })).body.state.tasks.map((t) => t.id);
  assert.ok((await ids(ece)).includes('kisisel'));
  assert.ok((await ids(admin)).includes('kisisel'));
  assert.ok(!(await ids(mert)).includes('kisisel'), 'ekipsiz iş alandaki herkese görünmez');
  assert.equal((await s.api(mert, { query: `?id=${id}&task=kisisel` })).status, 403);

  // Rol değişikliği ve pasifleştirme yetki geçmişine eski → yeni olarak düşer
  await s.api(admin, { method: 'POST', body: { action: 'member', id, email: 'mert@sirket.test', name: 'mert', department: '', role: 'viewer', active: false, originalEmail: 'mert@sirket.test' } });
  assert.equal((await s.api(ece, { query: `?id=${id}&audit=1` })).status, 403, 'üye yetki geçmişini göremez');
  const log = await s.api(admin, { query: `?id=${id}&audit=1` });
  assert.equal(log.status, 200);
  const details = log.body.audit.items.filter((r) => r.action === 'member').map((r) => r.detail);
  assert.ok(details.includes('mert@sirket.test · editor → viewer (pasif)'), JSON.stringify(details));
  assert.ok(details.includes('ece@sirket.test · yeni → editor'));
  assert.ok(log.body.audit.items.some((r) => r.action === 'login' && r.email === 'ece@sirket.test'));
  // Pasif yapılan kişinin oturumu düşer
  assert.equal((await s.api(mert, { query: `?id=${id}` })).status, 401);
  await s.close();
});

test('silme izi (19 Ara kararı A): alan yöneticisinin sildiği iş başlığıyla yetki geçmişine düşer; üye silemez', async () => {
  const s = await start();
  const admin = (await s.login('deniz@sirket.test')).cookie;
  const id = (await s.api(admin)).body.workspaces[0].id;
  await s.api(admin, { method: 'POST', body: { action: 'member', id, email: 'ece@sirket.test', name: 'ece', department: '', role: 'editor', active: true, originalEmail: '' } });
  const ece = (await s.login('ece@sirket.test')).cookie;
  const w = await s.api(ece, { query: `?id=${id}` });
  const next = structuredClone(w.body.state);
  next.tasks.push({ id: 'silinecek', title: 'Kişisel veri içeren kayıt', status: 'todo', assignees: ['ece@sirket.test'], createdBy: 'ece@sirket.test' });
  assert.equal((await s.api(ece, { method: 'POST', body: { action: 'save', id, revision: w.body.revision, state: next, reason: '' } })).status, 200);
  const del = async (cookie) => {
    const cur = await s.api(cookie, { query: `?id=${id}` });
    const base = cur.body.state.tasks.find((t) => t.id === 'silinecek');
    return s.api(cookie, { method: 'POST', body: { action: 'patch', id, patch: { tasks: [{ id: 'silinecek', base, next: null }] }, reason: '' } });
  };
  assert.equal((await del(ece)).status, 403, 'yetki hatası 403');
  assert.equal((await del(admin)).status, 200);
  const log = await s.api(admin, { query: `?id=${id}&audit=1` });
  const rows = log.body.audit.items.filter((r) => r.action === 'delete');
  assert.deepEqual(rows.map((r) => [r.email, r.detail]), [['deniz@sirket.test', 'task · Kişisel veri içeren kayıt']]);
  await s.close();
});

test('pasife alınan kişi yeniden etkinleştirilince eski oturumu canlanmaz (PUS-03)', async () => {
  const s = await start();
  const admin = (await s.login('deniz@sirket.test')).cookie;
  const id = (await s.api(admin)).body.workspaces[0].id;
  const uye = (email, active, originalEmail) => s.api(admin, { method: 'POST', body: { action: 'member', id, email, name: 'Dış', department: '', role: 'editor', active, originalEmail } });
  await uye('dis@sirket.test', true, '');
  const eski = (await s.login('dis@sirket.test')).cookie;
  assert.equal((await s.api(eski)).status, 200);
  // Kaybolan telefon: kişi arada hiç istek yapmadan pasife alınıp hemen açılır (eskiden oturum bu durumda silinmiyordu)
  await uye('dis@sirket.test', false, 'dis@sirket.test');
  await uye('dis@sirket.test', true, 'dis@sirket.test');
  assert.equal((await s.api(eski)).status, 401, 'eski çerez geçersiz');
  const yeni = (await s.login('dis@sirket.test')).cookie;
  assert.equal((await s.api(yeni)).status, 200, 'yeniden giriş yapılabilir');
  // Yalnız ad ya da rol düzeltmesi kimsenin oturumunu kapatmaz; yöneticininki de durur
  await s.api(admin, { method: 'POST', body: { action: 'member', id, email: 'dis@sirket.test', name: 'Dış Ekip', department: 'Sevk', role: 'viewer', active: true, originalEmail: 'dis@sirket.test' } });
  assert.equal((await s.api(yeni)).status, 200);
  assert.equal((await s.api(admin)).status, 200);
  await s.close();
});

test('iki alanda üye olan kişi birinde pasife alınınca öteki alandaki oturumu sürer (PUS-03)', async () => {
  const s = await start();
  const admin = (await s.login('deniz@sirket.test')).cookie;
  const id = (await s.api(admin)).body.workspaces[0].id;
  const ikinci = await s.api(admin, { method: 'POST', body: { action: 'create', name: 'İkinci Depo' } });
  assert.equal(ikinci.status, 200, JSON.stringify(ikinci.body));
  const id2 = (await s.api(admin)).body.workspaces.find((w) => w.id !== id).id;
  const uye = (wsId, active, originalEmail) => s.api(admin, { method: 'POST', body: { action: 'member', id: wsId, email: 'ece@sirket.test', name: 'Ece', department: '', role: 'editor', active, originalEmail } });
  await uye(id, true, '');
  await uye(id2, true, '');
  const ece = (await s.login('ece@sirket.test')).cookie;
  await uye(id, false, 'ece@sirket.test');
  assert.equal((await s.api(ece)).status, 200);
  await uye(id2, false, 'ece@sirket.test');
  await uye(id2, true, 'ece@sirket.test');
  assert.equal((await s.api(ece)).status, 401, 'son üyeliği de kapanınca oturum silinir');
  await s.close();
});

test('sekme başka hesapla açıldıysa istek yeni kişi adına işlenmez: 409, kayıt yok (1 Ocak 2027)', async () => {
  const s = await start();
  const admin = (await s.login('deniz@sirket.test')).cookie;
  const ws = (await s.api(admin)).body.workspaces[0];
  await s.api(admin, { method: 'POST', body: { action: 'member', id: ws.id, email: 'ece@sirket.test', name: 'Ece', department: '', role: 'editor', active: true, originalEmail: '' } });
  // Aynı tarayıcıda Ece girdi: çerez artık onun, eski sekme hâlâ Deniz'in adını taşıyor
  const ece = (await s.login('ece@sirket.test')).cookie;
  const sekme = (email) => ({ 'X-Pusula-Hesap': encodeURIComponent(email) });
  const tercih = () => s.api(admin, { query: '?id=' + ws.id }).then((r) => r.body.members.find((m) => m.email === 'ece@sirket.test').mail_enabled);
  const once = await tercih();
  const istek = (headers) => s.api(ece, { method: 'POST', headers, body: { action: 'preferences', id: ws.id, mailEnabled: false, notifySelf: false } });
  const red = await istek(sekme('deniz@sirket.test'));
  assert.equal(red.status, 409);
  assert.equal(red.body.hesapDegisti, true);
  assert.equal(await tercih(), once, 'hiçbir şey yazılmadı');
  const oku = await s.api(ece, { headers: sekme('deniz@sirket.test') });
  assert.equal(oku.status, 409, 'okuma da yeni kişinin verisini eski sekmeye vermez');
  assert.equal(oku.body.workspaces, undefined);
  assert.equal((await fetch(`${s.base}/api/feedback`, { method: 'POST', headers: { Cookie: ece, Origin: s.base, 'Content-Type': 'application/json', ...sekme('deniz@sirket.test') }, body: '{"rating":5}' })).status, 409);
  // Doğru hesap, başlıksız eski istemci ve bozuk başlık kırılmaz; açılış ucu yeni hesabı söyler
  for (const headers of [sekme('ece@sirket.test'), {}, { 'X-Pusula-Hesap': '%' }]) assert.equal((await istek(headers)).status, 200, JSON.stringify(headers));
  assert.notEqual(await tercih(), once);
  assert.equal((await (await fetch(s.base + '/api/session', { headers: { Cookie: ece, ...sekme('deniz@sirket.test') } })).json()).user, 'ece@sirket.test');
  await s.close();
});
