// Claude'dan kullanım ve geri bildirim: "Kaç kişi Claude ile denedi, hangi araçları kullandı, ne düşünüyor?"
//
// Web kullanımı burada ölçülmez (31 Aralık 2026): ziyaretçi, ekran, süre ve işlemler ortak servistedir (olcum.ysfdurak.com;
// src/lib/olcum.js). Önceden ikisi de buradaydı ve ziyaretçi, demo isteği sunucuya ulaşınca sayılıyordu: sayfayı hiç
// kullanmayan robot da kişi görünüyordu. Claude (MCP) kullanımını ortak servis göremez, çünkü tarayıcıdan geçmez.
//
// Gizlilik kararları:
//   - Yalnızca ZİYARETÇİ DEMO alanları kaydedilir. Şirket kurulumunda çalışan takibi yapılmaz (DEMO_MODE kapalıyken hiçbir kayıt yok).
//   - Kayıtta e-posta yok: kişi, sunucuya özel gizli bir anahtarla üretilen takma kimlikle (HMAC) tutulur.
//     Demo alanı silindikten sonra da sayılar kalır ama kimin olduğu geri çıkarılamaz.
//   - İçerik yok: "iş oluşturma aracı kullanıldı" yazılır, işin adı yazılmaz.
//   - Kayıtlar ANALYTICS_RETENTION_DAYS (varsayılan 180) gün sonra silinir.
//   - Geri bildirimde e-posta YALNIZCA kişi "bana dönebilirsin" derse saklanır.
import { createHmac, randomBytes } from 'node:crypto';
import { kurulumGunu } from '../src/shared/saat-dilimi.js';

const NAME = /^[a-z0-9_:-]{1,48}$/;
// Otomatik ziyaretler ölçülmez: Claude'un sayfa kontrolleri ve testleri, otomatik/başsız tarayıcılar, botlar.
// Ortak ölçüm servisiyle aynı kalıp (ysfdurak.com → sunucu/olcum/src/uygulama.js).
export const OTOMASYON = /HeadlessChrome|Playwright|Puppeteer|Selenium|PhantomJS|Claude|Anthropic|Lighthouse|bot\b|crawler|spider|python-requests|curl\/|wget|node-fetch|undici|Go-http-client|axios/i;
/** Tarayıcıdan gelen isteğin otomatik olup olmadığı (navigator.webdriver sunucuda görünmez; tarayıcı kimliğine bakılır). */
/** Ölçüm dışı istek: otomatik tarayıcı ya da site sahibinin ?olcum=kapat ile bıraktığı ortak çerez (ysfdurak.com → olcum.js). */
export const isAutomated = (req) =>
  OTOMASYON.test(String(req?.headers?.['user-agent'] || '')) || /(?:^|;\s*)olcum_kapali=1(?:;|$)/.test(String(req?.headers?.cookie || ''));
const DAY = 864e5;

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const dayKey = kurulumGunu;

/** Kayıt adlarının Türkçe karşılıkları (yönetici sayfası için). */
export const LABELS = { 'is:geri_bildirim': 'Geri bildirim gönderdi' };
/** Geri bildirimin yazıldığı ekranın adı. */
const EKRANLAR = { mine: 'Benim panom', dashboard: 'Ekip panosu', tasks: 'İş listesi', team: 'Ekipler', projects: 'Projeler', decisions: 'Kararlar', blockers: 'Engeller', notifications: 'Bildirimler', archive: 'Arşiv', settings: 'Ayarlar', claude: 'Claude' };
export const label = (key) => LABELS[key] || (key.startsWith('claude:') ? 'Claude: ' + key.slice(7) : key);

/**
 * @param {object} o
 * @param {import('node:sqlite').DatabaseSync} o.db
 * @param {(email: string) => boolean} o.shouldTrack   bu kişi ölçülür mü (yalnızca demo ziyaretçileri)
 * @param {number} [o.retentionDays]
 * @param {() => number} [o.now]
 * @param {(email: string) => boolean} [o.isGuest]  girişsiz demo misafiri mi: adresi teknik bir kimliktir, iletişim adresi sayılmaz
 * @param {(haber: {puan: number|null, ekran: string, kanal: string, cevap: boolean}) => void} [o.onFeedback]  yeni görüş haberi (metin ve e-posta verilmez)
 */
