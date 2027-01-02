// Pusula pilot sunucusu: HTTP katmanı (giriş, oturum, /api/workspace, statik arayüz).
import { createWorkspaceService } from '../src/shared/workspaceService.js';
import { DEFAULT_NOTIFY_POLICY, EMPTY_STATE } from '../src/shared/workspaceModel.js';
import { processOutbox } from './mail/outbox.js';
import { runDigest } from './mail/digest.js';
import { randomToken } from './auth.js';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { brotliCompressSync, gzipSync, constants as zlibSabit } from 'node:zlib';
import { createMcpHandler, MCP_TOOL_KINDS, WRITE_TOOL_NAMES } from './mcp.js';
import { createOAuthServer } from './oauth.js';
import { createDemoSandboxes, isGuestEmail, newGuest } from './demo.js';
import { createAnalytics, isAutomated } from './analytics.js';
import { gercekIp, sinirAnahtari } from './gercek-ip.js';
import { langOf, wrapResponse } from './i18n.js';
import { anahtarBul, ozet, sunulanAnahtar } from './ortak-mcp.js';
import { VARSAYILAN, kurulumGunu, saatDilimi } from '../src/shared/saat-dilimi.js';

const MAX_BODY = 8 * 1024 * 1024; // 5 MB ek dosya base64 ile ~6,7 MB eder
const COOKIE = 'pusula_sid';

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * @param {object} o
 * @param {object} o.config     server/config.js çıktısı
 * @param {object} o.store      server/store.js
 * @param {object|null} o.auth  server/auth.js (Entra); dev modunda null
 * @param {Buffer} o.html       dist-pilot/index.html
 * @param {object|null} o.mailer
 * @param {(msg: string) => void} [o.log]
 * @param {string|null} [o.boardHtml]  MCP App sayfası (dist-mcp-app/panom.html)
 */
/** Demo sunucusunun arama ve paylaşım etiketleri (ör. pusula.ysfdurak.com). Adres APP_URL'den gelir. */
export function withSeoHead(html, appUrl) {
  const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const url = new URL('/', appUrl).href;
  const title = 'Pusula · Türkçe iş ve ekip takip uygulaması';
  const desc = "Ekibin işlerini, terminlerini ve engellerini tek panoda izleyen ücretsiz Türkçe iş takip uygulaması; Claude'a da bağlanır. Örnek verili demoyu girişsiz ya da Google ile deneyin.";
  const image = 'https://ysfdurak.com/img/pusula/og.jpg';
  const head = [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(desc)}" />`,
    `<link rel="canonical" href="${esc(url)}" />`,
    `<link rel="alternate" hreflang="tr" href="${esc(url)}" />`,
    `<link rel="alternate" hreflang="en" href="${esc(url)}?lang=en" />`,
    `<link rel="alternate" hreflang="x-default" href="${esc(url)}" />`,
    '<meta property="og:type" content="website" />',
    '<meta property="og:site_name" content="ysfdurak.com" />',
    '<meta property="og:locale" content="tr_TR" />',
    `<meta property="og:title" content="${esc(title)}" />`,
    `<meta property="og:description" content="${esc(desc)}" />`,
    `<meta property="og:url" content="${esc(url)}" />`,
    `<meta property="og:image" content="${esc(image)}" />`,
    '<meta name="twitter:card" content="summary_large_image" />',
  ].join('\n    ');
  return Buffer.from(String(html).replace(/<title>[^<]*<\/title>/, head), 'utf8');
}

/**
 * Ortak ölçüm (yalnız resmî demo): arayüz servisin adresini bu etiketten okur (src/lib/olcum.js). Sayfadaki CSP etiketi ile
 * sunucunun CSP başlığı birlikte uygulanır; ikisi de yalnız bu tek adrese betik ve bağlantı izni verir.
 */
export function olcumEkle(html, adres, proje) {
  if (!adres) return html;
  const s = String(html)
    .replace(/(<meta http-equiv="Content-Security-Policy" content="[^"]*?)script-src /, `$1script-src ${adres} `)
    .replace(/(<meta http-equiv="Content-Security-Policy" content="[^"]*?)connect-src 'self'/, `$1connect-src 'self' ${adres}`);
  return Buffer.from(s.replace('</title>', `</title>\n    <meta name="olcum" content="${adres}" data-proje="${proje}" />`), 'utf8');
}

/** Arayüz sayfasını bir kez br ve gzip ile sıkıştırır; ETag içerikten türetilir. */
export function hazirSayfa(govde) {
  const ham = Buffer.isBuffer(govde) ? govde : Buffer.from(String(govde), 'utf8');
  return {
    ham,
    br: brotliCompressSync(ham, { params: { [zlibSabit.BROTLI_PARAM_QUALITY]: 11, [zlibSabit.BROTLI_PARAM_SIZE_HINT]: ham.length } }),
    gzip: gzipSync(ham, { level: 9 }),
    etag: `"${createHash('sha256').update(ham).digest('base64url').slice(0, 22)}"`,
  };
}

