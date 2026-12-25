// Kullanıcı gibi deneyen ajan: uygulamayı personalarla gerçekten kullanır ve kırmaya çalışır.
// Ne yapar ve neden: docs/AJAN.md
//
// Kullanım:
//   npm run test:ajan                     derler, kendi sunucusunu (demo + MCP, geçici veri) başlatır, turu koşar
//   node tests/ajan/ajan.mjs <adres>      çalışan bir sunucuya karşı koşar (yalnız yerel/deneme sunucusu!)
// Ortam: AJAN_CIKTI (rapor klasörü, varsayılan tmp/ajan), CHROME_PATH (isteğe bağlı tarayıcı yolu),
//        AJAN_MCP_ANAHTARI (dış sunucuda MCP denemesi için), AJAN_ETIKET (rapora not, ör. "yük altında").
// Çıkış kodu: kritik ya da yüksek bulgu varsa 1 (CI ve gece koşusu bununla uyarır), yoksa 0.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const CIKTI = resolve(process.env.AJAN_CIKTI || 'tmp/ajan');
const KANIT = join(CIKTI, 'kanit') + '/';
mkdirSync(KANIT, { recursive: true });
const YEREL_ANAHTAR = 'yerel-ajan-anahtari-' + '0'.repeat(40);
const HIZLI = 'input[placeholder^="Ne yapılacak?"]';
const HIZLI_AC = '.quick-create-ac'; // telefonda hızlı ekleme bu düğmenin arkasında (PUS-05)
const KOSU = Date.now().toString(36); // her koşu kendi hesaplarını açar: önceki koşunun verisi sayıma karışmasın

/** Adres verilmediyse sunucuyu kendimiz başlatırız: geçici klasör, demo alanları, MCP açık, e-posta kapalı. */
let sunucu = null;
let BASE = process.argv[2];
let MCP_ANAHTARI = process.env.AJAN_MCP_ANAHTARI || '';
if (!BASE) {
  const port = 5700 + Math.floor(Math.random() * 300);
  BASE = `http://localhost:${port}`;
  MCP_ANAHTARI = YEREL_ANAHTAR;
  const env = {
    ...process.env, NODE_ENV: '', AUTH_MODE: 'dev', DEMO_MODE: 'true', PUSULA_ADMINS: 'yonetici@sirket.test',
    PUSULA_WORKSPACE_NAME: 'Depo Pilotu', APP_URL: BASE + '/', PORT: String(port), HOST: '127.0.0.1',
    DATA_DIR: mkdtempSync(join(tmpdir(), 'pusula-ajan-')), MAIL_MODE: 'off',
    MCP_ENABLED: 'true', MCP_TOKENS: `yonetici@sirket.test:${YEREL_ANAHTAR}`,
  };
  sunucu = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((ok, hata) => {
    sunucu.stdout.on('data', (d) => String(d).includes('Pusula pilot sunucusu') && ok());
    sunucu.stderr.on('data', (d) => process.stderr.write(d));
    sunucu.on('exit', (c) => hata(new Error('sunucu kapandı: ' + c)));
  });
}
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});

// ---------- Ortak araçlar ----------
const bulgular = [];
const gecenler = [];
let no = 0;
async function bulgu(seviye, persona, baslik, { adimlar = [], beklenen = '', gercek = '', page = null } = {}) {
  no += 1;
  let kanit = null;
  if (page) { kanit = `kanit/${String(no).padStart(2, '0')}.png`; await page.screenshot({ path: join(CIKTI, kanit) }).catch(() => {}); }
  bulgular.push({ no, seviye, persona, baslik, adimlar, beklenen, gercek, kanit });
  console.log(`BULGU [${seviye}] (${persona}) ${baslik}\n   beklenen: ${beklenen}\n   gerçek:   ${gercek}`);
}
const gecti = (persona, ne) => { gecenler.push({ persona, ne }); console.log(`geçti   (${persona}) ${ne}`); };
// Ajan yarıda çökerse ÖZET satırı yazılmaz; gece yük testi ve PR duman adımı bunu kırmızı sayar. Çöküş nedeni tek satırda
// görünsün diye (24 Aralık 2026: telefon personası 45 sn bekleyip düştü, yük testi yeşil kaldı).
for (const olay of ['uncaughtException', 'unhandledRejection']) {
  process.on(olay, (e) => {
    console.log(`AJAN ÇÖKTÜ (${gecenler.length} deneme geçmiş, ${bulgular.length} bulgu vardı): ${String(e?.stack || e).split('\n').slice(0, 3).join(' | ')}`);
    if (sunucu) sunucu.kill('SIGTERM');
    process.exit(2);
  });
}

