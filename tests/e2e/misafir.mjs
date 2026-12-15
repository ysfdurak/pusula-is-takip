// Girişsiz (misafir) demo tarayıcı testi: gerçek sunucu + SQLite, DEMO_MODE açık.
// Giriş ekranındaki "Örnek veriyle dene" düğmesi (portföy sözlüğündeki kanon ad) hesap istemeden örnek verili alan açmalı ve doğrudan uygulamaya
// götürmeli; şerit silinme süresini ve Google ile girince neyin açıldığını söylemeli. Masaüstü, 390 px ve İngilizce.
// Kullanım: npm run build:pilot && node tests/e2e/misafir.mjs [ekran-goruntusu-klasoru]
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

const shots = process.argv[2] || '';
if (shots) mkdirSync(shots, { recursive: true });
const port = 5700 + Math.floor(Math.random() * 400);
const base = `http://127.0.0.1:${port}`;
const env = { ...process.env, NODE_ENV: '', AUTH_MODE: 'dev', PUSULA_ADMINS: 'deneme@sirket.test', APP_URL: base + '/', PORT: String(port), HOST: '127.0.0.1',
  DATA_DIR: mkdtempSync(join(tmpdir(), 'pusula-misafir-')), MAIL_MODE: 'off', DEMO_MODE: 'true', MCP_ENABLED: 'true' };
const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise((resolve, reject) => {
  child.stdout.on('data', (d) => String(d).includes('Pusula pilot sunucusu') && resolve());
  child.stderr.on('data', (d) => process.stderr.write(d));
  child.on('exit', (code) => reject(new Error('sunucu kapandı: ' + code)));
});

