// Pusula OAuth yetkilendirme sunucusu: Claude gibi MCP istemcilerinin kullanıcı adına /mcp'ye bağlanması için.
//
// Neden gerekli? claude.ai'deki "özel bağlayıcı" sabit bir anahtar kabul etmez; MCP standardındaki
// OAuth 2.1 akışını bekler. Akış (MCP Authorization, 2025-06-18):
//
//   1) Claude /mcp'ye anahtarsız gider → 401 + "yetkiyi şuradan öğren" (WWW-Authenticate: resource_metadata)
//   2) /.well-known/oauth-protected-resource → "yetkilendirme sunucusu bu adres"
//   3) /.well-known/oauth-authorization-server → uç noktaların listesi
//   4) /oauth/register → Claude kendini istemci olarak kaydeder (Dynamic Client Registration, RFC 7591)
//   5) /oauth/authorize → kullanıcı Pusula'ya NORMAL yoldan girer (Google/Microsoft), izin ekranında "İzin ver"e basar
//   6) /oauth/token → Claude tek kullanımlık kodu, PKCE doğrulayıcısıyla birlikte erişim anahtarına çevirir
//   7) /mcp → Authorization: Bearer <erişim anahtarı>
//
// Güvenlik kararları:
//   - PKCE (S256) zorunlu: kod çalınsa bile doğrulayıcı olmadan kullanılamaz.
//   - Yönlendirme adresi kayıttakiyle birebir aynı olmalı; yalnızca https (ya da localhost).
//   - Anahtarlar veritabanında açık tutulmaz, SHA-256 özetleri saklanır (oturumlarla aynı kural).
//   - Erişim anahtarı 1 saat, yenileme anahtarı 30 gün; her yenilemede yenileme anahtarı değişir (rotation).
//   - Anahtar yalnızca bu sunucunun /mcp adresi için geçerlidir (resource, RFC 8707).
//   - İzin ekranı, onaydan sonra hangi adrese dönüleceğini gösterir: sahte adlı bir istemciyi fark etmek için.
//   - Kişi Pusula'dan çıkarılırsa anahtarı da çalışmaz (/mcp her istekte üyeliği kontrol eder).
//   - Kapsam (Aralık 2026): izin ekranında kullanıcı bağlantıyı seçtiği çalışma alanlarıyla sınırlayabilir ve
//     "yalnız okuma" seçebilir. Seçim izin kaydına (oauth_grants) yazılır; yenilenen anahtar aynı izne bağlı kaldığı
//     için aynı kapsamı taşır. Kapsam kaydı olmayan (bu özellikten önce kurulmuş) bağlantılar eskisi gibi çalışır:
//     bütün alanlar, okuma + yazma. Uygulama: server/mcp.js → scopedService.
import { saatDilimi } from '../src/shared/saat-dilimi.js';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const ACCESS_TTL = 3600e3;
const REFRESH_TTL = 30 * 864e5;
const CODE_TTL = 10 * 60e3;
const PENDING_TTL = 10 * 60e3;
const MAX_CLIENTS = 500;
const UNUSED_CLIENT_MS = 60 * 60 * 1000;

const token = () => randomBytes(32).toString('base64url');
const hash = (value) => createHash('sha256').update(String(value)).digest('base64url');
const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * Bağlantının kapsamı. `workspaces: null` bütün çalışma alanları demektir (sonradan katılınanlar dahil);
 * dizi ise yalnız o alanlar. `readOnly`: yazma araçları kapalı.
 * @typedef {{ workspaces: string[]|null, readOnly: boolean }} GrantScope
 */
export const FULL_SCOPE = Object.freeze({ workspaces: null, readOnly: false });

/** Veritabanı satırından kapsam; bozuk ya da boş kayıt tam kapsam DEĞİL, hiçbir alan sayılır (yanlışlıkla genişlemesin). */
export function grantScope(row) {
  if (!row || (row.workspaces == null && row.read_only == null)) return FULL_SCOPE;
  let workspaces = null;
  if (row.workspaces != null) {
    try {
      const list = JSON.parse(row.workspaces);
      workspaces = Array.isArray(list) ? list.map(String) : [];
    } catch {
      workspaces = [];
    }
  }
  return { workspaces, readOnly: !!row.read_only };
}