/** Persona için tarayıcı bağlamı: dev girişiyle oturum açar, demo alanına gelir. */
async function oturum(email, { viewport = { width: 1440, height: 900 }, olcek = 1 } = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: olcek, locale: 'tr-TR', timezoneId: 'Europe/Istanbul' });
  const page = await ctx.newPage();
  page._hatalar = [];
  page.on('pageerror', (e) => page._hatalar.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && page._hatalar.push('konsol: ' + m.text()));
  page._istekler = [];
  page.on('request', (r) => { if (r.url().endsWith('/api/workspace') && r.method() === 'POST') page._istekler.push(r.postData()); });
  await page.goto(`${BASE}/auth/dev?email=${encodeURIComponent(email.replace('@', '+' + KOSU + '@'))}`);
  await page.goto(BASE + '/');
  // Pano açıldı mı: geniş ekranda hızlı ekleme kutusu, telefonda (≤700 px) onun kapalı düğmesi görünür (PUS-05, 24 Aralık 2026).
  // Yalnız kutuyu beklemek telefon personasında 45 sn bekleyip ajanı çökertiyordu; gece yük testinde ÖZET çıkmadı.
  await page.waitForSelector(`${HIZLI}:visible, ${HIZLI_AC}:visible`, { timeout: 45000 }); // yük altında açılış uzayabilir
  return { ctx, page };
}
/** Hızlı ekleme kutusu kapalıysa (telefon) düğmesine basıp açar; kutu görünür olunca döner. */
async function hizliKutu(page) {
  if (!(await page.isVisible(HIZLI)) && (await page.isVisible(HIZLI_AC))) await page.click(HIZLI_AC);
  await page.waitForSelector(`${HIZLI}:visible`, { timeout: 15000 });
  return HIZLI;
}
/**
 * Hızlı ekle + Enter. Sabit süre beklemez, kaydın sunucu yanıtını bekler (en çok 30 sn): yük altında yanıt
 * saniyeler sürebilir; sabit 700 ms beklemek "iş görünmüyor" yanlış alarmı üretiyordu. Boş metinde istek gitmez.
 */
const hizliEkle = async (page, metin) => {
  const yanit = metin.trim()
    ? page.waitForResponse((r) => r.url().endsWith('/api/workspace') && r.request().method() === 'POST', { timeout: 30000 }).catch(() => null)
    : null;
  await page.fill(await hizliKutu(page), metin);
  await page.keyboard.press('Enter');
  if (yanit) await yanit;
  await page.waitForTimeout(yanit ? 300 : 700);
};
/** Metin görünene kadar bekle (en çok 10 sn); görünürse true. */
const gorunur = (page, metin) => page.getByText(metin).first().waitFor({ timeout: 10000 }).then(() => true, () => false);
const isListesi = async (page) => { await page.click('.sidebar nav button:has-text("İş listesi")'); await page.waitForTimeout(600); };
const api = async (ctx, method = 'GET', body, query = '') => {
  const r = method === 'GET'
    ? await ctx.request.get(`${BASE}/api/workspace${query}`)
    : await ctx.request.post(`${BASE}/api/workspace`, { data: body, headers: { origin: BASE, 'content-type': 'application/json' } });
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status(), json: j };
};

/** Ekrana değil sunucuya bak: verilen başlıkta kaç iş kayıtlı (yanlış alarmı önler). */
const isSay = async (ctx, baslik) => {
  await new Promise((r) => setTimeout(r, 800));
  const ws = (await api(ctx)).json.workspaces[0].id;
  const d = (await api(ctx, 'GET', null, `?id=${encodeURIComponent(ws)}`)).json || {};
  const isler = d.state?.tasks || d.data?.tasks || [];
  return isler.filter((t) => t.title === baslik).length;
};