const failures = [];
const check = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${label}`); if (!ok) failures.push(label); };
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});

async function run(name, viewport, lang) {
  const context = await browser.newContext({ viewport, locale: lang === 'en' ? 'en-GB' : 'tr-TR' });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push('sayfa hatası: ' + e));
  page.on('console', (m) => m.type() === 'error' && problems.push('konsol: ' + m.text()));
  page.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`));
  await page.goto(base + '/' + (lang === 'en' ? '?lang=en' : ''));
  const button = page.getByRole('button', { name: lang === 'en' ? 'Try with sample data' : 'Örnek veriyle dene' });
  await button.waitFor({ timeout: 15000 });
  check(await page.getByRole('link', { name: lang === 'en' ? 'Sign in with Google' : 'Google ile gir' }).isVisible(), `${name}: Google ile giriş ikinci seçenek olarak görünür`);
  if (lang === 'tr') {
    // M37: giriş ekranı "birkaç gün" derken şerit "7 gün" diyordu; ilk kez gelene "kaldığın yerden devam et" yazıyordu
    const landing = await page.locator('main.auth-page').innerText();
    check(/24 saat/.test(landing) && /7 gün kalır/.test(landing) && !/birkaç gün|kaldığın yerden/.test(landing),
      `${name}: giriş ekranı alan ömrünü sayıyla söyler, yeni gelene "kaldığın yerden" demez (M37)`);
  }
  if (shots) await page.screenshot({ path: join(shots, `${name}-giris.png`) });
  await Promise.all([page.waitForURL(base + '/', { timeout: 20000 }), button.click({ noWaitAfter: true })]);
  const banner = page.locator('.guest-banner');
  await banner.waitFor({ timeout: 15000 });
  const text = await banner.innerText();
  check(lang === 'en' ? /deleted within \d+ hours/.test(text) : /\d+ saat içinde silinir/.test(text), `${name}: şerit silinme süresini söyler`);
  check(lang === 'en' ? /7 days/.test(text) && !/[çğıöşüÇĞİÖŞÜ]/.test(text) : /7 gün kalan/.test(text), `${name}: şerit Google ile girince neyin açıldığını söyler${lang === 'en' ? ' (Türkçe harf yok)' : ''}`);
  // Örnek işler yüklendi: alanda iş var (ekrandan bağımsız, sunucudan okunur)
  const tasks = await page.evaluate(async () => {
    const s = await (await fetch('/api/session')).json();
    const w = await (await fetch('/api/workspace?id=' + encodeURIComponent(s.workspaces[0].id))).json();
    return w.state.tasks.length;
  });
  check(tasks > 0, `${name}: örnek verili alan açıldı (${tasks} iş)`);
  check(!(await page.locator('a[href="/oauth/baglantilar"]').count()), `${name}: Claude bağlantısı görünmez`);
  if (name === 'masaustu') {
    // M38: kişi rehberi misafirin teknik adresini (misafir-…@misafir.example.test) gösteriyordu
    await page.locator('.sidebar nav button', { hasText: 'Ekipler' }).click();
    await page.getByRole('heading', { name: 'Kişi rehberi.' }).waitFor();
    const people = await page.locator('main').innerText();
    check(!people.includes('misafir.example.test') && people.includes('Misafir hesabı (e-posta yok)'), `${name}: kişi rehberinde misafirin teknik adresi yok (M38)`);
    // M48: e-posta gönderimi bağlı değilken e-posta anahtarları açılıp kapanabiliyordu
    await page.locator('.sidebar').getByRole('button', { name: 'Ayarlar' }).click();
    const mailToggle = page.locator('.switch-row', { hasText: 'İş güncellemelerini e-postayla al' }).locator('input');
    await mailToggle.waitFor();
    check(await mailToggle.isDisabled() && (await page.getByText('E-posta bağlantısı kurulunca açılır.').isVisible()),
      `${name}: e-posta bağlı değilken e-posta anahtarları kapalı ve nedeni yazılı (M48)`);
    await page.locator('.sidebar nav button', { hasText: 'Benim panom' }).click();
    // Çok gözlü tarama M40: Geri bildirim penceresi Escape ile kapanınca odak BODY'ye düşüyordu
    await page.locator('.sidebar').getByRole('button', { name: 'Geri bildirim' }).click();
    await page.getByRole('dialog').waitFor();
    await page.keyboard.press('Escape');
    const focused = await page.evaluate(() => document.activeElement?.textContent?.trim() || document.activeElement?.tagName);
    check(focused === 'Geri bildirim', `${name}: Geri bildirim kapanınca odak açan düğmeye döner (${focused}) (M40)`);
    // 15 Aralık: misafir "bana dönebilirsiniz" deyince teknik adresi kaydediliyordu; artık gerçek adresi sorulur
    await page.locator('.sidebar').getByRole('button', { name: 'Geri bildirim' }).click();
    const fbDialog = page.getByRole('dialog');
    await fbDialog.locator('textarea').fill('Deneme');
    check((await fbDialog.locator('input[type=email]').count()) === 0, `${name}: kutu işaretli değilken e-posta sorulmaz`);
    await fbDialog.locator('input[type=checkbox]').check();
    await fbDialog.locator('input[type=email]').fill('ziyaretci@ornek.test');
    if (shots) await page.screenshot({ path: join(shots, 'geri-bildirim-misafir.png') });
    await fbDialog.getByRole('button', { name: 'Gönder' }).click();
    await page.getByText('Teşekkürler!').waitFor();
    check(true, `${name}: misafir geri bildirimi adresiyle gönderilir`);
    await fbDialog.locator('form button[type=submit]').click();
  }
  if (viewport.width < 500 && lang === 'tr') {
    // M70: 390 px'te Benim panom'un ilk ekranında hiç iş satırı görünmüyordu
    const firstRow = await page.evaluate(() => {
      const row = document.querySelector('.focus-queue-list article');
      const nav = document.querySelector('.bottom-nav');
      return row && nav ? [Math.round(row.getBoundingClientRect().top), Math.round(nav.getBoundingClientRect().top)] : null;
    });
    check(!!firstRow && firstRow[0] + 40 < firstRow[1], `${name}: ilk ekranda ilk iş satırı görünür (${firstRow}) (M70)`);
    // M44: dokunma hedefleri 24 px'ten küçüktü (şeritteki bağlantı 78×16, kart düğmesi 121×22, arama 20×19)
    const small = async () => page.evaluate(() => [...document.querySelectorAll('.guest-banner a, .card-wait-action, input[aria-label="İşlerde ara"]')]
      .filter((el) => el.getClientRects().length).map((el) => { const r = el.getBoundingClientRect(); return [el.getAttribute('aria-label') || el.textContent.trim(), Math.round(r.width), Math.round(r.height)]; })
      .filter(([, w, h]) => w < 24 || h < 24));
    await page.locator('.bottom-nav button', { hasText: 'İş listesi' }).click();
    await page.locator('input[aria-label="İşlerde ara"]').waitFor();
    const tooSmall = await small();
    check(!tooSmall.length && (await page.locator('.card-wait-action').count()) > 0, `${name}: şerit bağlantısı, kart engel düğmesi ve arama en az 24 px ${JSON.stringify(tooSmall)} (M44)`);
    // M49: Yeni iş'te "Ana ekip" kesiliyor, atama seçenekleri üç satıra kırılıyordu
    await page.getByRole('button', { name: 'Yeni iş', exact: true }).first().click();
    await page.locator('.modal .type-switch').waitFor();
    const form = await page.evaluate(() => ({
      team: Math.round(document.querySelector('.modal select[aria-label="İşin ana ekibi"]').getBoundingClientRect().width),
      heights: [...document.querySelectorAll('.modal .type-switch button')].map((b) => Math.round(b.getBoundingClientRect().height)),
      overflow: document.querySelector('.modal').scrollWidth - document.querySelector('.modal').clientWidth,
    }));
    check(form.team >= 280 && Math.max(...form.heights) <= 48 && form.overflow <= 1, `${name}: Yeni iş'te ana ekip tam genişlik, atama seçenekleri tek satır ${JSON.stringify(form)} (M49)`);
    await page.keyboard.press('Escape');
    await page.locator('.bottom-nav button', { hasText: 'Benim panom' }).click();
  }
  if (viewport.width < 500) {
    // Çok gözlü tarama M27: telefonda dil düğmesi ve çıkış hiçbir yerde yoktu (kenar çubuğu gizli)
    await page.getByRole('button', { name: 'Diğer araçlar ve ayarlar' }).click();
    const menu = page.locator('.mobile-more');
    check(await menu.getByRole('button', { name: 'English' }).isVisible() && await menu.getByRole('link', { name: 'Oturumu kapat' }).isVisible(),
      `${name}: menüde dil düğmesi ve "Oturumu kapat" var (M27)`);
    await page.keyboard.press('Escape');
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(overflow <= 1, `${name}: yatay taşma yok (${overflow} px)`);
  if (shots) await page.screenshot({ path: join(shots, `${name}-alan.png`) });
  check(!problems.length, `${name}: konsol hatası ve 4xx/5xx yok ${problems.join(' | ')}`);
  await context.close();
}

