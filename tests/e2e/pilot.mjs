// Pilot sunucusu tarayıcı testi: gerçek sunucu + SQLite, geliştirme girişi (Microsoft yerine).
// Kullanım: npm run build:pilot && node tests/e2e/pilot.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

const port = 5300 + Math.floor(Math.random() * 400);
const base = `http://127.0.0.1:${port}`;
const dataDir = mkdtempSync(join(tmpdir(), 'pusula-e2e-'));
const env = { ...process.env, NODE_ENV: '', AUTH_MODE: 'dev', PUSULA_ADMINS: 'deneme@sirket.test', PUSULA_WORKSPACE_NAME: 'Depo Pilotu', APP_URL: base + '/', PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dataDir, MAIL_MODE: 'off' };
function startServer() {
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((resolve, reject) => {
    child.stdout.on('data', (d) => String(d).includes('Pusula pilot sunucusu') && resolve(child));
    child.stderr.on('data', (d) => process.stderr.write(d));
    child.on('exit', (code) => reject(new Error('sunucu kapandı: ' + code)));
  });
}
const stop = (child) => new Promise((r) => { child.once('exit', r); child.kill('SIGTERM'); });

const failures = [];
const check = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${label}`); if (!ok) failures.push(label); };
let server = await startServer();
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
try {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  // Oturumsuz açılış hata gibi görünmemeli: konsolda kırmızı satır ve 4xx/5xx yanıt yok (görsel fark testi
  // 401'i "Failed to load resource" olarak 5 gün yakaladı; açılış artık /api/session'a sorar, 200 + session:false).
  const consoleErrors = [];
  const badResponses = [];
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
  page.on('response', (r) => r.status() >= 400 && badResponses.push(`${r.status()} ${new URL(r.url()).pathname}`));
  await page.goto(base + '/');
  await page.waitForSelector('text=Şirket hesabınla giriş yap', { timeout: 10000 });
  check(true, 'Oturum yokken giriş ekranı görünüyor');
  for (const viewport of [null, { width: 390, height: 844 }]) {
    if (viewport) { await page.setViewportSize(viewport); await page.reload(); await page.waitForSelector('text=Şirket hesabınla giriş yap', { timeout: 10000 }); }
    await page.waitForLoadState('networkidle');
    const where = viewport ? 'telefon' : 'masaüstü';
    check(consoleErrors.length === 0, `Oturumsuz açılışta konsol hatası yok (${where}) ${consoleErrors.join(' | ')}`);
    check(badResponses.length === 0, `Oturumsuz açılışta hata yanıtı yok (${where}) ${badResponses.join(' | ')}`);
  }
  page.removeAllListeners('console');
  page.removeAllListeners('response');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.click('text=Şirket hesabınla giriş yap');
  await page.click('text=deneme@sirket.test olarak gir');
  await page.waitForSelector('input[placeholder^="Ne yapılacak?"]', { timeout: 10000 });
  if (process.env.SHOT_DIR) await page.screenshot({ path: process.env.SHOT_DIR + '/pilot-giris.png' });
  check((await page.content()).includes('Depo Pilotu'), 'Giriş sonrası pilot çalışma alanı açılıyor');
  check(!(await page.isVisible('text=Tasarım demosu')), 'Demo bandı görünmüyor');
  await page.fill('input[placeholder^="Ne yapılacak?"]', 'Rampa 3 kontrolü');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(800);
  // PUS-04: bugüne işi olmayan ama açık işi olan kişi boş ekranda "işim yok" sanmasın
  await page.click('.queue-tabs button:has-text("Bugün")');
  const bos = page.locator('.focus-queue .empty-state');
  check(/Bugün için iş yok/.test(await bos.innerText()) && /Sıradaki: Rampa 3 kontrolü/.test((await bos.innerText()).replace(/\s+/g, ' ')), 'Boş "Bugün" ekranı sıradaki işi söylüyor');
  if (process.env.SHOT_DIR) await page.screenshot({ path: process.env.SHOT_DIR + '/pilot-siradaki.png' });
  await page.click('.sidebar nav button:has-text("İş listesi")');
  check(await page.isVisible('text=Rampa 3 kontrolü'), 'Yeni iş sunucuya kaydedildi');

  // İki sekme, iki hesap (1 Ocak 2027): başka sekmede başka hesapla girilince eski sekmenin kaydı yeni kişi adına gitmez
  {
    await page.evaluate(async () => {
      const id = (await (await fetch('/api/workspace')).json()).workspaces[0].id;
      await fetch('/api/workspace', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'member', id, email: 'ali@sirket.test', name: 'Ali', department: '', role: 'editor', active: true, originalEmail: '' }) });
    });
    const baslik = () => page.evaluate(async () => { const a = await (await fetch('/api/workspace')).json(); return (await (await fetch('/api/workspace?id=' + a.workspaces[0].id)).json()).state.tasks.map((t) => t.title); });
    await page.keyboard.press('Alt+n');
    await page.fill('[role=dialog] input[name=title]', 'Kimin işi bu');
    const ikinci = await page.context().newPage();
    await ikinci.goto(base + '/auth/dev?email=ali@sirket.test');
    await ikinci.waitForSelector('.sidebar', { timeout: 10000 });
    await page.locator('[role=dialog] button[type=submit]').click();
    await page.waitForSelector('[role=dialog] >> text=başka bir hesapla giriş yapıldı', { timeout: 10000 });
    check((await page.inputValue('[role=dialog] input[name=title]')) === 'Kimin işi bu', 'Hesap değişince kayıt durur, yazılan formda kalır');
    check(await page.isVisible('.sync-notice >> text=Sayfayı yenile'), 'Eski sekme yenilemeyi istiyor');
    check(!(await baslik()).includes('Kimin işi bu'), 'İş yeni kişi adına açılmadı');
    if (process.env.SHOT_DIR) await page.screenshot({ path: process.env.SHOT_DIR + '/pilot-hesap-degisti.png' });
    // İş ayrıntısında aşağıda yorum yazan kişi de iletiyi görür: hata şeridi görünür alana kayar
    page.once('dialog', (d) => d.accept());
    await page.click('[aria-label="Formu kapat"]');
    await page.locator('.task-form-modal').waitFor({ state: 'detached' });
    await page.setViewportSize({ width: 1440, height: 480 });
    await page.click('text=Rampa 3 kontrolü');
    const yorum = page.locator('.drawer-body textarea').last();
    await yorum.scrollIntoViewIfNeeded();
    await yorum.fill('Kapı 3 kontrol edildi');
    await page.locator('.drawer-body button', { hasText: 'Paylaş' }).click();
    await page.waitForSelector('.drawer-body .error-banner', { timeout: 10000 });
    await page.waitForTimeout(600);
    const gorunur = await page.evaluate(() => { const b = document.querySelector('.drawer-body .error-banner').getBoundingClientRect(), k = document.querySelector('.drawer-body').getBoundingClientRect(); return b.top >= k.top - 1 && b.bottom <= Math.min(k.bottom, innerHeight) + 1; });
    check(gorunur, 'İş ayrıntısında hata iletisi görünür alanda');
    check((await yorum.inputValue()) === 'Kapı 3 kontrol edildi', 'Yazılan yorum yerinde kalır');
    await ikinci.goto(base + '/auth/dev?email=deneme@sirket.test');
    await ikinci.close();
    // Yeniden ilk hesapla girildi: kayıt geçer, "kayıt yapılamaz" uyarısı kalkar
    await page.locator('.drawer-body button', { hasText: 'Paylaş' }).click();
    await page.waitForSelector('.sync-notice >> text=Sayfayı yenile', { state: 'detached', timeout: 10000 }).then(() => check(true, 'İlk hesaba dönülünce uyarı kalkar'), () => check(false, 'İlk hesaba dönülünce uyarı kalkar'));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload();
    await page.waitForSelector('.sidebar', { timeout: 10000 });
    check((await page.locator('.sync-notice').count()) === 0, 'Yenilenince sekme güncel hesapla açılır');
  }

  // Aynı kişinin ikinci e-postalı üyeliği (1 Ocak 2027): biri kapatılınca öteki söylenir, kapatılmaz (iki dilde)
  {
    const uye = (email, name) => page.evaluate(async ([e, n]) => {
      const id = (await (await fetch('/api/workspace')).json()).workspaces[0].id;
      await fetch('/api/workspace', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'member', id, email: e, name: n, department: '', role: 'editor', active: true, originalEmail: '' }) });
    }, [email, name]);
    await uye('zeynep@sirket.test', 'Zeynep Ak');
    await uye('zeynep.ak@sirket.test', 'zeynep ak');
    for (const [dil, ekip, ileti] of [['tr', 'Ekip', 'Aynı adla açık başka üyelik var: zeynep.ak@sirket.test'], ['en', 'Team', 'Another active membership has the same name: zeynep.ak@sirket.test']]) {
      await uye('zeynep' + (dil === 'en' ? '2' : '') + '@sirket.test', 'Zeynep Ak');
      await page.goto(base + '/?lang=' + dil);
      await page.locator('.sidebar nav button', { hasText: ekip }).last().click();
      await page.locator('.member-card', { hasText: 'zeynep' + (dil === 'en' ? '2' : '') + '@sirket.test' }).locator('button').first().click();
      await page.locator('[role=dialog] input[name=active]').uncheck();
      await page.locator('[role=dialog] button[type=submit]').click();
      const t = await page.waitForSelector('.toast', { timeout: 10000 }).then((x) => x.innerText(), () => '');
      check(t.includes(ileti), `Kapatılan üyenin aynı adlı öteki üyeliği söylenir (${dil}) ${t}`);
      if (process.env.SHOT_DIR) await page.screenshot({ path: process.env.SHOT_DIR + `/pilot-ayni-adli-${dil}.png` });
    }
    // Sunucunun parçayla kurduğu ileti web'de de çevrilir, yazılan ad olduğu gibi kalır
    await page.route('**/api/workspace', (r) => (r.request().method() === 'POST' ? r.fulfill({ status: 400, json: { error: 'Ekip bulunamadı: Tamamlandı' } }) : r.continue()));
    await page.locator('.member-card', { hasText: 'zeynep.ak@sirket.test' }).locator('button').first().click();
    await page.locator('[role=dialog] button[type=submit]').click();
    const ceviri = await page.waitForSelector('[role=dialog] >> text=Team not found: Tamamlandı', { timeout: 10000 }).then(() => true, () => false);
    check(ceviri, 'Parçayla kurulan sunucu iletisi İngilizce ekranda çevrilir');
    await page.unroute('**/api/workspace');
    // Bildirimdeki yorum metni kişinin yazdığıdır, çevrilmez; bildirimin kendi sözü çevrilir
    await page.evaluate(async () => {
      const id = (await (await fetch('/api/workspace')).json()).workspaces[0].id;
      const is = (await (await fetch('/api/workspace?id=' + id)).json()).state.tasks.find((t) => t.title === 'Rampa 3 kontrolü');
      for (const body of ['Engel: kapı bozuk', 'Tamamlandı']) await fetch('/api/workspace', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'comment', id, task: is.id, body, requestId: crypto.randomUUID() }) });
    });
    await page.goto(base + '/?lang=en#/bildirimler');
    await page.reload();
    await page.locator('.work-tabs button').last().click();
    if (!(await page.locator('.notice-groups').count())) await page.locator('.notice-view-toggle button').click();
    await page.locator('.notice-group', { hasText: 'Rampa 3 kontrolü' }).locator('summary').click();
    const govde = await page.locator('.notice-group article p').allInnerTexts();
    check(govde.includes('Engel: kapı bozuk') && govde.includes('Tamamlandı'), `Bildirimdeki yorum çevrilmez: ${govde.join(' | ')}`);
    const adlar = await page.locator('.notice-group article strong').allInnerTexts();
    check(adlar.includes('New comment: Rampa 3 kontrolü'), `Bildirim başlığı çevrilir: ${adlar.join(' | ')}`);
    // İşin adı da kişinin yazdığıdır: "Engel: vana" ve sözlükte olan "Yapılacak" başlıkta olduğu gibi kalır
    await page.evaluate(async () => {
      const id = (await (await fetch('/api/workspace')).json()).workspaces[0].id;
      const oku = async () => (await (await fetch('/api/workspace?id=' + id)).json());
      const yaz = (g) => fetch('/api/workspace', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...g }) });
      for (const title of ['Engel: vana', 'Yapılacak']) {
        const d = await oku(), eski = d.state.tasks.find((t) => t.title === 'Rampa 3 kontrolü'), no = crypto.randomUUID();
        await yaz({ action: 'save', revision: d.revision, state: { ...d.state, tasks: [...d.state.tasks, { ...eski, id: no, title }] }, reason: '' });
        await yaz({ action: 'comment', task: no, body: 'Bakıldı', requestId: crypto.randomUUID() });
      }
    });
    await page.reload();
    await page.locator('.work-tabs button').last().click();
    const gruplar = page.locator('.notice-group');
    for (let i = 0; i < (await gruplar.count()); i++) await gruplar.nth(i).locator('summary').click();
    const isAdlari = await page.locator('.notice-group article strong').allInnerTexts();
    check(isAdlari.includes('New comment: Engel: vana') && isAdlari.includes('New comment: Yapılacak'), `Bildirim başlığındaki iş adı çevrilmez: ${isAdlari.join(' | ')}`);
    await page.goto(base + '/?lang=tr');
    await page.waitForSelector('.sidebar', { timeout: 10000 });
  }

  await stop(server);
  server = await startServer();
  await page.reload();
  await page.waitForSelector('.sidebar', { timeout: 10000 });
  await page.click('.sidebar nav button:has-text("İş listesi")');
  check(await page.isVisible('text=Rampa 3 kontrolü'), 'Sunucu yeniden başladıktan sonra iş ve oturum korunuyor');

  check((await page.locator('.account-apps').count()) === 0, 'MCP kapalıyken "Bağlı uygulamalar" bağlantısı görünmüyor');
  await page.click('.account-logout[href$="/auth/logout"]');
  await page.click('button:has-text("Oturumu kapat")');
  await page.waitForSelector('text=Oturum kapatıldı');
  const api = (await page.context().request.get(base + '/api/workspace')).status();
  check(api === 401, 'Oturum kapatınca API erişimi kesiliyor');
  const session = await page.context().request.get(base + '/api/session');
  check(session.status() === 200 && (await session.json()).session === false, 'Oturum kapatınca açılış ucu 200 + session:false');
  check(errors.length === 0, `Sayfa hatası yok ${errors.join(' | ')}`);
} catch (e) {
  check(false, `Beklenmeyen hata: ${e.message}`);
} finally {
  await browser.close();
  await stop(server);
}
if (failures.length) { console.error(`${failures.length} kontrol başarısız`); process.exit(1); }
console.log('Pilot tarayıcı testleri geçti.');