// =====================================================================
// PERSONA 1 — Acelesi olan depo çalışanı (vardiya başı, hızlı giriş)
// =====================================================================
{
  const P = 'Acele eden çalışan';
  const { ctx, page } = await oturum('acele@gmail.test');

  // 1a. Boş ve yalnız boşluk
  const once = (await api(ctx)).json;
  await hizliEkle(page, '');
  await hizliEkle(page, '     ');
  await isListesi(page);
  const bosSatir = await page.locator('text=/^\\s*$/').count();
  const metin = await page.locator('main').innerText().catch(() => '');
  if (/Başlıksız|\(boş\)/i.test(metin)) await bulgu('orta', P, 'Boş/boşluk başlıkla iş açılabiliyor', { adimlar: ['Hızlı ekle kutusuna yalnız boşluk yaz', 'Enter'], beklenen: 'İş açılmamalı, uyarı çıkmalı', gercek: 'Listede başlıksız iş görünüyor', page });
  else gecti(P, 'Boş ve yalnız boşluklu başlıkla iş açılmıyor');
  void bosSatir; void once;

  // 1b. Enter'a hızlı iki kez basma (çift kayıt?)
  await page.click('.sidebar nav button:has-text("Benim panom")');
  await page.waitForTimeout(500);
  await page.fill(await hizliKutu(page), 'Rampa 4 forklift kontrolü');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {}); // iki istek de bitsin (yük altında uzun sürebilir)
  const cift = await isSay(ctx, 'Rampa 4 forklift kontrolü');
  if (cift > 1) await bulgu('yüksek', P, 'Enter\'a hızlı iki kez basınca aynı iş iki kez açılıyor', { adimlar: ['Başlık yaz', 'Enter + Enter (hızlı)'], beklenen: '1 iş', gercek: `${cift} iş`, page });
  else gecti(P, `Çift Enter tek iş açıyor (${cift})`);

  // 1c. Çok uzun başlık (5000 karakter) — arayüz taşmaması ve kayıt
  await page.click('.sidebar nav button:has-text("Benim panom")');
  const uzun = 'Uzun' + 'x'.repeat(4996);
  await hizliEkle(page, uzun);
  await isListesi(page);
  const tasma = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (tasma > 4) await bulgu('düşük', P, 'Çok uzun başlık sayfayı yatay taşırıyor', { adimlar: ['5000 karakterlik başlıkla iş aç', 'İş listesine git'], beklenen: 'Başlık kırpılmalı / satır kaydırılmalı', gercek: `Sayfa ${tasma}px yatay taşıyor`, page });
  else gecti(P, 'Uzun başlık sayfayı taşırmıyor');

  // 1d. Kod / HTML enjeksiyonu başlıkta
  await page.click('.sidebar nav button:has-text("Benim panom")');
  await hizliEkle(page, '<img src=x onerror="window.__xss=1"> Palet <b>kalın</b>');
  await isListesi(page);
  const xss = await page.evaluate(() => window.__xss === 1);
  if (xss) await bulgu('kritik', P, 'Başlıktaki HTML çalışıyor (XSS)', { page, beklenen: 'Metin olarak görünmeli', gercek: 'onerror çalıştı' });
  else gecti(P, 'HTML başlık metin olarak gösteriliyor, çalışmıyor');

  // 1e. Emoji, Türkçe karakter, sağdan sola metin
  await page.click('.sidebar nav button:has-text("Benim panom")');
  await hizliEkle(page, 'İŞÇİ SAĞLIĞI 🦺 kontrolü — מחסן');
  await isListesi(page);
  if (await gorunur(page, 'İŞÇİ SAĞLIĞI')) gecti(P, 'Emoji / Türkçe büyük harf / RTL başlık korunuyor');
  else await bulgu('orta', P, 'Türkçe/emoji başlık bozuluyor', { page });

  // 1f. Türkçe büyük-küçük harf araması (iş listesi arama kutusu)
  const arama = page.locator('input[type="search"], input[placeholder*="Ara"], input[placeholder*="ara"]').first();
  if (await arama.count()) {
    for (const [soz, beklenen] of [['işçi', 'İŞÇİ SAĞLIĞI'], ['ISCI', null], ['sağlığı', 'İŞÇİ SAĞLIĞI']]) {
      await arama.fill(soz);
      const var_ = beklenen ? await gorunur(page, 'İŞÇİ SAĞLIĞI') : (await page.waitForTimeout(800), await page.locator('text=İŞÇİ SAĞLIĞI').count());
      if (beklenen && !var_) await bulgu('orta', P, `Türkçe aramada "${soz}" ile "İŞÇİ SAĞLIĞI" bulunamıyor`, { adimlar: ['İş listesi', `Ara: ${soz}`], beklenen: 'Büyük/küçük harf ve İ/i farkı gözetilmeden bulunmalı', gercek: 'Sonuç yok', page });
      else if (beklenen) gecti(P, `Arama "${soz}" → bulundu`);
      else console.log(`bilgi   (${P}) "${soz}" (Türkçe harfsiz) araması: ${var_ ? 'buluyor' : 'bulmuyor'}`);
    }
    await arama.fill('');
  } else console.log('bilgi   İş listesinde arama kutusu bulunamadı');

  if (page._hatalar.length) await bulgu('orta', P, 'Konsolda JavaScript hatası', { gercek: page._hatalar.slice(0, 3).join(' | '), page });
  await ctx.close();
}