// Başarısız kayıt, önceki kaydın başarı iletisiyle birlikte görünmemeli (çok gözlü tarama M4, 15 Aralık 2026):
// ikinci hızlı ekleme 400 alınca hata ile "İş eklendi…" aynı anda ekrandaydı.
async function failedSave() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'tr-TR' });
  const page = await context.newPage();
  await page.goto(base + '/');
  const button = page.getByRole('button', { name: 'Örnek veriyle dene' });
  await button.waitFor({ timeout: 15000 });
  await Promise.all([page.waitForURL(base + '/', { timeout: 20000 }), button.click({ noWaitAfter: true })]);
  const input = page.locator('input[placeholder^="Ne yapılacak?"]');
  await input.waitFor({ timeout: 15000 });
  const success = page.locator('.toast', { hasText: 'İş eklendi' });
  await input.fill('Birinci iş');
  await input.press('Enter');
  await success.waitFor({ timeout: 5000 });
  await page.route('**/api/workspace', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'Deneme: kayıt reddedildi.' }) })
      : route.continue());
  await input.fill('İkinci iş');
  await input.press('Enter');
  await page.getByText('Deneme: kayıt reddedildi.').first().waitFor({ timeout: 5000 });
  check(!(await success.count()), 'başarısız kayıtta önceki "İş eklendi" iletisi görünmez');
  await context.close();
}

try {
  await failedSave();
  await run('masaustu', { width: 1440, height: 900 }, 'tr');
  await run('telefon', { width: 390, height: 844 }, 'tr');
  await run('ingilizce', { width: 1280, height: 800 }, 'en');
} catch (err) {
  failures.push(String(err));
  console.error(err);
} finally {
  await browser.close();
  child.kill('SIGTERM');
}
if (failures.length) {
  console.error(`\n${failures.length} kontrol başarısız`);
  process.exit(1);
}
console.log('\nGirişsiz demo tarayıcı testi geçti.');