/** Sayfadaki satır içi çalıştırılabilir betiklerin CSP özetleri ('sha256-…' boşlukla ayrılmış). */
export function satirIciBetikOzetleri(html) {
  const oz = new Set();
  for (const m of String(html).matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g)) {
    if (/type=["']?application\/(ld\+)?json/i.test(m[1])) continue;
    oz.add(`'sha256-${createHash('sha256').update(m[2], 'utf8').digest('base64')}'`);
  }
  return [...oz].join(' ');
}

/** Hazır sayfayı istemcinin desteklediği kodlamayla ya da 304 ile gönderir (başlıklar önceden yazılmış olmalı). */
export function sayfaGonder(req, res, sayfa) {
  res.setHeader('Cache-Control', 'no-cache'); // her açılışta sunucuya sorar, değişmediyse 304 döner
  res.setHeader('ETag', sayfa.etag);
  res.setHeader('Vary', 'Accept-Encoding');
  const istenen = String(req.headers['if-none-match'] || '').split(',').map((s) => s.trim().replace(/^W\//, ''));
  if (istenen.includes(sayfa.etag) || istenen.includes('*')) {
    res.statusCode = 304;
    return res.end();
  }
  const kabul = String(req.headers['accept-encoding'] || '').toLowerCase();
  let govde = sayfa.ham;
  if (/\bbr\b/.test(kabul)) { govde = sayfa.br; res.setHeader('Content-Encoding', 'br'); }
  else if (/\bgzip\b/.test(kabul)) { govde = sayfa.gzip; res.setHeader('Content-Encoding', 'gzip'); }
  res.setHeader('Content-Length', govde.length);
  res.statusCode = 200;
  return res.end(req.method === 'HEAD' ? undefined : govde);
}

export function createApp({ config, store, auth, html, mailer = null, log = () => {}, boardHtml = null }) {
  const admins = new Set(config.admins);
  const names = new Map(); // oturumdaki görünen adlar (yeni çalışma alanı sahibi için)
  const service = createWorkspaceService({
    load: store.load,
    persist: store.persist,
    monthOf: store.monthOf,
    archive: store.archive,
    history: store.history,
    newId: randomUUID,
    mailMode: () => (mailer ? 'live' : 'off'),
    profileFor: (email) => ({ email, name: names.get(email) || email.split('@')[0], department: '' }),
    canCreateWorkspace: (email) => admins.has(email),
    blobs: store.blobs,
    maxFileBytes: config.maxFileMb * 1024 * 1024,
    // Silme izi (19 Aralık 2026 kararı A): yalnız alan yöneticisi siler; her silinen kayıt başlığıyla yetki geçmişine
    onDelete: (wsId, email, items) => {
      for (const item of items) store.audit(email, 'delete', `${wsId} · ${item.kind} · ${item.title}`);
    },
  });

  // Ziyaretçi demo alanları (DEMO_MODE=true): üye olmayan kişi girince kendine ait örnek verili alan açılır
  const demo = config.demoMode
    ? createDemoSandboxes({ store, ttlDays: config.demoTtlDays, max: config.demoMax, log, dataset: config.demoDataset,
      guestHours: config.demoGuestHours, guestMax: config.demoGuestMax, archive: (id, now) => service.archiveNow(id, now) })
    : null;
  const guestOn = !!demo && config.demoGuest;
  // Misafir alanı açma sınırı: IP başına günde DEMO_GUEST_PER_IP. IP adresi saklanmaz, yalnız bellekte özeti tutulur
  // (sunucu yeniden başlayınca sayaç sıfırlanır; bu kabul edilebilir: üst sınır DEMO_GUEST_MAX ayrıca korur).
  const guestOpens = new Map(); // ip özeti -> açılış zamanları
  const ipKey = (req) => createHash('sha256').update(sinirAnahtari(gercekIp(req))).digest('base64url');
  function guestAllowed(req, now = Date.now()) {
    const key = ipKey(req);
    const recent = (guestOpens.get(key) || []).filter((t) => t > now - 864e5);
    if (recent.length >= config.demoGuestPerIp) return false;
    recent.push(now);
    guestOpens.set(key, recent);
    return true;
  }
  const purgeGuestOpens = (now = Date.now()) => {
    for (const [k, list] of guestOpens) if (!list.some((t) => t > now - 864e5)) guestOpens.delete(k);
  };
  // Herkese açık demoda arayüz sayfasına arama ve paylaşım etiketleri eklenir; şirket kurulumunda sayfa değişmez.
  // Kurulumun saat dilimi sayfaya yazılır; tarayıcı gün ve saatleri ona göre gösterir (src/shared/saat-dilimi.js).
  const dilimliHtml = saatDilimi() === VARSAYILAN ? html : String(html).replace(/<html\b/, `<html data-saat-dilimi="${escapeHtml(saatDilimi())}"`);
  const olcumAdresi = demo ? config.olcumAdresi : '';
  const pageHtml = olcumEkle(demo ? withSeoHead(dilimliHtml, config.appUrl) : dilimliHtml, olcumAdresi, config.olcumProje);
  // Tek dosyalık arayüz ~800 KB: her istekte yeniden sıkıştırmak ters vekilde (Caddy) işlemciyi dolduruyordu
  // (Kasım 2026 yük testi). Sayfa herkes için aynı olduğundan açılışta bir kez sıkıştırılır; ETag ile tarayıcı
  // aynı sürümü tekrar indirmez (304). Caddy, Content-Encoding'i olan yanıtı yeniden sıkıştırmaz.
  const sayfa = hazirSayfa(pageHtml);
  // CSP: tek dosyalık derlemenin satır içi betikleri 'unsafe-inline' yerine SHA-256 özetiyle izinli (Aralık 2026 taraması).
  // Özet sayfa açılışta bir kez hesaplanır; derleme değişince kendiliğinden değişir. JSON-LD (veri bloğu) CSP'ye tabi değil.
  const betikOzetleri = satirIciBetikOzetleri(pageHtml);

  // Yeni geri bildirim haberi ortak ölçüm servisinden gider (telefon/e-posta kanalı, günlük sınır orada).
  // Yalnız puan, ekran ve kanal gönderilir; metin ve e-posta Pusula'da kalır.
  function feedbackNotifier({ puan, ekran, kanal, cevap }) {
    if (!config.feedbackNotifyUrl || config.statsReadKey.length < 32) return;
    fetch(config.feedbackNotifyUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.statsReadKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p: 'pusula', r: puan, s: ekran, k: kanal, c: cevap }),
      signal: AbortSignal.timeout(5000),
    })
      .then((r) => { if (!r.ok) log(`Geri bildirim haberi gönderilemedi: ${r.status}`); })
      .catch((err) => log(`Geri bildirim haberi gönderilemedi: ${err.message}`));
  }

  // Claude'dan kullanım kaydı (yalnızca demo ziyaretçileri, takma kimlikle) ve geri bildirim (herkes)
  const analytics = createAnalytics({
    db: store.db,
    shouldTrack: (email) => !!demo && !admins.has(email) && !!demo.sandboxOf(email),
    retentionDays: config.analyticsRetentionDays,
    isGuest: isGuestEmail,
    onFeedback: (haber) => feedbackNotifier(haber),
  });

  bootstrap();
  syncAdmins();

  // MCP kapısı: aynı servisi (aynı kurallar, aynı veri) kullanır; yalnızca kimlik doğrulama farklıdır.
  const mcp = config.mcpEnabled
    ? createMcpHandler({
        service,
        newId: randomUUID,
        audit: (email, action, detail) => store.audit(email, action, detail),
        afterWrite: () => flushMail(),
        log,
        boardHtml,
        isAdmin: (email) => admins.has(email),
        onTool: (email, tool) => analytics.track(email, 'claude:' + tool),
        feedback: (email, input) => analytics.addFeedback(email, { ...input, channel: 'claude' }),
        stats: () => analytics.summary(),
      })
    : null;
  // Anahtarlar özetleriyle (SHA-256) sabit sürede karşılaştırılır: zamanlama ile tahmin edilemez.
  const mcpKeys = [...(config.mcpTokens || new Map())].map(([token, email]) => ({ ozet: ozet(token), email }));
  // OAuth yetkilendirme sunucusu: claude.ai gibi istemciler kullanıcının normal girişiyle (Google/Microsoft) izin alır.
  const oauth = config.mcpEnabled
    ? createOAuthServer({
        db: store.db,
        origin: new URL(config.appUrl).origin,
        basePath: new URL(config.appUrl).pathname.replace(/\/$/, ''),
        session: (req) => store.sessions.get(cookieValue(req), config.sessionIdleMinutes),
        // Misafir (girişsiz demo) Claude'a bağlanamaz: kimliği doğrulanmamış biri adına uzun ömürlü anahtar verilmez.
        isAllowed: (email) => !isGuestEmail(email) && (admins.has(email) || isMember(email)),
        tools: MCP_TOOL_KINDS,
        // İzin ekranında kapsam seçimi ve Bağlı uygulamalar sayfasında alan adları: kullanıcının üye olduğu alanlar.
        workspacesOf: (email) => service.get(email, '').workspaces.map((w) => ({ id: w.id, name: w.name })),
        http: { headers: (...a) => headers(...a), json: (...a) => json(...a), page: (...a) => page(...a), redirect: (...a) => redirect(...a), readBody: (...a) => readBody(...a) },
        audit: (email, action, detail) => {
          store.audit(email, action, detail);
          if (action === 'oauth_grant') analytics.track(email, 'oturum:claude_baglandi');
        },
      })
    : null;

  /**
   * /mcp kimliği: önce kişisel erişim anahtarı (geliştirme, Inspector; tam kapsam), sonra OAuth erişim anahtarı (Claude).
   * Dönüş: { email, grantId, scope } ya da null. scope: izin ekranında seçilen çalışma alanları ve "yalnız okuma".
   */
  function mcpUser(req) {
    const sunulan = sunulanAnahtar(req);
    if (!sunulan) return null;
    const personal = anahtarBul(sunulan, mcpKeys)?.email;
    if (personal) return { email: personal, grantId: null, scope: null };
    const granted = oauth?.verifyAccessToken(sunulan);
    return granted ? { email: granted.email, grantId: granted.grantId, scope: granted.scope } : null;
  }

  /** İlk kurulum: hiç çalışma alanı yoksa yöneticiler için bir tane oluşturulur. */
  function bootstrap() {
    const data = store.load();
    if (data.workspaces.length || !admins.size) return;
    const id = randomUUID();
    data.workspaces.push({ id, name: config.workspaceName });
    data.members[id] = [...admins].map((email) => ({ email, name: email.split('@')[0], department: '', role: 'owner', active: 1, mail_enabled: 1, notify_self: 0 }));
    data.states[id] = structuredClone(EMPTY_STATE);
    data.revisions[id] = 0;
    data.policies[id] = { ...DEFAULT_NOTIFY_POLICY };
    store.persist();
    store.audit('system', 'bootstrap', `${config.workspaceName} · ${[...admins].join(', ')}`);
    log(`İlk çalışma alanı oluşturuldu: ${config.workspaceName} (${[...admins].join(', ')})`);
  }

  /**
   * Yönetici (owner) rolünü PUSULA_ADMINS belirler: listede olmayan yöneticiler ekip üyesine düşürülür.
   * Bir çalışma alanı yöneticisiz kalacaksa düşürme yapılmaz.
   */
  function syncAdmins() {
    if (!admins.size) return;
    const data = store.load();
    for (const [wsId, list] of Object.entries(data.members)) {
      if (demo?.isDemo(wsId)) continue; // demo alanının yöneticisi ziyaretçinin kendisidir
      const extra = list.filter((m) => m.role === 'owner' && !admins.has(m.email));
      const remaining = list.filter((m) => m.role === 'owner' && m.active && admins.has(m.email));
      if (!extra.length) continue;
      if (!remaining.length) {
        log(`Uyarı: ${wsId} çalışma alanında PUSULA_ADMINS listesinden yönetici yok; yöneticiler değiştirilmedi.`);
        continue;
      }
      for (const m of extra) {
        m.role = 'editor';
        store.audit('system', 'owner_removed', `${wsId} · ${m.email}`);
        log(`${m.email} artık yönetici değil (PUSULA_ADMINS).`);
      }
    }
    store.persist();
  }

  /**
   * Denetim kaydının ayrıntısı. Üye ve kural değişikliklerinde alan kimliği başa yazılır ki yetki geçmişi alan alan
   * süzülebilsin; üyede eski ve yeni rol/durum birlikte tutulur ("kim kime ne verdi" tek satırda okunur).
   */
  function auditDetail(body, before) {
    if (body.action === 'member') {
      const target = String(body.email || '').trim().toLowerCase();
      const was = before ? `${before.role}${before.active ? '' : ' (pasif)'}` : 'yeni';
      const now = `${before?.role === 'owner' ? 'owner' : body.role}${body.active || before?.role === 'owner' ? '' : ' (pasif)'}`;
      // Rol ve durum aynı kaldıysa (ad ya da bölüm düzeltmesi) ok yazılmaz: geçmişte sahte rol değişikliği görünmesin
      return `${body.id} · ${target} · ${was === now ? now : `${was} → ${now}`}`;
    }
    if (body.action === 'policy' || body.action === 'archive_days') return `${body.id} · ${body.action === 'archive_days' ? body.days : ''}`;
    return body.action === 'detach' ? body.file : body.reason || body.name || '';
  }
  /**
   * Kişinin erişimi kapanınca ya da yeniden açılınca eski oturumu ve Claude bağlantıları silinir (PUS-03): yalnız
   * "istek gelirse sil" yetmiyordu, arada istek yapmayan kişi yeniden açılınca eski çerezi canlanıyordu.
   * Başka alanda üyeliği süren kişinin erişimi değişmediği için oturumu kapanmaz.
   */
  function closeAccess(email) {
    store.sessions.deleteForEmail(email);
    const n = oauth?.revokeForEmail(email) || 0;
    if (n) store.audit(email, 'oauth_revoke', `erişim değişti · ${n} bağlantı`);
  }
  const hasAccess = (email) => admins.has(email) || isMember(email);
  const isMember = (email) => Object.values(store.load().members).some((list) => list.some((m) => m.email === email && m.active));

  /**
   * Girişte üye kaydını giriş hesabına (Microsoft ya da Google) bağlar ve adını tamamlar.
   * İlk girişte hesabın değişmeyen kimliği (oid) kaydedilir; sonraki girişlerde aynı adresi taşıyan
   * başka bir hesap (örneğin yeniden kullanılan bir adres) reddedilir.
   * @returns {boolean} hesap eşleşiyorsa true
   */
  function bindAccount(user) {
    const memberships = Object.values(store.load().members).flatMap((list) => list.filter((m) => m.email === user.email));
    if (memberships.some((m) => m.oid && user.oid && m.oid !== user.oid)) return false;
    names.set(user.email, user.name);
    // Yalnız değişen alanlar yazılır (eskiden her girişte tüm veri yazılıyordu)
    const changed = new Set();
    for (const [wsId, list] of Object.entries(store.load().members)) {
      for (const m of list) {
        if (m.email !== user.email) continue;
        if (user.oid && !m.oid) (m.oid = user.oid), changed.add(wsId);
        if (user.name && (!m.name || m.name === user.email.split('@')[0])) (m.name = user.name), changed.add(wsId);
      }
    }
    for (const wsId of changed) store.persist(wsId);
    return true;
  }

  // --- E-posta kuyruğu -----------------------------------------------------
  let sending = Promise.resolve({ accepted: 0 });
  function flushMail() {
    if (!mailer) return Promise.resolve({ accepted: 0, failed: 0, retry: 0 });
    sending = sending
      .catch(() => {})
      .then(() => processOutbox({ pending: service.pendingMail, mark: service.markMail, mailer, appUrl: config.appUrl, allowedDomains: config.mailAllowedDomains }))
      .then((r) => {
        if (r.accepted || r.failed || r.retry) log(`E-posta: ${r.accepted} gönderildi, ${r.failed} başarısız, ${r.retry} yeniden denenecek`);
        return r;
      })
      .catch((err) => {
        log(`E-posta kuyruğu hatası: ${err.message}`);
        return { accepted: 0, failed: 0, retry: 0 };
      });
    return sending;
  }

  /** Sabah özeti; aynı gün aynı kişiye ikinci kez gitmez (sunucu saatlik/5 dakikalık çağırır) */
  function sendDigest(now = Date.now()) {
    if (!mailer || config.digestHour === null) return Promise.resolve({ sent: 0, skipped: 0, failed: 0 });
    sending = sending
      .catch(() => {})
      .then(() => runDigest({ load: store.load, persist: store.persist, mailer, appUrl: config.appUrl, hour: config.digestHour, allowedDomains: config.mailAllowedDomains, now, log }))
      .then((r) => {
        if (r.sent || r.failed) log(`Sabah özeti: ${r.sent} gönderildi, ${r.failed} başarısız`);
        return r;
      })
      .catch((err) => {
        log(`Sabah özeti hatası: ${err.message}`);
        return { sent: 0, skipped: 0, failed: 0 };
      });
    return sending;
  }

  // --- Yardımcılar -----------------------------------------------------------
  const secure = config.appUrl.startsWith('https://');
  const appOrigin = new URL(config.appUrl).origin;
  const basePath = new URL(config.appUrl).pathname.replace(/\/$/, '');
  // Yerel kurulumda aynı sunucuya localhost, 127.0.0.1 ve [::1] ile ulaşılır; çerezler ve köken denetimi yalnız
  // APP_URL'deki adı tanır. Diğer yerel adla açılan sayfa kanonik adrese yönlendirilir: 127.0.0.1 ile açılan
  // girişte "Örnek veriyle dene" 403 "Demo isteği başka bir siteden geldi." veriyordu (M2).
  const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
  const canonical = new URL(appOrigin);
  function loopbackAlias(req) {
    const host = req.headers.host;
    if (!host || host === canonical.host || !LOOPBACK.has(canonical.hostname)) return false;
    try {
      const u = new URL('http://' + host);
      return LOOPBACK.has(u.hostname) && u.port === canonical.port;
    } catch {
      return false;
    }
  }

  function headers(res, extra = {}) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Cache-Control', 'no-store');
    if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    for (const [k, v] of Object.entries(extra)) res.setHeader(k, v);
  }
  function json(res, status, body) {
    headers(res, { 'Content-Type': 'application/json; charset=utf-8' });
    res.statusCode = status;
    res.end(JSON.stringify(body));
  }
  function page(res, status, title, message, link = null) {
    headers(res, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" });
    res.statusCode = status;
    res.end(`<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} · Pusula</title></head>
<body style="font-family:Segoe UI,Arial,sans-serif;background:#f7f8f4;color:#243c33;display:grid;place-items:center;min-height:90vh;margin:0">
<main style="max-width:460px;background:#fff;border:1px solid #e6eae1;border-radius:10px;padding:28px"><p style="font-weight:bold;margin:0 0 12px">pusula.</p>
<h1 style="font-size:20px;margin:0 0 8px">${escapeHtml(title)}</h1><p style="line-height:1.5">${escapeHtml(message)}</p>
${link ? `<p style="margin:20px 0 0"><a href="${escapeHtml(link.href)}" style="display:inline-block;background:#2c6549;color:#fff;font-weight:bold;text-decoration:none;padding:11px 18px;border-radius:8px">${escapeHtml(link.text)} →</a></p>` : ''}</main></body></html>`);
  }
  function redirect(res, location, cookies = []) {
    headers(res);
    if (cookies.length) res.setHeader('Set-Cookie', cookies);
    res.statusCode = 302;
    res.setHeader('Location', location);
    res.end();
  }
  const cookieValue = (req) => {
    const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
    return m ? m[1] : null;
  };
  const sessionCookie = (id, maxAgeSec) =>
    `${COOKIE}=${id}; Path=${basePath || '/'}; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? '; Secure' : ''}`;
  /** Girişten sonra dönülecek yol: yalnızca uygulama içindeki göreli yollar (açık yönlendirmeye karşı). OAuth izin adresi de buradan döner. */
  const safeReturn = (value) => {
    if (typeof value !== 'string' || value.length > 4000 || !/^\/[A-Za-z0-9\-._~/?=&%#:+@,;!*()']*$/.test(value) || value.startsWith('//')) return '/';
    try {
      return new URL(value, appOrigin).origin === appOrigin ? value : '/';
    } catch {
      return '/';
    }
  };
  const LOGIN_COOKIE = 'pusula_login';
  const loginCookie = (state, maxAgeSec) => `${LOGIN_COOKIE}=${state}; Path=/auth; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? '; Secure' : ''}`;
  const readCookie = (req, name) => {
    const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
    return m ? m[1] : null;
  };

  async function readJson(req) {
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) throw Object.assign(new Error('İstek çok büyük.'), { status: 413 });
      chunks.push(chunk);
    }
    try {
      // Gövde "null" ise boş istek sayılır: alan okunurken 500 değil, eksik alan 400 döner.
      return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') ?? {};
    } catch {
      throw Object.assign(new Error('Geçersiz istek.'), { status: 400 });
    }
  }

  /** JSON ya da form (application/x-www-form-urlencoded) gövdesi; OAuth uç noktaları için. */
  async function readBody(req, kind) {
    if (kind === 'json') return readJson(req);
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 64 * 1024) throw Object.assign(new Error('İstek çok büyük.'), { status: 413 });
      chunks.push(chunk);
    }
    return Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
  }

  function startSession(res, user, returnTo, { welcome = false } = {}) {
    if (!bindAccount(user)) {
      store.audit(user.email, 'login_denied', 'hesap kimliği eşleşmedi');
      return page(res, 403, 'Hesap eşleşmedi', `${user.email} adresi Pusula'da başka bir hesaba bağlı. Pusula yöneticine başvur.`);
    }
    // Misafirin oturumu alanıyla birlikte biter (alan silinince oturum da silinir)
    const hours = isGuestEmail(user.email) ? config.demoGuestHours : config.sessionHours;
    const id = store.sessions.create(user.email, user.name, hours);
    store.audit(user.email, 'login');
    if (isAutomated(res.req)) analytics.exclude(user.email);
    const cookies = [sessionCookie(id, hours * 3600), loginCookie('', 0)];
    if (!welcome) return redirect(res, `${basePath}${safeReturn(returnTo)}`, cookies);
    // İlk demo girişi: ne olduğunu ve verinin ne zaman silineceğini açıkça söyle
    res.setHeader('Set-Cookie', cookies);
    return page(
      res,
      200,
      'Demo alanın hazır',
      `Bu alan yalnızca sana ait; içinde kurgusal bir depo ekibi ve örnek işler var. Yönetici sensin, her şeyi deneyebilirsin. ` +
        `Alan ve içindeki her şey ${config.demoTtlDays} gün sonra silinir; yeniden girersen yenisi açılır. Gerçek kişi ya da şirket bilgisi girme. ` +
        `E-posta adresin yalnızca giriş için kullanılır ve güvenlik kaydında tutulur.`,
      { href: `${basePath}/`, text: "Pusula'yı aç" },
    );
  }

  /**
   * Girişten sonra: üye ya da yöneticiyse oturum açılır. Değilse demo modunda kendi demo alanı açılır,
   * demo kapalıysa erişim reddedilir.
   */
  function admit(res, user, returnTo) {
    if (admins.has(user.email) || isMember(user.email)) return startSession(res, user, returnTo);
    if (!demo) return denyNonMember(res, user.email);
    try {
      demo.create(user, Date.now(), res.lang);
    } catch (err) {
      if (err.code === 'full') return page(res, 503, 'Demo şu an dolu', 'Aynı anda açık demo alanı sınırına ulaşıldı. Birkaç gün sonra yeniden dene.');
      throw err;
    }
    return startSession(res, user, returnTo, { welcome: safeReturn(returnTo) === '/' });
  }

  function denyNonMember(res, email) {
    store.audit(email, 'login_denied');
    page(res, 403, 'Pusula erişimin yok', `${email} hesabı henüz Pusula'ya eklenmemiş. Ekibinin Pusula yöneticisinden seni eklemesini iste.`, { href: `${basePath}/auth/logout`, text: 'Başka hesapla dene' });
  }

  // --- İstek yönlendirme -----------------------------------------------------
  async function handle(req, res) {
    const url = new URL(req.url, appOrigin);
    let path = url.pathname;
    if (basePath && path.startsWith(basePath)) path = path.slice(basePath.length) || '/';
    // Dil: giriş, hata ve izin sayfaları ile JSON hata iletileri seçili dilde yazılır (arayüz kendi çevirir)
    const lang = (res.lang = langOf(req, url));
    wrapResponse(res, lang, () => path === '/' || path === '/index.html' || path.startsWith('/yonetim'));

    if (path === '/healthz') return json(res, 200, { ok: true });
    if ((req.method === 'GET' || req.method === 'HEAD') && loopbackAlias(req)) return redirect(res, appOrigin + req.url);

    // Misafir (girişsiz demo) Claude bağlantı ekranlarına girmez; ne yapması gerektiği açıkça söylenir.
    // (OAuth sunucusu da misafire izin vermez: isAllowed. Bu yalnız anlaşılır bir sayfa için.)
    if (oauth && (path === '/oauth/authorize' || path === '/oauth/baglantilar')) {
      const s = store.sessions.get(cookieValue(req), config.sessionIdleMinutes);
      if (s && isGuestEmail(s.email)) {
        return page(res, 403, "Claude bağlantısı için Google ile gir", "Girişsiz demoda Claude'a bağlanılamaz. Google ile girersen sana ait yeni bir demo alanı açılır ve Claude'a o alanla bağlanabilirsin.",
          { href: `${basePath}/auth/login?return_to=${encodeURIComponent(path + url.search)}`, text: 'Google ile gir' });
      }
    }
    // OAuth (MCP bağlantı izni) uç noktaları
    if (oauth && (await oauth.handle(req, res, path, url))) return;

    // Giriş
    if (path === '/auth/login' && req.method === 'GET') {
      if (config.authMode === 'dev') {
        return page(res, 200, 'Geliştirme girişi', 'Bu sunucu geliştirme modunda. Gerçek giriş yerine aşağıdaki adreslerden biriyle girebilirsin: ' +
          [...new Set([...admins, ...Object.values(store.load().members).flat().map((m) => m.email)])].join(', '),
          { href: `${basePath}/auth/dev?email=${encodeURIComponent([...admins][0] || '')}`, text: `${[...admins][0] || ''} olarak gir` });
      }
      const state = randomToken();
      const nonce = randomToken();
      const verifier = randomToken();
      store.loginStates.save(state, nonce, verifier, safeReturn(url.searchParams.get('return_to')));
      // state bu tarayıcıya bağlanır: başkasının giriş bağlantısıyla oturum açtırılamaz (giriş CSRF'i)
      return redirect(res, auth.authorizeUrl({ state, nonce, verifier }), [loginCookie(state, 600)]);
    }
    // Girişsiz demo: hesap istemeden kısa ömürlü örnek alan açar ve doğrudan uygulamaya gönderir.
    // Yalnız POST (bağlantı önizlemeleri ve tarayıcıların ön yüklemesi alan açmasın) ve yalnız bu siteden.
    if (path === '/demo/misafir') {
      if (!guestOn) return page(res, 404, 'Bulunamadı', 'Girişsiz demo bu kurulumda kapalı.');
      if (req.method !== 'POST') return redirect(res, `${basePath}/`);
      const origin = req.headers.origin;
      const fetchSite = req.headers['sec-fetch-site'];
      if (origin ? origin !== appOrigin : fetchSite && fetchSite !== 'same-origin') {
        return page(res, 403, 'İstek reddedildi', 'Demo isteği başka bir siteden geldi.', { href: config.appUrl, text: 'Pusula adresinden yeniden dene' });
      }
      const current = store.sessions.get(cookieValue(req), config.sessionIdleMinutes);
      if (current && (admins.has(current.email) || isMember(current.email))) return redirect(res, `${basePath}/`);
      if (!guestAllowed(req)) {
        return page(res, 429, 'Bugünlük sınır doldu', `Bu bağlantıdan bugün ${config.demoGuestPerIp} girişsiz demo açıldı. Yarın yeniden deneyebilir ya da Google ile girip kendi alanını açabilirsin.`,
          { href: `${basePath}/auth/login?return_to=%2F`, text: 'Google ile gir' });
      }
      const user = newGuest(res.lang);
      try {
        demo.create(user, Date.now(), res.lang);
      } catch (err) {
        if (err.code === 'full') {
          return page(res, 503, 'Girişsiz demo şu an dolu', 'Aynı anda açık girişsiz demo sınırına ulaşıldı. Google ile girip kendi alanını açabilir ya da birkaç saat sonra yeniden deneyebilirsin.',
            { href: `${basePath}/auth/login?return_to=%2F`, text: 'Google ile gir' });
        }
        throw err;
      }
      return startSession(res, user, '/');
    }
    if (path === '/auth/dev' && config.authMode === 'dev') {
      const email = String(url.searchParams.get('email') || '').toLowerCase();
      return admit(res, { email, name: email.split('@')[0], oid: '' }, '/');
    }
    if (path === '/auth/callback' && req.method === 'GET' && auth) {
      if (url.searchParams.get('error')) {
        // Adres çubuğundaki serbest metin sayfaya yazılmaz: başkası Pusula adresinde sahte bir uyarı gösteremesin.
        const code = String(url.searchParams.get('error')).slice(0, 60);
        log(`Giriş sağlayıcısı hata döndü: ${code}`);
        const message = /^[a-z_]+$/.test(code)
          ? `Giriş hesabı sağlayıcısı girişi tamamlamadı (kod: ${code}). İzin ekranını kapattıysan ya da hesap seçmediysen yeniden dene.`
          : 'Giriş hesabı sağlayıcısı girişi tamamlamadı. İzin ekranını kapattıysan ya da hesap seçmediysen yeniden dene.';
        return page(res, 400, 'Giriş tamamlanamadı', message, { href: `${basePath}/auth/login`, text: 'Yeniden dene' });
      }
      const state = url.searchParams.get('state');
      const saved = state && readCookie(req, LOGIN_COOKIE) === state ? store.loginStates.take(state) : null;
      if (!saved) return page(res, 400, 'Giriş süresi doldu', 'Giriş isteği bulunamadı ya da 10 dakikadan eski. Yeniden giriş yap.', { href: `${basePath}/auth/login`, text: 'Giriş yap' });
      try {
        const idToken = await auth.redeem(url.searchParams.get('code'), saved.verifier);
        const user = await auth.verify(idToken, saved.nonce);
        return admit(res, user, saved.return_to);
      } catch (err) {
        log(`Giriş hatası: ${err.message}`);
        return page(res, 400, 'Giriş tamamlanamadı', err.message, { href: `${basePath}/auth/login`, text: 'Yeniden dene' });
      }
    }
    if (path === '/auth/logout' && req.method === 'POST') {
      const origin = req.headers.origin;
      if (origin && origin !== appOrigin) return page(res, 403, 'İstek reddedildi', 'Oturum kapatma isteği başka bir siteden geldi.');
      const id = cookieValue(req);
      if (id) store.sessions.delete(id);
      headers(res, { 'Set-Cookie': sessionCookie('', 0) });
      return page(res, 200, 'Oturum kapatıldı', 'Pusula oturumun kapatıldı.', { href: `${basePath}/auth/login`, text: 'Yeniden giriş yap' });
    }
    if (path === '/auth/logout') {
      // Bağlantıyla (GET) oturum kapatılmaz; onay formu gösterilir.
      headers(res, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'" });
      res.statusCode = 200;
      return res.end(`<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Oturumu kapat · Pusula</title></head>
<body style="font-family:Segoe UI,Arial,sans-serif;background:#f7f8f4;color:#243c33;display:grid;place-items:center;min-height:90vh;margin:0">
<form method="post" action="${basePath}/auth/logout" style="max-width:420px;background:#fff;border:1px solid #e6eae1;border-radius:10px;padding:28px">
<p style="font-weight:bold;margin:0 0 12px">pusula.</p><h1 style="font-size:20px;margin:0 0 16px">Oturumu kapatmak istiyor musun?</h1>
<button type="submit" style="background:#2c6549;color:#fff;border:0;border-radius:6px;padding:10px 18px;font-weight:bold;cursor:pointer">Oturumu kapat</button>
<a href="${basePath}/" style="margin-left:12px;color:#2c6549">Vazgeç</a></form></body></html>`);
    }

    // API
    // Sekme, sayfayı açan hesabı taşır (src/lib/net.js): bu arada başka sekmede başka hesapla girildiyse istek yeni kişi adına
    // işlenmez. Başlığı göndermeyen istemci (önbellekteki eski arayüz, betik) eskisi gibi çalışır.
    const hesapDegisti = (email) => {
      let sekme = '';
      try { sekme = decodeURIComponent(String(req.headers['x-pusula-hesap'] || '')); } catch { /* bozuk başlık yok sayılır */ }
      if (!sekme || sekme === email) return false;
      json(res, 409, { error: 'Bu tarayıcıda başka bir hesapla giriş yapıldı. Sayfayı yenile.', hesapDegisti: true });
      return true;
    };
    // Açılış: arayüzün ilk isteği. Oturumsuz ziyaretçi beklenen bir durumdur, hata değildir: 200 + { session: false }
    // döner, giriş ekranı açılır (401 tarayıcı konsoluna "Failed to load resource" hatası düşürüyordu; görsel fark
    // testi bunu her gün hata olarak yakaladı). Oturum varsa /api/workspace'in alan listesiyle aynı veriyi taşır,
    // ek istek yok. Korumalı uçlar (/api/workspace, /api/feedback, /mcp) yetkisiz isteğe 401 vermeye devam eder.
    if (path === '/api/session') {
      if (req.method !== 'GET') return json(res, 405, { error: 'Yöntem desteklenmiyor.' });
      const session = store.sessions.get(cookieValue(req), config.sessionIdleMinutes);
      // misafir: giriş ekranı "Örnek veriyle dene" (girişsiz demo) düğmesini gösterir
      // Demo giriş ekranı alanların ne kadar kaldığını bu değerlerden yazar (sabit "birkaç gün" yazıyordu, M37)
      const lifetimes = demo ? { demoDays: config.demoTtlDays, guestHours: config.demoGuestHours } : {};
      if (!session) return json(res, 200, { session: false, demo: !!demo, misafir: guestOn, ...lifetimes });
      const email = session.email;
      if (!admins.has(email) && !isMember(email)) {
        store.sessions.deleteForEmail(email);
        return json(res, 200, { session: false, demo: !!demo, misafir: guestOn, error: 'Pusula erişimin kaldırılmış.' });
      }
      try {
        const guest = isGuestEmail(email);
        // Misafir: arayüz alanın ne zaman silineceğini ve Google ile girince neler açıldığını gösterir; Claude bağlantısı yok.
        const box = guest ? demo?.sandboxOf(email) : null;
        // expires: bu misafir alanının silineceği an; googleDays: Google ile girince açılan alanın ömrü (önceki adı
        // ttlDays misafir alanının ömrü gibi okunuyordu, M37)
        const extra = guest ? { guest: { expires: box ? demo.expiresAt(box) : 0, googleDays: config.demoTtlDays } } : {};
        return json(res, 200, { session: true, ...service.get(email, ''), mcpEnabled: !!mcp && !guest, ...extra });
      } catch (err) {
        log(`API hatası: ${err?.stack || err}`);
        return json(res, 400, { error: 'İstek işlenemedi.' });
      }
    }
    if (path === '/api/workspace') {
      const session = store.sessions.get(cookieValue(req), config.sessionIdleMinutes);
      // demo: giriş ekranı herkese açık demoda ne olduğunu ve girince ne açılacağını anlatır (şirket kurulumunda yok)
      if (!session) return json(res, 401, { error: 'Oturum açman gerekiyor.', demo: !!demo, misafir: guestOn });
      const email = session.email;
      if (!admins.has(email) && !isMember(email)) {
        store.sessions.deleteForEmail(email);
        return json(res, 401, { error: 'Pusula erişimin kaldırılmış.' });
      }
      if (hesapDegisti(email)) return;
      try {
        if (req.method === 'GET') {
          // mcpEnabled: arayüz "Bağlı uygulamalar" bağlantısını yalnız MCP kapısı açıkken gösterir.
          const q = url.searchParams;
          const int = (k) => (q.has(k) && /^\d+$/.test(q.get(k)) ? Number(q.get(k)) : undefined);
          const opts = {
            since: int('since'),
            v: int('v'),
            archive: q.get('archive') === '1' ? { q: String(q.get('q') || '').slice(0, 100), offset: int('offset') || 0, limit: int('limit') || 50 } : undefined,
            archived: q.get('archived') || '',
            detail: q.get('detail') === '1',
            history: q.get('history') ? { kind: q.get('history'), offset: int('offset') || 0 } : undefined,
          };
          if (q.get('audit') === '1') {
            const wsId = q.get('id') || '';
            const list = store.load().members[wsId];
            if (list?.find((m) => m.email === email && m.active)?.role !== 'owner') {
              return json(res, 403, { error: 'Yetki geçmişini yalnızca alan yöneticisi görebilir.' });
            }
            return json(res, 200, { audit: store.permissionLog(wsId, list.map((m) => m.email), int('offset') || 0) });
          }
          const result = service.get(email, q.get('id') || '', q.get('task') || '', q.get('file') || '', opts);
          // Değişiklik yoksa kısa cevap: ek alan eklenmez
          if (result.unchanged) return json(res, 200, result);
          return json(res, 200, { ...result, mcpEnabled: !!mcp && !isGuestEmail(email) });
        }
        if (req.method !== 'POST') return json(res, 405, { error: 'Yöntem desteklenmiyor.' });
        // Başka sitelerden gelen istekleri reddet (CSRF): kaynak bilgisi varsa uygulama adresiyle aynı olmalı.
        const origin = req.headers.origin;
        const fetchSite = req.headers['sec-fetch-site'];
        if (origin ? origin !== appOrigin : fetchSite && fetchSite !== 'same-origin') {
          return json(res, 403, { error: 'İstek kaynağı reddedildi.' });
        }
        if (!origin && !fetchSite) return json(res, 403, { error: 'İstek kaynağı belirtilmemiş.' });
        if (!String(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 415, { error: 'JSON bekleniyor.' });
        const body = await readJson(req);
        if (body.action === 'flush') {
          const member = store.load().members[body.id]?.find((m) => m.email === email && m.active);
          if (member?.role !== 'owner') return json(res, 403, { error: 'Bu işlemi yalnızca alan yöneticisi yapabilir.' });
          const r = await flushMail();
          return json(res, 200, { configured: !!mailer, accepted: r.accepted || 0 });
        }
        const demoError = body.action === 'member' ? demo?.memberError(body.id, body.email) : null;
        if (demoError) return json(res, 400, { error: demoError });
        store.history.takeActivityKinds();
        // Yetki geçmişi: üye değişikliğinde eski rol ve durum, değişiklikten önce okunur
        // Kopya alınır: servis üye kaydını yerinde günceller (Object.assign), başvuru eski değeri kaybettirir
        const found = body.action === 'member'
          ? store.load().members[body.id]?.find((m) => m.email === String(body.email || '').trim().toLowerCase())
          : null;
        const before = found ? { role: found.role, active: found.active } : null;
        const target = body.action === 'member' ? String(body.email || '').trim().toLowerCase() : '';
        const hadAccess = target && hasAccess(target);
        const result = service.post(email, body);
        if (target && hadAccess !== hasAccess(target)) closeAccess(target);
        // Ölçüm: kaydın ürettiği yeni geçmiş kayıtlarının türü (oluşturma, durum, düzenleme, engel). Yalnız tür adı arayüze
        // döner, ortak ölçüme arayüz bildirir (src/lib/olcum.js); içerik yazılmaz, ölçüm kapalıyken alan hiç eklenmez.
        const turler = body.action === 'save' || body.action === 'patch' ? store.history.takeActivityKinds() : ['comment', 'attach'].includes(body.action) ? [body.action] : [];
        const olaylar = olcumAdresi && demo.sandboxOf(email) ? [...new Set(turler)].map((t) => 'is:' + t) : [];
        if (['save', 'patch', 'restore', 'archive_days', 'member', 'policy', 'create', 'attach', 'detach'].includes(body.action)) {
          store.audit(email, body.action, auditDetail(body, before));
        }
        flushMail();
        return json(res, 200, olaylar.length ? { ...result, olaylar } : result);
      } catch (err) {
        if (err.status) return json(res, err.status, { error: err.message });
        // Servisin kendi iş kuralı hataları (Error) kullanıcıya gösterilir; beklenmeyenler (TypeError, şema hatası…) gösterilmez.
        if (!(err instanceof Error) || err.constructor !== Error) {
          log(`API hatası: ${err?.stack || err}`);
          return json(res, 400, { error: 'İstek işlenemedi.' });
        }
        const message = err.message;
        if (message.includes('Kayıt değişti')) return json(res, 409, { error: message, conflicts: err.conflicts || [] });
        const status = /erişimin yok|yetkin(iz)? yok|yalnızca|yalnız (alan yöneticisi|işi yöneten)|görüntüleme rolünde|yetki(si)? gerekir|yetkin yok|sana atanmamış/i.test(message) ? 403 : 400;
        return json(res, status, { error: message });
      }
    }

    // Geri bildirim
    if (path === '/api/feedback' && req.method === 'POST') {
      const session = store.sessions.get(cookieValue(req), config.sessionIdleMinutes);
      if (!session) return json(res, 401, { error: 'Oturum açman gerekiyor.' });
      const origin = req.headers.origin;
      if (!origin || origin !== appOrigin) return json(res, 403, { error: 'İstek kaynağı reddedildi.' });
      if (hesapDegisti(session.email)) return;
      try {
        const body = await readJson(req);
        return json(res, 200, analytics.addFeedback(session.email, { rating: body.rating, message: body.message, screen: body.screen, contact: body.contact === true, contactEmail: body.contactEmail }));
      } catch (err) {
        if (err.status) return json(res, err.status, { error: err.message });
        if (err instanceof Error && err.constructor === Error) return json(res, 400, { error: err.message });
        throw err;
      }
    }

    // Ortak ölçüm paneli için özet: yalnız iç ağdan (Caddy /ic/* yolunu dışarıya kapatır) ve okuma anahtarıyla.
    // Geri bildirimdeki iletişim e-postası çıkarılır; özet takma kimlikli sayılardan oluşur.
    if (path === '/ic/istatistik.json' && req.method === 'GET') {
      const key = config.statsReadKey;
      const m = String(req.headers.authorization || '').match(/^Bearer\s+(\S+)$/i);
      const given = createHash('sha256').update(m?.[1] || '').digest();
      if (key.length < 32 || !m || !timingSafeEqual(given, createHash('sha256').update(key).digest())) return json(res, 404, { error: 'Bulunamadı.' });
      const days = Math.min(Math.max(Number(url.searchParams.get('gun')) || 30, 1), 365);
      const s = analytics.summary({ days });
      s.geriBildirim.son = s.geriBildirim.son.map(({ iletisim, ...f }) => f);
      return json(res, 200, s);
    }

    // Yönetici: kullanım ve geri bildirim özeti
    if ((path === '/yonetim/istatistik' || path === '/yonetim/istatistik.json') && req.method === 'GET') {
      const session = store.sessions.get(cookieValue(req), config.sessionIdleMinutes);
      if (!session) return redirect(res, `${basePath}/auth/login?return_to=${encodeURIComponent(path)}`);
      if (!admins.has(session.email)) return page(res, 403, 'Yetki yok', 'Bu sayfayı yalnızca Pusula yöneticisi (PUSULA_ADMINS) görebilir.');
      const days = Math.min(Math.max(Number(url.searchParams.get('gun')) || 30, 1), 365);
      const summary = analytics.summary({ days });
      if (path.endsWith('.json')) return json(res, 200, summary);
      headers(res, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'" });
      res.statusCode = 200;
      return res.end(analytics.renderPage(summary, basePath, olcumAdresi && `${olcumAdresi}/yonetim/p/${config.olcumProje}`));
    }

    // MCP kapısı
    if (path === '/mcp') {
      if (!mcp) return json(res, 404, { error: 'MCP kapısı bu kurulumda kapalı.' });
      // Tarayıcıdan gelen istekler yalnızca uygulamanın kendi adresinden kabul edilir (DNS rebinding'e karşı).
      const origin = req.headers.origin;
      if (origin && origin !== appOrigin) return json(res, 403, { error: 'İstek kaynağı reddedildi.' });
      const caller = mcpUser(req);
      const email = caller?.email;
      if (!email) {
        // İstemciye yetkiyi nereden alacağını söyler (MCP Authorization: RFC 9728 korumalı kaynak üst verisi)
        const presented = /^Bearer\s+\S+/i.test(String(req.headers.authorization || ''));
        res.setHeader('WWW-Authenticate', `Bearer resource_metadata="${oauth.resourceMetadataUrl}"${presented ? ', error="invalid_token"' : ''}`);
        return json(res, 401, { error: 'Geçerli bir MCP erişim anahtarı gerekli.' });
      }
      if (!admins.has(email) && !isMember(email)) return json(res, 403, { error: 'Pusula erişimin kaldırılmış.' });
      // Durumsuz (stateless) çalışır: yalnızca POST. Sunucudan istemciye akış (GET) ve oturum kapatma (DELETE) yok.
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return json(res, 405, { error: 'Yöntem desteklenmiyor.' });
      }
      try {
        const body = await readJson(req);
        // Bağlı uygulamalar sayfası için son kullanım ve araç adı (argümanlar yazılmaz).
        // Yalnız okuma izninde reddedilen yazma çağrısı "son işlemler"e yazılmaz (yapılmamış işlem yapılmış gibi görünmesin).
        const grant = caller.grantId;
        const toolOf = (m) => (m?.method === 'tools/call' && !(caller.scope?.readOnly && WRITE_TOOL_NAMES.has(m.params?.name)) ? m.params?.name : null);
        if (grant) for (const m of Array.isArray(body) ? body : [body]) oauth.recordUse(grant, toolOf(m));
        // Yanıt dili: bağlantı adresindeki ?lang=, yoksa demo alanının açıldığı dil (araç girdisindeki `dil` her ikisini de geçer).
        const q = url.searchParams.get('lang');
        const mcpLang = q === 'en' || q === 'tr' ? q : demo?.sandboxOf(email)?.demo?.lang || 'tr';
        return await mcp.handle(req, res, email, body, mcpLang, caller.scope);
      } catch (err) {
        if (err.status) return json(res, err.status, { error: err.message });
        throw err;
      }
    }

    // Arayüz (tek dosya)
    if ((req.method === 'GET' || req.method === 'HEAD') && (path === '/' || path === '/index.html')) {
      // Tek dosyalık derleme betiği satır içinde taşır (özetiyle izinli); dış adrese bağlantı ve çerçevelenme kapalı.
      headers(res, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': `default-src 'self'; script-src 'self' ${betikOzetleri}${olcumAdresi && ' ' + olcumAdresi}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'${olcumAdresi && ' ' + olcumAdresi}; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`, 'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' });
      return sayfaGonder(req, res, sayfa);
    }
    return page(res, 404, 'Sayfa bulunamadı', 'Aradığın sayfa yok.', { href: `${basePath}/`, text: "Pusula'ya dön" });
  }

  return {
    handle: (req, res) =>
      handle(req, res).catch((err) => {
        log(`Sunucu hatası: ${err.stack || err.message}`);
        if (!res.headersSent) json(res, 500, { error: 'Sunucu hatası.' });
      }),
    flushMail,
    sendDigest,
    purgeOAuth: () => oauth?.purge(),
    cleanupDemo: (now) => (purgeGuestOpens(now), demo?.cleanup(now) || 0),
    purgeAnalytics: () => analytics.purge(),
    analytics,
    service,
  };
}