// =====================================================================
// PERSONA 2 — İlk kez gelen ziyaretçi, telefonda, büyük yazı
// =====================================================================
{
  const P = 'Telefonda ilk kez gelen';
  const { ctx, page } = await oturum('telefon@gmail.test', { viewport: { width: 360, height: 740 }, olcek: 3 });
  await page.addStyleTag({ content: 'html{font-size:125%!important}' });
  await page.waitForTimeout(600);
  const tasma = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (tasma > 4) await bulgu('orta', P, '360px telefonda büyük yazıyla sayfa yatay taşıyor', { adimlar: ['Android boyutu 360×740', 'Yazı %125'], beklenen: 'Yatay kaydırma olmamalı', gercek: `${tasma}px taşma`, page });
  else gecti(P, '360px + %125 yazıda yatay taşma yok');
  // Dokunma hedefleri: 32px'ten küçük görünür düğmeler
  const kucuk = await page.evaluate(() => [...document.querySelectorAll('button, a, select, input')]
    .filter((e) => {
      const r = e.getBoundingClientRect(); const s = getComputedStyle(e);
      // Görünmez dokunma kenarı (::after { inset: -7px }) da basılabilir alana sayılır
      const a = getComputedStyle(e, '::after'); const ek = a.content !== 'none' && a.position === 'absolute' ? -2 * (parseFloat(a.top) || 0) : 0;
      return r.width > 0 && r.height > 0 && r.top < innerHeight && s.visibility !== 'hidden' && (r.height + ek < 32 || r.width + ek < 32);
    })
    .map((e) => (e.innerText || e.getAttribute('aria-label') || e.placeholder || e.tagName).trim().slice(0, 25)).filter(Boolean));
  if (kucuk.length > 3) await bulgu('düşük', P, `İlk ekranda ${kucuk.length} dokunma hedefi 32px'ten küçük`, { beklenen: 'Parmakla basılacak öğeler ≥ 44px (en az 32px)', gercek: kucuk.slice(0, 8).join(', '), page });
  else gecti(P, 'Dokunma hedefleri yeterli büyüklükte');
  // Menüye ulaşılabiliyor mu?
  const menu = await page.locator('.sidebar nav button:has-text("İş listesi")').isVisible().catch(() => false);
  const menuDugme = await page.getByRole('button', { name: /İş listesi/ }).filter({ visible: true }).count()
    + await page.locator('button[aria-label*="enü"], button:has-text("Menü")').count();
  if (!menu && !menuDugme) await bulgu('orta', P, 'Telefonda İş listesine giden yol görünmüyor', { page });
  else gecti(P, 'Telefonda menüye ulaşılabiliyor');
  await ctx.close();
}