export function createAnalytics({ db, shouldTrack, retentionDays = 180, now = () => Date.now(), isGuest = () => false, onFeedback = () => {} }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS analytics_events (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, visitor TEXT NOT NULL, event TEXT NOT NULL, channel TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS analytics_events_at ON analytics_events (at);
    CREATE TABLE IF NOT EXISTS analytics_excluded (visitor TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS feedback (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, visitor TEXT NOT NULL, email TEXT,
      rating INTEGER, message TEXT NOT NULL, screen TEXT, channel TEXT NOT NULL);
  `);
  // Takma kimlik anahtarı: sunucuya özel, ilk açılışta üretilir ve veritabanında kalır (yedekle birlikte taşınır).
  let salt = db.prepare("SELECT value FROM settings WHERE key = 'analytics_salt'").get()?.value;
  if (!salt) {
    salt = randomBytes(32).toString('base64url');
    db.prepare("INSERT INTO settings (key, value) VALUES ('analytics_salt', ?)").run(salt);
  }
  const visitorOf = (email) => createHmac('sha256', salt).update(String(email).toLowerCase()).digest('base64url').slice(0, 22);

  /** Otomatik bir tarayıcıyla açılan demo hesabı: bundan sonraki hiçbir Claude kullanımı yazılmaz. Takma kimlikle tutulur. */
  function exclude(email) {
    if (email) db.prepare('INSERT OR IGNORE INTO analytics_excluded (visitor) VALUES (?)').run(visitorOf(email));
  }
  const excluded = (email) => !!db.prepare('SELECT 1 FROM analytics_excluded WHERE visitor = ?').get(visitorOf(email));

  /** Claude'dan bir kullanım. `event` "tür:ad" biçiminde (ör. "claude:panom"). Ölçülmeyen kişide hiçbir şey yazılmaz. */
  function track(email, event) {
    if (!email || !NAME.test(event) || !shouldTrack(email) || excluded(email)) return false;
    db.prepare('INSERT INTO analytics_events (at, visitor, event, channel) VALUES (?, ?, ?, ?)').run(now(), visitorOf(email), event, 'claude');
    return true;
  }

  /** Geri bildirim: herkes gönderebilir (şirket pilotunda da işe yarar); e-posta yalnızca izinle. */
  function addFeedback(email, { rating, message, screen = '', contact = false, contactEmail = '', channel = 'web' }) {
    const text = String(message || '').trim();
    const score = rating === undefined || rating === null || rating === '' ? null : Number(rating);
    if (!text && score === null) throw Error('Bir puan ver ya da birkaç kelime yaz.');
    if (text.length > 2000) throw Error('Geri bildirim en fazla 2.000 karakter olabilir.');
    if (score !== null && !(Number.isInteger(score) && score >= 1 && score <= 5)) throw Error('Puan 1 ile 5 arasında olmalı.');
    // Misafirin hesabı yok: teknik adresi (misafir-…@misafir.example.test) kaydedilse cevap hiçbir yere gitmezdi.
    const reply = !contact ? null : isGuest(email) ? String(contactEmail || '').trim() : email;
    if (contact && isGuest(email) && (reply.length > 200 || !/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(reply) || isGuest(reply))) throw Error('Cevap için geçerli bir e-posta adresi yaz ya da kutunun işaretini kaldır.');
    db.prepare('INSERT INTO feedback (at, visitor, email, rating, message, screen, channel) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(now(), visitorOf(email), reply, score, text, String(screen).slice(0, 48), channel === 'claude' ? 'claude' : 'web');
    if (channel === 'claude') track(email, 'is:geri_bildirim');
    try {
      onFeedback({ puan: score, ekran: String(screen).slice(0, 48), kanal: channel === 'claude' ? 'claude' : 'web', cevap: !!reply });
    } catch {
      // Haber verilemese de görüş kaydedildi; gönderen hata görmez.
    }
    return { ok: true };
  }

  function purge() {
    const cutoff = now() - retentionDays * DAY;
    db.prepare('DELETE FROM analytics_events WHERE at <= ?').run(cutoff);
    db.prepare('DELETE FROM feedback WHERE at <= ?').run(cutoff);
  }

  /**
   * Yönetici özeti: Claude'dan kullananlar, kullandıkları araçlar ve geri bildirimler. `days` takvim günüdür (kurulumun saat
   * dilimi): days=1 bugün 00:00'dan beri. Ortak paneldeki dönemle aynı; kayan 24 saat dün akşamı da "bugün" sayıyordu.
   */
  function summary({ days = 30 } = {}) {
    const t = now();
    const gunler = Array.from({ length: days }, (_, i) => dayKey(t - (days - 1 - i) * DAY));
    const icinde = (r) => dayKey(r.at) >= gunler[0];
    const since = t - (days + 1) * DAY;
    // Ortak servisten önceki web kayıtları (channel = 'web') sayılmaz; saklama süresi dolunca silinir.
    const rows = db.prepare("SELECT at, visitor, event FROM analytics_events WHERE at > ? AND channel = 'claude' ORDER BY at").all(since).filter(icinde);
    const kisi = (liste) => new Set(liste.map((r) => r.visitor)).size;

    const counts = new Map();
    for (const r of rows) {
      if (r.event.startsWith('oturum:')) continue;
      const c = counts.get(r.event) || { olay: r.event, ad: label(r.event), kanal: 'claude', kullanim: 0, kisi: new Set() };
      c.kullanim++;
      c.kisi.add(r.visitor);
      counts.set(r.event, c);
    }
    const features = [...counts.values()].map((c) => ({ ...c, kisi: c.kisi.size })).sort((a, b) => b.kisi - a.kisi || b.kullanim - a.kullanim);

    const feedbackRows = db.prepare('SELECT at, email, rating, message, screen, channel FROM feedback WHERE at > ? ORDER BY at DESC').all(since).filter(icinde);
    const rated = feedbackRows.filter((f) => f.rating);
    return {
      donem: { gun: days, baslangic: gunler[0], bitis: gunler.at(-1) },
      claudeKullanan: kisi(rows),
      claudeBaglayan: kisi(rows.filter((r) => r.event === 'oturum:claude_baglandi')),
      gunluk: gunler.map((gun) => ({ gun, kisi: kisi(rows.filter((r) => dayKey(r.at) === gun)) })),
      ozellikler: features,
      geriBildirim: {
        adet: feedbackRows.length,
        ortalamaPuan: rated.length ? Math.round((rated.reduce((s, f) => s + f.rating, 0) / rated.length) * 10) / 10 : null,
        son: feedbackRows.slice(0, 50).map((f) => ({ tarih: dayKey(f.at), puan: f.rating, metin: f.message, ekran: f.screen, kanal: f.channel, iletisim: f.email && !isGuest(f.email) ? f.email : '' })),
      },
    };
  }

  /** Yönetici sayfası (sunucuda üretilen HTML; dış kaynak yok). */
  function renderPage(s, basePath = '', panel = '') {
    const card = (value, text) => `<div style="background:#fff;border:1px solid #e6eae1;border-radius:10px;padding:14px 16px"><div style="font-size:26px;font-weight:700">${value}</div><div style="color:#5d6f66;font-size:12px">${text}</div></div>`;
    const features = s.ozellikler.length
      ? s.ozellikler.map((f) => `<tr><td>${escapeHtml(f.ad)}</td><td style="text-align:right">${f.kisi}</td><td style="text-align:right">${f.kullanim}</td></tr>`).join('')
      : `<tr><td colspan="3" style="color:#5d6f66">Bu dönemde Claude'dan kullanan yok.</td></tr>`;
    const fb = s.geriBildirim.son.length
      ? s.geriBildirim.son
          .map((f) => `<li style="border-top:1px solid #eef0ea;padding:10px 0"><div style="font-size:12px;color:#5d6f66">${f.tarih} · ${f.kanal === 'claude' ? 'Claude' : 'Web'}${f.ekran ? ' · ' + escapeHtml(EKRANLAR[f.ekran] || f.ekran) : ''}${f.puan ? ' · ' + '★'.repeat(f.puan) + '☆'.repeat(5 - f.puan) : ''}${f.iletisim ? ' · <b>' + escapeHtml(f.iletisim) + '</b>' : ''}</div>${f.metin ? `<div style="white-space:pre-wrap">${escapeHtml(f.metin)}</div>` : ''}</li>`)
          .join('')
      : '<li style="color:#5d6f66">Henüz geri bildirim yok.</li>';
    return `<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Kullanım · Pusula</title>
<style>body{font-family:Segoe UI,Arial,sans-serif;background:#f7f8f4;color:#243c33;margin:0}main{max-width:900px;margin:0 auto;padding:24px 16px}h1{font-size:22px;margin:4px 0}h2{font-size:15px;margin:26px 0 10px}table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #e6eae1;border-radius:10px;font-size:13px}td,th{padding:8px 10px;border-top:1px solid #eef0ea;text-align:left}th{color:#5d6f66;font-weight:600;border-top:0}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}a{color:#2c6549}</style></head>
<body><main><p style="font-weight:bold;margin:0">pusula.</p><h1>Claude'dan kullanım ve geri bildirim</h1>
<p style="color:#5d6f66;margin:0">${s.donem.gun === 1 ? 'Bugün' : `Son ${s.donem.gun} gün`} (${s.donem.baslangic} – ${s.donem.bitis}). Yalnızca ziyaretçi demo alanları; kişiler takma kimlikle sayılır. <a href="${basePath}/yonetim/istatistik.json">JSON</a></p>
${panel ? `<p>Ziyaretçiler, ekranlar, süreler ve işlemler ortak panelde: <a href="${escapeHtml(panel)}">${escapeHtml(panel)}</a></p>` : ''}
<h2>Özet</h2><div class="grid">${card(s.claudeKullanan, "Claude'dan kullanan")}${card(s.claudeBaglayan, "Claude'u bağlayan")}${card(s.geriBildirim.ortalamaPuan ?? '–', `ortalama puan (${s.geriBildirim.adet} geri bildirim)`)}</div>
<h2>Claude'dan neleri denediler?</h2><table><tr><th>Araç</th><th style="text-align:right">Kişi</th><th style="text-align:right">Kullanım</th></tr>${features}</table>
<h2>Geri bildirimler</h2><ul style="list-style:none;margin:0;padding:4px 14px;background:#fff;border:1px solid #e6eae1;border-radius:10px">${fb}</ul>
<p style="margin-top:20px"><a href="${basePath}/">Pusula'ya dön</a></p></main></body></html>`;
  }

  return { track, exclude, addFeedback, summary, renderPage, purge, visitorOf };
}
