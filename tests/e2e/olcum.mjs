// Ortak ölçüme bağlanma (31 Aralık 2026: panelde "3 ziyaretçi" vardı, tek ekran bile yoktu). Gerçek sunucu ve tarayıcı;
// ölçüm servisi yerine çağrıları kaydeden küçük bir sahte servis. Denenen: girişten iş oluşturmaya kadar ekran ve işlem adları
// gider, iş adı gitmez; ölçüm kapalı kurulumda dışarıya hiçbir istek çıkmaz.
// Kullanım: npm run build:pilot && node tests/e2e/olcum.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

const failures = [];
const check = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${label}`); if (!ok) failures.push(label); };
const gelen = [];
const servis = createServer((req, res) => {
  if (req.method === 'POST') {
    let g = '';
    req.on('data', (d) => (g += d)).on('end', () => { gelen.push(g); res.writeHead(204, { 'Access-Control-Allow-Origin': '*' }).end(); });
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/javascript' });
  res.end(`(() => { const b = document.currentScript, a = new URL(b.src).origin;
    const g = (t) => (ad) => fetch(a + '/v1/olay', { method: 'POST', body: JSON.stringify([b.dataset.proje, b.dataset.dugme, t, ad]) });
    window.olcum = { ekran: g('ekran'), olay: g('olay') }; for (const [t, ad] of window.olcumKuyruk || []) window.olcum[t](ad); })();`);
});
await new Promise((r) => servis.listen(0, '127.0.0.1', r));
const olcum = `http://127.0.0.1:${servis.address().port}`;
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});

async function ac(ek) {
  const port = 6200 + Math.floor(Math.random() * 400);
  const base = `http://127.0.0.1:${port}`;
  const env = { ...process.env, NODE_ENV: '', AUTH_MODE: 'dev', PUSULA_ADMINS: 'deneme@sirket.test', APP_URL: base + '/', PORT: String(port), HOST: '127.0.0.1',
    DATA_DIR: mkdtempSync(join(tmpdir(), 'pusula-olcum-')), MAIL_MODE: 'off', DEMO_MODE: 'true', OLCUM_ADRESI: '', ...ek };
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => {
    child.stdout.on('data', (d) => String(d).includes('Pusula pilot sunucusu') && resolve());
    child.on('exit', (code) => reject(new Error('sunucu kapandı: ' + code)));
  });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'tr-TR' })).newPage();
  const sorun = [], dis = [];
  page.on('pageerror', (e) => sorun.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && sorun.push(m.text()));
  page.on('request', (r) => !r.url().startsWith(base) && /^http/.test(r.url()) && dis.push(r.url()));
  return { base, page, sorun, dis, kapat: () => { child.removeAllListeners('exit'); child.kill(); } };
}
const gez = async ({ base, page }) => {
  await page.goto(base + '/');
  await page.getByRole('button', { name: 'Örnek veriyle dene' }).click();
  await page.locator('.guest-banner').waitFor({ timeout: 15000 });
  const giris = page.locator('input[placeholder^="Ne yapılacak?"]');
  await giris.fill('Çok gizli müşteri adı');
  await giris.press('Enter');
  await page.locator('.toast', { hasText: 'İş eklendi' }).waitFor({ timeout: 10000 });
  await page.locator('.sidebar nav button', { hasText: 'Ekipler' }).click();
  await page.getByRole('heading', { name: 'Kişi rehberi.' }).waitFor();
  await page.waitForTimeout(500);
};

const acik = await ac({ OLCUM_ADRESI: olcum });
await gez(acik);
const satir = gelen.map((g) => JSON.parse(g));
check(satir.length > 0 && satir.every(([p, d]) => p === 'pusula' && d === 'yok'), 'proje adı "pusula", ortak düğme kapalı (Pusula kendi düğmesini kullanır)');
const adlar = satir.map(([, , t, ad]) => `${t}:${ad}`);
check(['ekran:giris', 'ekran:mine', 'olay:is:created', 'ekran:team'].every((x, i, l) => adlar.indexOf(x) > (i ? adlar.indexOf(l[i - 1]) : -1)), `giriş → pano → iş oluşturdu → ekipler sırasıyla gider (${adlar.join(', ')})`);
check(!gelen.join('').includes('gizli'), 'iş adı ölçüme gitmez');
check(acik.dis.every((u) => u.startsWith(olcum)), 'ölçüm servisinden başka dış istek yok');
check(!acik.sorun.length, `konsol ve güvenlik politikası hatası yok ${acik.sorun.join(' | ')}`);
acik.kapat();

const kapali = await ac({});
await gez(kapali);
check(!kapali.dis.length, `ölçüm kapalıyken dışarıya istek yok ${kapali.dis.join(' ')}`);
check(!kapali.sorun.length, `ölçüm kapalıyken konsol hatası yok ${kapali.sorun.join(' | ')}`);
kapali.kapat();

await browser.close();
servis.close();
console.log(failures.length ? `\n${failures.length} sorun` : '\nOrtak ölçüm testi geçti');
process.exit(failures.length ? 1 : 0);