// =====================================================================
// PERSONA 3 — Bağlantısı kopan / yavaş ağdaki saha çalışanı
// =====================================================================
{
  const P = 'Zayıf bağlantı';
  const { ctx, page } = await oturum('saha@gmail.test');
  await ctx.setOffline(true);
  await page.fill(await hizliKutu(page), 'Bağlantısızken açılan iş');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(2500);
  const govde = await page.locator('body').innerText();
  const hamHata = /Failed to fetch|NetworkError|Load failed/i.test(govde);
  const uyari = hamHata || /bağlantı|çevrimdışı|kaydedilemedi|internet|tekrar dene|sunucuya ulaşıl/i.test(govde);
  if (hamHata) await bulgu('orta', P, 'Bağlantı hatası ham İngilizce teknik metinle gösteriliyor', { adimlar: ['Ağ kapalı', 'Hızlı ekle + Enter'], beklenen: 'Türkçe: "Bağlantı yok, iş kaydedilmedi. Bağlantı gelince Ekle\'ye tekrar bas."', gercek: '"Failed to fetch" (Safari\'de "Load failed", Firefox\'ta "NetworkError…"); taslak kutuda kalıyor', page });
  else if (!uyari) await bulgu('yüksek', P, 'Bağlantı yokken iş eklenince kullanıcı uyarılmıyor', { adimlar: ['Ağ kapalı', 'Hızlı ekle + Enter'], beklenen: '"Kaydedilemedi, bağlantı yok" gibi açık bir uyarı', gercek: 'Ekranda uyarı yok; iş kaydedilmiş gibi görünebilir', page });
  else if (/Failed to fetch|NetworkError|Load failed/i.test(govde)) await bulgu('orta', P, 'Bağlantı hatası ham İngilizce teknik metinle gösteriliyor', { adimlar: ['Ağ kapalı', 'Hızlı ekle + Enter'], beklenen: 'Türkçe: "Bağlantı yok, iş kaydedilmedi. Bağlantı gelince Ekle\'ye tekrar bas."', gercek: '"Failed to fetch" (Safari\'de "Load failed", Firefox\'ta "NetworkError…")', page });
  else gecti(P, 'Bağlantı yokken Türkçe uyarı gösteriliyor');
  await ctx.setOffline(false);
  await page.waitForTimeout(25000); // otomatik yenileme ~20 sn
  const kaldi = await isSay(ctx, 'Bağlantısızken açılan iş');
  const taslak = await page.inputValue(HIZLI).catch(() => '');
  console.log(`bilgi   (${P}) bağlantı gelince iş sunucuda: ${kaldi ? 'VAR (yeniden gönderilmiş)' : 'YOK (kaybolmuş)'}`);
  if (!kaldi && !uyari && !taslak) await bulgu('yüksek', P, 'Bağlantısızken girilen iş sessizce kayboluyor', { adimlar: ['Ağ kapalı iş ekle', 'Ağ açılınca sayfayı yenile'], beklenen: 'Ya kuyruğa alınıp gönderilmeli ya da kullanıcı açıkça uyarılmalı', gercek: 'İş yok, uyarı da yoktu', page });

  // Yavaş ağ: her API isteği 4 sn gecikmeli → çift tıklama ve bekleme göstergesi
  await ctx.route('**/api/workspace', async (r) => { await new Promise((s) => setTimeout(s, 4000)); await r.continue(); });
  await page.click('.sidebar nav button:has-text("Benim panom")');
  await page.fill(await hizliKutu(page), 'Yavaş ağda açılan iş');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  const bekleme = (await page.locator('[aria-busy="true"], .spinner').count()) + (await page.getByText(/Kaydediliyor|Gönderiliyor/).count());
  await page.click('button:has-text("Ekle")').catch(() => {});
  await page.waitForTimeout(9000);
  await ctx.unroute('**/api/workspace');
  const kac = await isSay(ctx, 'Yavaş ağda açılan iş');
  if (kac > 1) await bulgu('yüksek', P, 'Yavaş ağda bekleyip tekrar basınca iş iki kez açılıyor', { beklenen: '1', gercek: String(kac), page });
  else gecti(P, `Yavaş ağda tekrar basma çift kayıt üretmiyor (${kac})`);
  if (!bekleme) console.log(`bilgi   (${P}) 4 sn gecikmede "kaydediliyor" göstergesi görülmedi (iyimser arayüz olabilir)`);
  await ctx.close();
}

