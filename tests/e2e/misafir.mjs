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
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(overflow <= 1, `${name}: yatay taşma yok (${overflow} px)`);
  if (shots) await page.screenshot({ path: join(shots, `${name}-alan.png`) });
  check(!problems.length, `${name}: konsol hatası ve 4xx/5xx yok ${problems.join(' | ')}`);
  await context.close();
}

try {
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