/** Yönlendirme adresi: https ya da yerel geliştirme (http://localhost, 127.0.0.1); parça (#) yok. */
export function validRedirectUri(value) {
  try {
    const url = new URL(value);
    if (url.hash || url.username || url.password) return false;
    if (url.protocol === 'https:') return true;
    return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch {
    return false;
  }
}

/**
 * @param {object} o
 * @param {import('node:sqlite').DatabaseSync} o.db
 * @param {string} o.origin       uygulamanın kök adresi (https://pusula.ysfdurak.com)
 * @param {string} o.basePath
 * @param {(req) => {email: string, name: string}|null} o.session   tarayıcı oturumu (çerez)
 * @param {(email: string) => boolean} o.isAllowed                    Pusula üyesi mi
 * @param {object} o.http         app.js yardımcıları: headers, json, page, redirect, readBody
 * @param {(email, action, detail) => void} o.audit
 * @param {() => number} [o.now]
 * @param {(email: string) => {id: string, name: string}[]} [o.workspacesOf]  izin ekranında seçilecek çalışma alanları
 */
export function createOAuthServer({ db, origin, basePath = '', session, isAllowed, http, audit, now = () => Date.now(), tools = {}, workspacesOf = () => [] }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS oauth_clients (id TEXT PRIMARY KEY, name TEXT NOT NULL, redirect_uris TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS oauth_pending (id TEXT PRIMARY KEY, email TEXT NOT NULL, params TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS oauth_codes (hash TEXT PRIMARY KEY, client_id TEXT NOT NULL, email TEXT NOT NULL, redirect_uri TEXT NOT NULL,
      challenge TEXT NOT NULL, resource TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS oauth_tokens (hash TEXT PRIMARY KEY, kind TEXT NOT NULL, client_id TEXT NOT NULL, email TEXT NOT NULL,
      resource TEXT NOT NULL, grant_id TEXT NOT NULL, expires INTEGER NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS oauth_usage (grant_id TEXT NOT NULL, time INTEGER NOT NULL, tool TEXT);
    CREATE INDEX IF NOT EXISTS oauth_usage_grant ON oauth_usage (grant_id, time);
    CREATE TABLE IF NOT EXISTS oauth_grants (grant_id TEXT PRIMARY KEY, email TEXT NOT NULL, workspaces TEXT, read_only INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL);
  `);
  // Göç: izin kodu, kullanıcının seçtiği kapsamı anahtar verilene kadar taşır. Eski veritabanında sütun yoksa eklenir;
  // SQLite'ta boş (NULL) sütun eklemek yalnız şemayı değiştirir, tabloyu yeniden yazmaz. Eski kodlar (NULL) tam kapsam sayılır.
  if (!db.prepare('PRAGMA table_info(oauth_codes)').all().some((c) => c.name === 'scope')) db.exec('ALTER TABLE oauth_codes ADD COLUMN scope TEXT');

  const issuer = origin + basePath;
  const resource = issuer + '/mcp';
  const resourceMetadataUrl = issuer + '/.well-known/oauth-protected-resource';
  const { headers, json, page, redirect, readBody } = http;

  // Bu uç noktaları tarayıcıdaki MCP istemcileri (ör. MCP Inspector) de çağırır; çerez kullanılmadığı için herkese açık CORS güvenlidir.
  function cors(res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, MCP-Protocol-Version');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  }
  const oauthError = (res, status, error, description) => json(res, status, { error, error_description: description });

  const getClient = (id) => {
    const row = id ? db.prepare('SELECT id, name, redirect_uris FROM oauth_clients WHERE id = ?').get(String(id)) : null;
    return row ? { id: row.id, name: row.name, redirectUris: JSON.parse(row.redirect_uris) } : null;
  };

  function issueTokens(clientId, email, grantId) {
    const access = token();
    const refresh = token();
    const t = now();
    const insert = db.prepare('INSERT INTO oauth_tokens (hash, kind, client_id, email, resource, grant_id, expires, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    insert.run(hash(access), 'access', clientId, email, resource, grantId, t + ACCESS_TTL, t);
    insert.run(hash(refresh), 'refresh', clientId, email, resource, grantId, t + REFRESH_TTL, t);
    return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL / 1000, refresh_token: refresh };
  }

  /**
   * Erişim anahtarını doğrular; geçerliyse kullanıcının e-postası, izin kimliği ve kapsamı.
   * Kapsam izin kaydından okunur; kaydı olmayan eski izin tam kapsamlıdır (geriye dönük uyum).
   */
  function verifyAccessToken(value) {
    if (!value) return null;
    const row = db
      .prepare(
        "SELECT t.email, t.client_id, t.resource, t.grant_id, t.expires, g.workspaces, g.read_only FROM oauth_tokens t LEFT JOIN oauth_grants g ON g.grant_id = t.grant_id WHERE t.hash = ? AND t.kind = 'access'",
      )
      .get(hash(value));
    if (!row || row.expires <= now() || row.resource !== resource) return null;
    return { email: row.email, clientId: row.client_id, grantId: row.grant_id, scope: grantScope(row) };
  }

  /**
   * Bağlantının kullanımını yazar: araç çağrısıysa aracın adı, değilse (bağlanma, araç listesi) yalnız zaman.
   * Bağlantı başına son 50 kayıt tutulur; ardışık araçsız istekler tek satırda birleşir. Argümanlar yazılmaz.
   */
  function recordUse(grantId, tool = null) {
    if (!grantId) return;
    const t = now();
    const last = db.prepare('SELECT rowid, tool FROM oauth_usage WHERE grant_id = ? ORDER BY time DESC, rowid DESC LIMIT 1').get(grantId);
    if (!tool && last && !last.tool) db.prepare('UPDATE oauth_usage SET time = ? WHERE rowid = ?').run(t, last.rowid);
    else db.prepare('INSERT INTO oauth_usage (grant_id, time, tool) VALUES (?, ?, ?)').run(grantId, t, tool ? String(tool).slice(0, 60) : null);
    db.prepare('DELETE FROM oauth_usage WHERE grant_id = ? AND rowid NOT IN (SELECT rowid FROM oauth_usage WHERE grant_id = ? ORDER BY time DESC, rowid DESC LIMIT 50)').run(grantId, grantId);
  }

  function purge() {
    const t = now();
    db.prepare('DELETE FROM oauth_tokens WHERE expires <= ?').run(t);
    db.prepare('DELETE FROM oauth_codes WHERE created <= ?').run(t - CODE_TTL);
    db.prepare('DELETE FROM oauth_pending WHERE created <= ?').run(t - PENDING_TTL);
    // Anahtarı kalmayan izinlerin kapsam kaydı. Anahtarı olan iznin kaydı asla silinmez: silinseydi o bağlantı
    // "kapsam kaydı yok = eski bağlantı = tam kapsam" sayılıp genişlerdi.
    db.prepare('DELETE FROM oauth_grants WHERE grant_id NOT IN (SELECT grant_id FROM oauth_tokens)').run();
  }

  // --- Uç noktalar -------------------------------------------------------------

  function protectedResourceMetadata(res) {
    cors(res);
    return json(res, 200, { resource, authorization_servers: [issuer], bearer_methods_supported: ['header'], resource_name: 'Pusula' });
  }

  function authorizationServerMetadata(res) {
    cors(res);
    return json(res, 200, {
      issuer,
      authorization_endpoint: issuer + '/oauth/authorize',
      token_endpoint: issuer + '/oauth/token',
      registration_endpoint: issuer + '/oauth/register',
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      authorization_response_iss_parameter_supported: true,
    });
  }

  /** İstemci kaydı (RFC 7591). Açık kayıt standarttır; asıl koruma kullanıcının izin ekranıdır. */
  async function register(req, res) {
    cors(res);
    let body;
    try {
      body = await readBody(req, 'json');
    } catch {
      return oauthError(res, 400, 'invalid_client_metadata', 'Geçersiz istek gövdesi.');
    }
    const uris = body.redirect_uris;
    if (!Array.isArray(uris) || !uris.length || uris.length > 5 || !uris.every((u) => typeof u === 'string' && u.length <= 500 && validRedirectUri(u))) {
      return oauthError(res, 400, 'invalid_redirect_uri', 'redirect_uris: 1-5 adet https (ya da localhost) adresi gerekli.');
    }
    if (body.token_endpoint_auth_method && body.token_endpoint_auth_method !== 'none') {
      return oauthError(res, 400, 'invalid_client_metadata', 'Yalnızca açık istemci (token_endpoint_auth_method: none) desteklenir; PKCE zorunludur.');
    }
    // Hiç kullanılmamış (kod ya da anahtar almamış) ve bir saatten eski kayıtlar silinir. Böylece sınır
    // otomatik kayıtlarla kalıcı olarak doldurulamaz; Claude'un yeni bağlantısı en geç bir saat sonra yeniden açılır.
    db.prepare(`DELETE FROM oauth_clients WHERE created < ? AND id NOT IN (SELECT client_id FROM oauth_tokens)
      AND id NOT IN (SELECT client_id FROM oauth_codes)`).run(now() - UNUSED_CLIENT_MS);
    if (db.prepare('SELECT COUNT(*) AS n FROM oauth_clients').get().n >= MAX_CLIENTS) {
      return oauthError(res, 400, 'invalid_client_metadata', 'İstemci kaydı sınırına ulaşıldı.');
    }
    const name = String(body.client_name || 'MCP istemcisi').replace(/[\u0000-\u001f]/g, '').slice(0, 80);
    const id = token();
    db.prepare('INSERT INTO oauth_clients (id, name, redirect_uris, created) VALUES (?, ?, ?, ?)').run(id, name, JSON.stringify(uris), now());
    return json(res, 201, {
      client_id: id,
      client_id_issued_at: Math.floor(now() / 1000),
      client_name: name,
      redirect_uris: uris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    });
  }

  /** GET /oauth/authorize: parametreleri doğrula, giriş iste, izin ekranını göster. */
  function authorizeGet(req, res, url) {
    const p = Object.fromEntries(url.searchParams);
    const client = getClient(p.client_id);
    // İstemci ya da yönlendirme adresi geçersizse hiçbir yere yönlendirilmez (açık yönlendirmeye karşı)
    if (!client) return page(res, 400, 'Bağlantı isteği geçersiz', 'Bu uygulama Pusula\'da kayıtlı değil. Bağlantıyı uygulamadan yeniden başlat.');
    if (!client.redirectUris.includes(p.redirect_uri)) return page(res, 400, 'Bağlantı isteği geçersiz', 'Dönüş adresi uygulamanın kaydıyla eşleşmiyor.');
    const fail = (error, description) => {
      const back = new URL(p.redirect_uri);
      back.searchParams.set('error', error);
      back.searchParams.set('error_description', description);
      if (p.state) back.searchParams.set('state', p.state);
      back.searchParams.set('iss', issuer);
      return redirect(res, back.toString());
    };
    if (p.response_type !== 'code') return fail('unsupported_response_type', 'Yalnızca response_type=code desteklenir.');
    if (!p.code_challenge || p.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(p.code_challenge)) {
      return fail('invalid_request', 'PKCE (S256) zorunlu.');
    }
    if (p.resource && p.resource.replace(/\/$/, '') !== resource) return fail('invalid_target', 'Bu anahtar yalnızca Pusula MCP adresi için verilebilir.');

    const user = session(req);
    if (!user) return redirect(res, `${basePath}/auth/login?return_to=${encodeURIComponent(url.pathname.slice(basePath.length) + url.search)}`);
    if (!isAllowed(user.email)) return page(res, 403, 'Pusula erişimin yok', `${user.email} hesabı Pusula'ya eklenmemiş. Ekibinin Pusula yöneticisinden seni eklemesini iste.`);

    const id = token();
    const params = { client_id: client.id, redirect_uri: p.redirect_uri, code_challenge: p.code_challenge, state: p.state || '' };
    db.prepare('INSERT INTO oauth_pending (id, email, params, created) VALUES (?, ?, ?, ?)').run(id, user.email, JSON.stringify(params), now());
    return consentPage(res, { client, user, id, redirectUri: p.redirect_uri });
  }

  /**
   * İzin ekranı. Kapsam seçimi betiksiz çalışır (CSP betiğe izin vermez): her çalışma alanı için bir onay kutusu,
   * hepsi işaretli gelir. Hepsi işaretli kalırsa kapsam "bütün alanlar" olur (sonradan katılınanlar dahil, eski davranış);
   * biri kaldırılırsa bağlantı yalnız işaretlilerle sınırlanır. Hata olursa (hiç alan seçilmedi) aynı istekle yeniden çizilir.
   */
  function consentPage(res, { client, user, id, redirectUri, error = '', selected = null, readOnly = false }) {
    const target = new URL(redirectUri).host;
    // form-action, formun gönderildiği adresle birlikte ardından gelen yönlendirmeyi de kapsar (Chrome):
    // onaydan sonra uygulamanın dönüş adresine (ör. claude.ai) gidilebilmesi için o kaynak da izinli olmalı.
    const backOrigin = new URL(redirectUri).origin;
    const spaces = workspacesOf(user.email);
    const box = 'display:flex;gap:8px;align-items:flex-start;margin:4px 0';
    const spaceList = spaces.length
      ? `<fieldset style="border:1px solid #e6eae1;border-radius:8px;margin:0 0 12px;padding:10px 12px"><legend style="font-weight:bold;padding:0 4px">Hangi çalışma alanları?</legend>
${spaces
  .map((w) => `<label style="${box}"><input type="checkbox" name="alan:${escapeHtml(w.id)}" value="1"${!selected || selected.includes(w.id) ? ' checked' : ''}><span>${escapeHtml(w.name)}</span></label>`)
  .join('\n')}
<p style="margin:6px 0 0;font-size:13px;color:#5d6f66">Hepsi işaretli kalırsa sonradan katıldığın alanlar da dahil olur. İşaretini kaldırdığın alanı bu uygulama göremez ve değiştiremez.</p></fieldset>`
      : '';
    headers(res, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${backOrigin}; frame-ancestors 'none'`,
    });
    res.statusCode = error ? 400 : 200;
    return res.end(`<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Bağlantı izni · Pusula</title></head>
<body style="font-family:Segoe UI,Arial,sans-serif;background:#f7f8f4;color:#243c33;display:grid;place-items:center;min-height:90vh;margin:0">
<form method="post" action="${basePath}/oauth/authorize" style="max-width:460px;background:#fff;border:1px solid #e6eae1;border-radius:10px;padding:28px;line-height:1.5">
<p style="font-weight:bold;margin:0 0 12px">pusula.</p>
<h1 style="font-size:20px;margin:0 0 8px"><b>${escapeHtml(client.name)}</b> Pusula hesabına bağlanmak istiyor</h1>
<p style="margin:0 0 12px">Hesap: <b>${escapeHtml(user.email)}</b></p>
${error ? `<p role="alert" style="margin:0 0 12px;padding:8px 10px;border-radius:6px;background:#fdecea;color:#8a1f11">${escapeHtml(error)}</p>` : ''}
<p style="margin:0 0 6px">İzin verirsen bu uygulama senin yetkilerinle:</p>
<ul style="margin:0 0 12px;padding-left:20px"><li>görebildiğin işleri, ekip ve proje durumunu okuyabilir,</li><li>iş açabilir; durum, termin, sorumlu ve kontrol listesini değiştirebilir, yorum ekleyebilir.</li></ul>
<p style="margin:0 0 12px">Üye ve rol yönetimi, çalışma kuralları, silme ve ekler <b>yapılamaz</b>.</p>
${spaceList}
<label style="${box};margin:0 0 4px"><input type="checkbox" name="yalniz_okuma" value="1"${readOnly ? ' checked' : ''}><span><b>Yalnız okuma</b></span></label>
<p style="margin:0 0 16px;font-size:13px;color:#5d6f66;padding-left:24px">İşaretlersen uygulama yalnız okur: iş açamaz, durum, termin, sorumlu ve kontrol listesini değiştiremez, yorum yazamaz.</p>
<p style="margin:0 0 16px;font-size:13px;color:#5d6f66">Onaydan sonra <b>${escapeHtml(target)}</b> adresine döneceksin. Bu adresi tanımıyorsan izin verme.</p>
<input type="hidden" name="id" value="${id}"><input type="hidden" name="kapsam_formu" value="1">
<button type="submit" name="decision" value="allow" style="background:#2c6549;color:#fff;border:0;border-radius:6px;padding:10px 18px;font-weight:bold;cursor:pointer">İzin ver</button>
<button type="submit" name="decision" value="deny" style="margin-left:8px;background:transparent;border:1px solid #c9d1c4;border-radius:6px;padding:10px 18px;cursor:pointer">Vazgeç</button>
<p style="margin:16px 0 0;font-size:12px;color:#5d6f66">Bağlantıları <a href="${basePath}/oauth/baglantilar" style="color:#2c6549">Bağlı uygulamalar</a> sayfasından kaldırabilirsin.</p>
</form></body></html>`);
  }

  /**
   * Formdaki kapsam seçimi. Yalnız kullanıcının şu an üyesi olduğu alanlar kabul edilir (form güvenilmez).
   * Dönüş: { scope } ya da { error }. Bütün alanlar seçiliyse workspaces: null (bütün alanlar, eski davranış).
   */
  function scopeFromForm(form, email) {
    // Kapsam alanı olmayan form: güncellemeden önce açılmış izin ekranı (eski sürümün formu). Eski davranış: tam kapsam.
    if (form.kapsam_formu !== '1') return { scope: { workspaces: null, readOnly: false }, chosen: [], readOnly: false };
    const spaces = workspacesOf(email).map((w) => w.id);
    const chosen = spaces.filter((wsId) => form['alan:' + wsId] === '1');
    const readOnly = form.yalniz_okuma === '1';
    if (spaces.length && !chosen.length) return { error: 'En az bir çalışma alanı seç.', chosen, readOnly };
    return { scope: { workspaces: chosen.length === spaces.length ? null : chosen, readOnly }, chosen, readOnly };
  }

  /** POST /oauth/authorize: kullanıcının kararı. Bekleyen istek oturumdaki kişiye bağlıdır ve tek kullanımlıktır. */
  async function authorizePost(req, res) {
    const requestOrigin = req.headers.origin;
    if (requestOrigin && requestOrigin !== origin) return page(res, 403, 'İstek reddedildi', 'İstek başka bir siteden geldi.');
    const user = session(req);
    if (!user) return page(res, 401, 'Oturum bulunamadı', 'Bağlantıyı uygulamadan yeniden başlat.');
    const form = await readBody(req, 'form');
    const pendingId = String(form.id || '');
    const row = db.prepare('SELECT email, params, created FROM oauth_pending WHERE id = ?').get(pendingId);
    if (!row || row.email !== user.email || row.created <= now() - PENDING_TTL) {
      // Başkasının isteği de tüketilir: çalınan bir izin kimliği ikinci kez denenemez.
      db.prepare('DELETE FROM oauth_pending WHERE id = ?').run(pendingId);
      return page(res, 400, 'İzin isteğinin süresi doldu', 'Bağlantıyı uygulamadan yeniden başlat.');
    }
    const p = JSON.parse(row.params);
    const back = new URL(p.redirect_uri);
    if (p.state) back.searchParams.set('state', p.state);
    back.searchParams.set('iss', issuer);
    if (form.decision !== 'allow') {
      db.prepare('DELETE FROM oauth_pending WHERE id = ?').run(pendingId);
      back.searchParams.set('error', 'access_denied');
      back.searchParams.set('error_description', 'Kullanıcı izin vermedi.');
      return redirect(res, back.toString());
    }
    const choice = scopeFromForm(form, user.email);
    if (choice.error) {
      // Bekleyen istek silinmez: kullanıcı seçimini düzeltip aynı formdan yeniden gönderir.
      const client = getClient(p.client_id);
      if (!client) return page(res, 400, 'Bağlantı isteği geçersiz', 'Bağlantıyı uygulamadan yeniden başlat.');
      return consentPage(res, { client, user, id: pendingId, redirectUri: p.redirect_uri, error: choice.error, selected: choice.chosen, readOnly: choice.readOnly });
    }
    db.prepare('DELETE FROM oauth_pending WHERE id = ?').run(pendingId);
    const code = token();
    db.prepare('INSERT INTO oauth_codes (hash, client_id, email, redirect_uri, challenge, resource, created, scope) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(hash(code), p.client_id, user.email, p.redirect_uri, p.code_challenge, resource, now(), JSON.stringify(choice.scope));
    const { workspaces, readOnly } = choice.scope;
    audit(user.email, 'oauth_grant', `${getClient(p.client_id)?.name || p.client_id} · ${workspaces ? workspaces.length + ' alan' : 'tüm alanlar'}${readOnly ? ' · yalnız okuma' : ''}`);
    back.searchParams.set('code', code);
    return redirect(res, back.toString());
  }

  /** POST /oauth/token: kod → anahtar ya da yenileme. */
  async function tokenEndpoint(req, res) {
    cors(res);
    res.setHeader('Pragma', 'no-cache');
    let form;
    try {
      form = await readBody(req, 'form');
    } catch {
      return oauthError(res, 400, 'invalid_request', 'Geçersiz istek gövdesi.');
    }
    const client = getClient(form.client_id);
    if (!client) return oauthError(res, 401, 'invalid_client', 'İstemci tanınmadı.');
    if (form.resource && form.resource.replace(/\/$/, '') !== resource) return oauthError(res, 400, 'invalid_target', 'Geçersiz resource.');

    if (form.grant_type === 'authorization_code') {
      const key = hash(form.code || '');
      const row = db.prepare('SELECT client_id, email, redirect_uri, challenge, created, scope FROM oauth_codes WHERE hash = ?').get(key);
      db.prepare('DELETE FROM oauth_codes WHERE hash = ?').run(key); // tek kullanımlık: başarısız denemede de silinir
      if (!row || row.client_id !== client.id || row.created <= now() - CODE_TTL) return oauthError(res, 400, 'invalid_grant', 'Kod geçersiz ya da süresi dolmuş.');
      if (row.redirect_uri !== form.redirect_uri) return oauthError(res, 400, 'invalid_grant', 'Dönüş adresi eşleşmiyor.');
      const expected = Buffer.from(row.challenge);
      const actual = Buffer.from(createHash('sha256').update(String(form.code_verifier || '')).digest('base64url'));
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return oauthError(res, 400, 'invalid_grant', 'PKCE doğrulaması başarısız.');
      if (!isAllowed(row.email)) return oauthError(res, 400, 'invalid_grant', 'Kullanıcının Pusula erişimi yok.');
      const grantId = token();
      // Kapsam izin kaydına yazılır; yenileme aynı grant_id'yi taşıdığı için yeni anahtarlar da aynı kapsamda kalır.
      if (row.scope) {
        let chosen = null;
        try {
          chosen = JSON.parse(row.scope);
        } catch {}
        const workspaces = chosen && Array.isArray(chosen.workspaces) ? JSON.stringify(chosen.workspaces.map(String)) : null;
        db.prepare('INSERT INTO oauth_grants (grant_id, email, workspaces, read_only, created) VALUES (?, ?, ?, ?, ?)')
          .run(grantId, row.email, workspaces, chosen?.readOnly ? 1 : 0, now());
      }
      return json(res, 200, issueTokens(client.id, row.email, grantId));
    }

    if (form.grant_type === 'refresh_token') {
      const key = hash(form.refresh_token || '');
      const row = db.prepare("SELECT client_id, email, grant_id, expires FROM oauth_tokens WHERE hash = ? AND kind = 'refresh'").get(key);
      if (!row || row.client_id !== client.id || row.expires <= now()) return oauthError(res, 400, 'invalid_grant', 'Yenileme anahtarı geçersiz.');
      if (!isAllowed(row.email)) return oauthError(res, 400, 'invalid_grant', 'Kullanıcının Pusula erişimi yok.');
      // Yenileme anahtarı her kullanımda değişir; eski erişim anahtarları da kapanır.
      db.prepare('DELETE FROM oauth_tokens WHERE grant_id = ?').run(row.grant_id);
      return json(res, 200, issueTokens(client.id, row.email, row.grant_id));
    }
    return oauthError(res, 400, 'unsupported_grant_type', 'Desteklenen: authorization_code, refresh_token.');
  }

  /** Kişinin bütün Claude bağlantıları kapanır (bekleyen izin ekranı ve kod dahil). Kapanan bağlantı sayısını döner. */
  function revokeForEmail(email) {
    const grants = db.prepare('SELECT DISTINCT grant_id FROM oauth_tokens WHERE email = ?').all(email);
    db.prepare('DELETE FROM oauth_pending WHERE email = ?').run(email);
    db.prepare('DELETE FROM oauth_codes WHERE email = ?').run(email);
    db.prepare('DELETE FROM oauth_tokens WHERE email = ?').run(email);
    for (const { grant_id: grant } of grants) db.prepare('DELETE FROM oauth_usage WHERE grant_id = ?').run(grant);
    db.prepare('DELETE FROM oauth_grants WHERE email = ?').run(email);
    return grants.length;
  }

  /** Bağlı uygulamalar: kullanıcı kendi bağlantılarını görür ve kaldırır. */
  async function connections(req, res) {
    const user = session(req);
    if (!user) return redirect(res, `${basePath}/auth/login?return_to=${encodeURIComponent('/oauth/baglantilar')}`);
    if (req.method === 'POST') {
      const requestOrigin = req.headers.origin;
      if (!requestOrigin || requestOrigin !== origin) return page(res, 403, 'İstek reddedildi', 'İstek başka bir siteden geldi.');
      const form = await readBody(req, 'form');
      const removed = db.prepare('DELETE FROM oauth_tokens WHERE grant_id = ? AND email = ?').run(String(form.grant || ''), user.email);
      if (removed.changes) {
        db.prepare('DELETE FROM oauth_usage WHERE grant_id = ?').run(String(form.grant));
        db.prepare('DELETE FROM oauth_grants WHERE grant_id = ?').run(String(form.grant));
        audit(user.email, 'oauth_revoke', String(form.grant).slice(0, 8));
      }
    }
    const rows = db
      .prepare(
        "SELECT t.grant_id, c.name, MIN(t.created) AS since, g.workspaces, g.read_only FROM oauth_tokens t JOIN oauth_clients c ON c.id = t.client_id LEFT JOIN oauth_grants g ON g.grant_id = t.grant_id WHERE t.email = ? AND t.kind = 'refresh' AND t.expires > ? GROUP BY t.grant_id, c.name ORDER BY since DESC",
      )
      .all(user.email, now());
    const when = (t) => new Date(t).toLocaleString('tr-TR', { timeZone: saatDilimi(), day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const kinds = Object.entries(tools);
    // Her ad ayrı öğede: sunucu çevirisi metin parçalarını tek tek tanır (src/shared/i18n/en.json).
    const names = (k) => kinds.filter(([, v]) => v[1] === k).map(([, v]) => `<span>${escapeHtml(v[0])}</span>`).join(' · ');
    const pill = (bg, fg, text) => `<span style="background:${bg};color:${fg};border-radius:4px;padding:0 6px;font-size:12px">${text}</span>`;
    const tag = (k) => (k === 'write' ? pill('#fdf1e3', '#8a4b0f', 'yazma') : pill('#e9f3ee', '#2c6549', 'okuma'));
    // Ne yapabilir: araç listesinden (okuma/yazma) ve bağlantının kapsamından; ne yapamaz: izin ekranındaki sınırlar.
    const abilities = (readOnly) =>
      kinds.length
        ? `<details style="margin-top:6px"><summary style="cursor:pointer;font-size:13px">Bu bağlantı neler yapabilir?</summary>
<p style="margin:6px 0 2px;font-size:13px">${tag('read')} ${names('read')}</p>
${readOnly ? '<p style="margin:2px 0;font-size:13px;color:#5d6f66">Yazma araçları bu bağlantıda kapalı (yalnız okuma).</p>' : `<p style="margin:2px 0;font-size:13px">${tag('write')} ${names('write')}</p>`}
<p style="margin:2px 0 0;font-size:13px;color:#5d6f66">Yapamaz: üye ve rol yönetimi, çalışma kuralları, silme, ekler. Yalnız senin görebildiğin işlerde, senin yetkinle çalışır.</p></details>`
        : '';
    // Kapsam satırı: hangi çalışma alanları ve okuma/yazma. Alan adı kullanıcının şu anki üyeliklerinden okunur;
    // artık üyesi olmadığı alan adıyla gösterilmez (o alanın adı bu kişiye ait bilgi değil).
    const spaceNames = new Map(workspacesOf(user.email).map((w) => [w.id, w.name]));
    const scopeLine = (g) => {
      const spaces = g.workspaces
        ? g.workspaces.map((wsId) => (spaceNames.has(wsId) ? escapeHtml(spaceNames.get(wsId)) : null))
        : null;
      const known = spaces?.filter(Boolean) || [];
      const gone = spaces ? spaces.length - known.length : 0;
      const spaceText = !spaces
        ? '<span>Bütün çalışma alanları</span>'
        : !spaces.length
          ? '<span>Hiçbir çalışma alanı</span>'
          : `${known.length ? `<span>${known.join(', ')}</span>` : ''}${gone ? `${known.length ? ' · ' : ''}<span>Artık üyesi olmadığın alan</span>` : ''}`;
      const mode = g.readOnly ? pill('#e9f3ee', '#2c6549', 'yalnız okuma') : pill('#fdf1e3', '#8a4b0f', 'okuma ve yazma');
      return `<p class="kapsam" style="margin:8px 0 0;font-size:13px"><b>Kapsam:</b> ${spaceText} · ${mode}</p>`;
    };
    const recent = (grantId) => db.prepare('SELECT time, tool FROM oauth_usage WHERE grant_id = ? AND tool IS NOT NULL ORDER BY time DESC, rowid DESC LIMIT 5').all(grantId);
    const lastUsed = (grantId) => db.prepare('SELECT MAX(time) AS t FROM oauth_usage WHERE grant_id = ?').get(grantId)?.t;
    const list = rows.length
      ? rows
          .map((r) => {
            const g = grantScope(r);
            const used = lastUsed(r.grant_id);
            const ops = recent(r.grant_id);
            const opsHtml = ops.length
              ? `<ul style="margin:6px 0 0;padding-left:18px;font-size:13px">${ops.map((o) => `<li>${when(o.time)} · <span>${escapeHtml(tools[o.tool]?.[0] ?? o.tool)}</span> ${tag(tools[o.tool]?.[1] ?? 'read')}</li>`).join('')}</ul>`
              : '<p style="margin:6px 0 0;font-size:13px;color:#5d6f66">Henüz bir işlem yapmadı.</p>';
            return `<li style="padding:10px 0;border-top:1px solid #eef0ea"><div style="display:flex;justify-content:space-between;align-items:center;gap:12px">
<span><b>${escapeHtml(r.name)}</b><br><small style="color:#5d6f66">Bağlantı: ${new Date(r.since).toLocaleDateString('tr-TR', { timeZone: saatDilimi() })} · Son kullanım: ${used ? when(used) : 'henüz kullanılmadı'}</small></span>
<form method="post" action="${basePath}/oauth/baglantilar" style="margin:0"><input type="hidden" name="grant" value="${escapeHtml(r.grant_id)}">
<button type="submit" style="background:transparent;border:1px solid #c9d1c4;border-radius:6px;padding:6px 12px;cursor:pointer">Kaldır</button></form></div>
${scopeLine(g)}
<p style="margin:8px 0 0;font-size:13px;font-weight:bold">Son işlemler</p>${opsHtml}${abilities(g.readOnly)}</li>`;
          })
          .join('')
      : '<li style="color:#5d6f66">Bağlı uygulama yok.</li>';
    headers(res, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'" });
    res.statusCode = 200;
    return res.end(`<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Bağlı uygulamalar · Pusula</title></head>
<body style="font-family:Segoe UI,Arial,sans-serif;background:#f7f8f4;color:#243c33;display:grid;place-items:center;min-height:90vh;margin:0">
<main style="width:min(460px,92vw);background:#fff;border:1px solid #e6eae1;border-radius:10px;padding:28px"><p style="font-weight:bold;margin:0 0 12px">pusula.</p>
<h1 style="font-size:20px;margin:0 0 4px">Bağlı uygulamalar</h1><p style="margin:0 0 12px;color:#5d6f66">${escapeHtml(user.email)} hesabına bağlı yapay zekâ uygulamaları. Kaldırdığın uygulama hemen erişimini kaybeder.</p>
<ul style="list-style:none;margin:0;padding:0">${list}</ul><p style="margin:16px 0 0"><a href="${basePath}/" style="color:#2c6549;font-weight:bold">Pusula'ya dön</a></p></main></body></html>`);
  }

  /** app.js'den çağrılır: yol bu modüle aitse işler ve true döner. */
  async function handle(req, res, path, url) {
    if (req.method === 'OPTIONS' && (path.startsWith('/.well-known/oauth-') || ['/oauth/register', '/oauth/token', '/mcp'].includes(path))) {
      cors(res);
      res.statusCode = 204;
      res.end();
      return true;
    }
    if (req.method === 'GET' && (path === '/.well-known/oauth-protected-resource' || path === '/.well-known/oauth-protected-resource/mcp')) {
      protectedResourceMetadata(res);
      return true;
    }
    if (req.method === 'GET' && path === '/.well-known/oauth-authorization-server') {
      authorizationServerMetadata(res);
      return true;
    }
    if (req.method === 'POST' && path === '/oauth/register') return register(req, res).then(() => true);
    if (req.method === 'GET' && path === '/oauth/authorize') {
      authorizeGet(req, res, url);
      return true;
    }
    if (req.method === 'POST' && path === '/oauth/authorize') return authorizePost(req, res).then(() => true);
    if (req.method === 'POST' && path === '/oauth/token') return tokenEndpoint(req, res).then(() => true);
    if (path === '/oauth/baglantilar' && ['GET', 'POST'].includes(req.method)) return connections(req, res).then(() => true);
    return false;
  }

  return { handle, revokeForEmail, verifyAccessToken, recordUse, purge, resource, resourceMetadataUrl };
}