// =====================================================================
// PERSONA 4 — Aynı işi iki sekmede düzenleyen yönetici
// =====================================================================
{
  const P = 'İki sekmeli yönetici';
  const { ctx, page } = await oturum('yonetici2@gmail.test');
  await hizliEkle(page, 'Çakışma deneme işi');
  const p2 = await ctx.newPage();
  await p2.goto(BASE + '/'); await p2.waitForSelector('.sidebar');
  for (const p of [page, p2]) { await isListesi(p); await p.click('text=Çakışma deneme işi'); await p.waitForTimeout(800); }
  // İki sekme de aynı işi eski hâliyle açık tutarken farklı durum seçer: kim kazanır, ikinci sekme haberdar olur mu?
  const durum = (p) => p.locator('[role="dialog"] .drawer-title-row select').first();
  if (await durum(page).count() && await durum(p2).count()) {
    const kayit1 = page.waitForResponse((r) => r.url().endsWith('/api/workspace') && r.request().method() === 'POST', { timeout: 30000 }).catch(() => null);
    await durum(page).selectOption({ label: 'Devam ediyor' }).catch(() => durum(page).selectOption('doing'));
    await kayit1;
    await durum(p2).selectOption({ label: 'İptal' }).catch(() => durum(p2).selectOption('cancelled'));
    // Çakışma penceresi (ConflictDialog) sunucu yanıtından sonra açılır; yük altında bu saniyeler sürebilir
    const uyardi = await gorunur(p2, /Değişiklikleri karşılaştır|Kayıt değişti/);
    const sunucuda = await (async () => {
      const ws = (await api(ctx)).json.workspaces[0].id;
      const d = (await api(ctx, 'GET', null, `?id=${encodeURIComponent(ws)}`)).json || {};
      return (d.state?.tasks || []).find((t) => t.title === 'Çakışma deneme işi')?.status;
    })();
    const ekranda = await durum(p2).inputValue().catch(() => '?');
    if (uyardi) gecti(P, `İkinci sekmede çakışma penceresi açıldı: kullanıcı değeri seçiyor (sunucu: ${sunucuda})`);
    else if (ekranda !== sunucuda) await bulgu('yüksek', P, 'İkinci sekmenin gösterdiği durum sunucudakiyle farklı', { adimlar: ['Aynı işi iki sekmede aç', '1. sekme: Devam ediyor', '2. sekme: İptal'], beklenen: 'Ekran ile sunucu aynı ya da çakışma uyarısı', gercek: `ekran: ${ekranda}, sunucu: ${sunucuda}`, page: p2 });
    else gecti(P, `İki sekme tutarlı (sunucu: ${sunucuda}, son yazan kazandı)`);
  } else console.log(`bilgi   (${P}) iş ayrıntısında durum seçicisi bulunamadı; çakışma testi atlandı`);
  await ctx.close();
}

// =====================================================================
// PERSONA 5 — Kötü niyetli ziyaretçi (yetki ve izolasyon)
// =====================================================================
{
  const P = 'Kötü niyetli ziyaretçi';
  const a = await oturum('kurban@gmail.test');
  const b = await oturum('saldirgan@gmail.test');
  const wsA = (await api(a.ctx)).json.workspaces[0].id;
  const wsB = (await api(b.ctx)).json.workspaces[0].id;
  // Başkasının çalışma alanını okuma
  const oku = await api(b.ctx, 'GET', null, `?id=${encodeURIComponent(wsA)}`);
  const sizdi = oku.status === 200 && JSON.stringify(oku.json || {}).includes('"tasks"');
  if (sizdi) await bulgu('kritik', P, 'Başka ziyaretçinin demo alanı kimlikle okunabiliyor', { gercek: `GET ?id=${wsA} → 200` });
  else gecti(P, `Başkasının alanını okuma reddedildi (${oku.status})`);
  // Kurbanın kaydettiği isteği saldırgan oturumuyla tekrar gönderme
  await hizliEkle(a.page, 'Kurbanın işi');
  const son = a.page._istekler.at(-1);
  if (son) {
    const r = await api(b.ctx, 'POST', JSON.parse(son));
    if (r.status === 200) await bulgu('kritik', P, 'Başkasının isteği tekrar gönderilince kabul ediliyor', { gercek: `200 ${JSON.stringify(r.json).slice(0, 120)}` });
    else gecti(P, `Başkasının isteğini tekrar gönderme reddedildi (${r.status}: ${r.json?.error})`);
  }
  // Gerçek kişi davet etme (demo kuralı)
  const davet = await api(b.ctx, 'POST', { action: 'member', id: wsB, email: 'gercek.kisi@sirket.com.tr', role: 'editor' });
  if (davet.status === 200) await bulgu('yüksek', P, 'Demo alanına gerçek e-posta davet edilebiliyor', { gercek: '200' });
  else gecti(P, `Demo alanına gerçek kişi daveti reddedildi (${davet.json?.error})`);
  // CSRF: kaynak başlığı başka site
  const csrf = await b.ctx.request.post(`${BASE}/api/workspace`, { data: { action: 'read', id: wsB }, headers: { origin: 'https://kotu.site', 'content-type': 'application/json' } });
  if (csrf.status() === 200) await bulgu('kritik', P, 'Başka siteden gelen istek kabul ediliyor (CSRF)', { gercek: '200' });
  else gecti(P, `Başka kaynaktan istek reddedildi (${csrf.status()})`);
  // Bozuk JSON / beklenmeyen tipler
  for (const govde of [{ action: 'save', id: wsB, state: 'bozuk' }, { action: 'patch', id: wsB, tasks: [{ id: 1, title: { a: 1 } }] }, { action: 'yok_boyle_bir_islem', id: wsB }]) {
    const r = await api(b.ctx, 'POST', govde);
    if (r.status >= 500) await bulgu('yüksek', P, `Bozuk istek sunucu hatası veriyor (${govde.action})`, { gercek: `${r.status}` });
    else gecti(P, `Bozuk istek düzgün reddedildi: ${govde.action} → ${r.status} "${r.json?.error || ''}"`);
  }
  // Çıkış yaptıktan sonra eski çerezle erişim
  const cerez = (await b.ctx.cookies()).map((c) => `${c.name}=${c.value}`).join('; ');
  await b.page.goto(BASE + '/auth/logout'); await b.page.click('button:has-text("Oturumu kapat")').catch(() => {});
  await b.page.waitForTimeout(800);
  const eski = await (await browser.newContext()).request.get(`${BASE}/api/workspace`, { headers: { cookie: cerez } });
  if (eski.status() === 200) await bulgu('yüksek', P, 'Çıkıştan sonra eski oturum çereziyle erişim sürüyor', { gercek: '200' });
  else gecti(P, `Çıkıştan sonra eski çerez geçersiz (${eski.status()})`);
  await a.ctx.close(); await b.ctx.close();
}

// =====================================================================
// PERSONA 6 — Claude üzerinden (MCP) çalışan kullanıcı: bozuk parametreler
// =====================================================================
{
  const P = 'MCP kullanıcısı';
  const TOKEN = MCP_ANAHTARI;
  let sira = 0;
  const cagir = async (method, params) => {
    const r = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++sira, method, params }) });
    const t = await r.text();
    const satir = t.split('\n').find((s) => s.startsWith('data:'));
    try { return { status: r.status, j: JSON.parse(satir ? satir.slice(5) : t) }; } catch { return { status: r.status, j: { ham: t.slice(0, 200) } }; }
  };
  const arac = (name, args) => cagir('tools/call', { name, arguments: args });
  if (!TOKEN) console.log('bilgi   MCP anahtarı yok (AJAN_MCP_ANAHTARI), MCP denemeleri atlandı');
  const ilk = TOKEN ? await cagir('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'ajan', version: '1' } }) : { status: 0 };
  if (ilk.status !== 200) { if (TOKEN) console.log(`bilgi   MCP açılamadı (${ilk.status}) ${JSON.stringify(ilk.j).slice(0, 200)}`); }
  else {
    const metin = (r) => JSON.stringify(r.j?.result?.content ?? r.j?.error ?? r.j).slice(0, 220);
    const tam = (r) => JSON.stringify(r.j?.result?.content ?? r.j?.error ?? r.j).replace(/\\+"/g, '"');
    const hataMi = (r) => !!(r.j?.error || r.j?.result?.isError);
    const denemeler = [
      ['is_olustur', { baslik: '   ' }, 'yalnız boşluklu başlık', true],
      ['is_olustur', { baslik: 'Termin 30 Şubat', termin: '2027-02-30' }, 'olmayan tarih (30 Şubat)', true],
      ['is_olustur', { baslik: 'Termin 9999', termin: '9999-12-31' }, '9999 yılı termin', true],
      ['is_olustur', { baslik: 'Sorumlu dışarıdan', sorumlular: ['yabanci@baska.com'] }, 'üye olmayan sorumlu', true],
      ['is_olustur', { baslik: 'Olmayan ekip', ekip: 'Uzay Lojistiği' }, 'olmayan ekip', true],
      ['is_detayi', { isId: '../../etc/passwd' }, 'yol karakterli iş kimliği', true],
      ['durum_degistir', { isId: 'yok', durum: 'done' }, 'olmayan işi kapatma', true],
      ['termin_degistir', { isId: 'yok', termin: '2027-01-01', gerekce: ' ' }, 'boşluk gerekçe', true],
      ['isleri_listele', { limit: 0 }, 'limit 0', true],
      ['yorum_ekle', { isId: 'yok', metin: 'x'.repeat(5001) }, '5001 karakter yorum', true],
    ];
    for (const [ad, args, ne, hataBeklenir] of denemeler) {
      const r = await arac(ad, args);
      const hata = hataMi(r);
      if (r.status >= 500) await bulgu('yüksek', P, `MCP ${ad}: ${ne} sunucu hatası`, { gercek: `${r.status} ${metin(r)}` });
      else if (hataBeklenir && !hata && args.termin && !tam(r).includes(`"termin": "${args.termin}"`)) await bulgu('orta', P, `MCP ${ad}: ${ne} hata vermeden başka güne kaydırılıyor`, { adimlar: [`${ad}(${JSON.stringify(args)})`], beklenen: '"Geçersiz tarih" hatası', gercek: 'Kaydedilen termin: ' + (metin(r).match(/termin[^,]*/) || ['?'])[0].replace(/\\"/g, '') });
      else if (hataBeklenir && !hata && args.termin) await bulgu('düşük', P, `MCP ${ad}: ${ne} kabul ediliyor (makul aralık denetimi yok)`, { adimlar: [`${ad}(${JSON.stringify(args)})`], beklenen: 'Ör. 5 yıldan uzak terminde uyarı', gercek: 'Kaydedildi' });
      else if (hataBeklenir && !hata) await bulgu(ne.includes('tarih') || ne.includes('boşluk') ? 'orta' : 'düşük', P, `MCP ${ad}: ${ne} kabul ediliyor`, { adimlar: [`${ad}(${JSON.stringify(args).slice(0, 80)})`], beklenen: 'Anlaşılır bir hata', gercek: metin(r) });
      else gecti(P, `MCP ${ad}: ${ne} → ${hata ? 'reddedildi: ' + metin(r).slice(0, 110) : 'tamam'}`);
    }
    // Yanlış anahtar
    const yanlis = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { authorization: 'Bearer yanlis', 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
    if (yanlis.status === 200 && (await yanlis.text()).includes('is_olustur')) await bulgu('kritik', P, 'Yanlış MCP anahtarıyla yazma araçları görünüyor', {});
    else gecti(P, `Yanlış MCP anahtarı: yazma araçları kapalı (${yanlis.status})`);
  }
}

await browser.close();
if (sunucu) sunucu.kill('SIGTERM');
const ozet = { tarih: new Date().toISOString(), adres: BASE, etiket: process.env.AJAN_ETIKET || '', bulgu: bulgular.length, gecen: gecenler.length, bulgular, gecenler };
writeFileSync(join(CIKTI, 'rapor.json'), JSON.stringify(ozet, null, 2));
const agir = bulgular.filter((b) => ['kritik', 'yüksek'].includes(b.seviye)).length;
console.log(`\nÖZET: ${bulgular.length} bulgu (${agir} kritik/yüksek), ${gecenler.length} geçen deneme → ${join(CIKTI, 'rapor.json')}`);
process.exit(agir ? 1 : 0);
