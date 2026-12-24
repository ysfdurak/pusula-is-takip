// Tarayıcı duman testi: derlenmiş tek dosyalı uygulamayı yerel bir sunucuda açar ve temel akışları dener.
// Kullanım: node tests/e2e/smoke.mjs <derleme klasörü>   (varsayılan: dist)
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, extname, join } from 'node:path';
import { chromium } from 'playwright';

const root = resolve(process.argv[2] || 'dist');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const server = createServer(async (req, res) => {
  try {
    let path = join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!path.startsWith(root)) throw new Error('outside');
    if ((await stat(path)).isDirectory()) path = join(path, 'index.html');
    res.writeHead(200, { 'Content-Type': types[extname(path)] || 'application/octet-stream' });
    res.end(await readFile(path));
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const failures = [];
const check = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${label}`); if (!ok) failures.push(label); };
async function page(viewport) {
  const p = await browser.newPage({ viewport });
  p.errors = [];
  p.on('pageerror', (e) => p.errors.push(String(e)));
  // Yazılmış iş formu kapatılırken onay sorulur (M59); testler formu bilerek kapatır
  p.autoAccept = (dialog) => dialog.accept();
  p.on('dialog', p.autoAccept);
  return p;
}

try {
  const d = await page({ width: 1440, height: 900 });
  await d.goto(`${base}/`);
  await d.waitForSelector('text=Bugün benim gündemim', { timeout: 10000 });
  check(true, 'Uygulama açılıyor ve Benim panom görünüyor');
  // M63: derlenmiş sayfada iki farklı CSP etiketi vardı (geliştirme etiketi + derleme etiketi)
  const cspMetas = await d.$$eval('meta[http-equiv="Content-Security-Policy"]', (ms) => ms.map((m) => m.content));
  check(cspMetas.length === 1 && cspMetas[0].startsWith("default-src 'none'"), `Sayfada tek CSP etiketi var (${cspMetas.length}) (M63)`);
  // Açılış iskeleti (parçalı derleme, vite.config.js acilis()): HTML'deki demo şeridi, betik gelmeden çizilir. Metni
  // uygulamanın çizdiği şeritle aynı olmalı; ayrışırsa kullanıcı açılışta bir metin görür, sonra başkası gelir.
  // Tek dosya derlemesinde iskelet yoktur.
  const rawHtml = (await readFile(join(root, 'index.html'))).toString('utf8');
  if (rawHtml.includes('class="design-banner"')) {
    const serit = (p) => p.$eval('.design-banner', (b) => [b.querySelector('div').innerText, b.querySelector('label').childNodes[0].textContent,
      b.querySelector('select').getAttribute('aria-label'), b.querySelector('.icon-button').getAttribute('aria-label')].join(' | ').replace(/\s+/g, ' '));
    for (const lang of ['tr', 'en']) {
      const yalin = await page({ width: 412, height: 823 });
      await yalin.route('**/assets/*.js', (r) => r.abort()); // betik inmez: yalnız HTML'deki iskelet
      await yalin.goto(`${base}/?lang=${lang}`);
      const iskelet = await serit(yalin);
      await yalin.close();
      const tam = await page({ width: 412, height: 823 });
      await tam.goto(`${base}/?lang=${lang}`);
      await tam.waitForSelector('.ops-heading h1', { timeout: 10000 });
      const uygulama = await serit(tam);
      await tam.close();
      check(iskelet === uygulama, `Açılış iskeletindeki demo şeridi uygulamanınkiyle aynı (${lang}): ${iskelet}${iskelet === uygulama ? '' : ' ≠ ' + uygulama}`);
    }
  }
  const title = `Duman testi ${Date.now()}`;
  await d.fill('input[placeholder^="Ne yapılacak?"]', title);
  await d.keyboard.press('Enter');
  await d.click('.sidebar nav button:has-text("İş listesi")');
  check(await d.isVisible(`text=${title}`), 'Hızlı eklenen iş İş listesi’nde görünüyor');
  await d.reload();
  await d.click('.sidebar nav button:has-text("İş listesi")');
  check(await d.isVisible(`text=${title}`), 'İş sayfa yenilendikten sonra korunuyor');
  await d.click('text=Eksik koli bildirimlerini tamamla');
  check(await d.isVisible('.task-drawer'), 'İş ayrıntısı açılıyor');
  await d.setInputFiles('input[aria-label="Eklenecek dosyalar"]', { name: 'raf-fotografi.png', mimeType: 'image/png', buffer: Buffer.from('89504e470d0a1a0a', 'hex') });
  await d.waitForSelector('.attachment-open:has-text("raf-fotografi.png")', { timeout: 5000 });
  const [download] = await Promise.all([d.waitForEvent('popup', { timeout: 5000 }).catch(() => null), d.click('.attachment-open:has-text("raf-fotografi.png")')]);
  check(!!download, 'İşe fotoğraf eklenip açılabiliyor');
  await download?.close();
  await d.keyboard.press('Escape');
  for (const name of ['Ekip panosu', 'Ekipler', 'Bildirimler']) {
    await d.click(`.sidebar nav button:has-text("${name}")`);
    check((await d.innerText('.content')).length > 50, `${name} ekranı açılıyor`);
  }
  // Çok gözlü tarama M28: ekip kartı ekip yöneticisine "Yönetici" diyordu; aynı sözcük çalışma alanı rolü (alan yöneticisi)
  await d.click('.sidebar nav button:has-text("Ekipler")');
  const teamText = await d.innerText('.team-hub-grid');
  check(teamText.includes('Ekip yöneticisi:') && !/·\s*Yönetici:/.test(teamText), 'Ekip kartı lideri "Ekip yöneticisi" diye yazar, alan rolüyle karışmaz (M28)');
  // M20: "Termini revize et"te hazır seçim (Yarın vb.) "Mevcut termin"i kaydedilmemiş yeni tarihle değiştiriyordu
  await d.click('.sidebar nav button:has-text("İş listesi")');
  await d.locator('button[aria-label$=" terminini revize et"]').first().click();
  const current = d.locator('.revision-context strong').first();
  const before = await current.innerText();
  const dueInput = d.locator('.modal input[name="dueAt"]');
  const dueBefore = await dueInput.inputValue();
  await d.locator('.modal .date-shortcuts button:not([disabled])').first().click();
  check((await current.innerText()) === before && (await dueInput.inputValue()) !== dueBefore,
    `Revize et: hazır seçim yalnız yeni termini değiştirir, mevcut termin kalır (${before} → ${await current.innerText()}) (M20)`);
  await d.click('.modal button[aria-label="Formu kapat"]');
  // M21: geçmiş terminli yeni iş kaydedilemiyordu (gizli Başlangıç = şimdi, ileti "Bitiş zamanı başlangıçtan önce olamaz.")
  await d.click('.sidebar nav button:has-text("İş listesi")');
  await d.click('.content button.primary:has-text("Yeni iş")');
  const pastTitle = `Geçmiş terminli iş ${Date.now()}`;
  await d.fill('.modal input[name="title"]', pastTitle);
  const yesterday = new Date(Date.now() - 864e5 + 3 * 36e5).toISOString().slice(0, 10);
  await d.fill('.modal input[name="dueAt"]', `${yesterday}T10:00`);
  await d.click('.modal button[type="submit"]');
  await d.waitForSelector('.modal', { state: 'detached', timeout: 5000 }).catch(() => {});
  const pastError = (await d.locator('.modal .error-banner').count()) ? await d.innerText('.modal .error-banner') : '';
  check(!pastError && (await d.isVisible(`text=${pastTitle}`)), `Geçmiş terminli yeni iş kaydedilir ${pastError} (M21)`);
  // M21: Başlangıç elle termin sonrasına alınırsa ileti formdaki adları kullanır ve Başlangıç alanını gösterir
  await d.click('.content button.primary:has-text("Yeni iş")');
  await d.fill('.modal input[name="title"]', 'Başlangıcı sonra olan iş');
  await d.click('.modal summary:has-text("Diğer seçenekler")');
  const tomorrow = new Date(Date.now() + 864e5 + 3 * 36e5).toISOString().slice(0, 10);
  await d.fill('.modal input[name="plannedStart"]', `${tomorrow}T09:00`);
  await d.click('.modal summary:has-text("Diğer seçenekler")');
  await d.fill('.modal input[name="dueAt"]', `${yesterday}T10:00`);
  await d.click('.modal button[type="submit"]');
  await d.waitForSelector('.modal .error-banner', { timeout: 5000 }).catch(() => {});
  const startError = (await d.locator('.modal .error-banner').count()) ? await d.innerText('.modal .error-banner') : '';
  const startFocused = await d.evaluate(() => document.activeElement?.getAttribute('name') === 'plannedStart' && document.activeElement.closest('details').open);
  check(/^Termin, başlangıç tarihinden/.test(startError) && startFocused, `Başlangıç termin sonrası: ileti alan adlarıyla, Başlangıç açık ve odakta (${startError}) (M21)`);
  await d.click('.modal button[aria-label="Formu kapat"]');
  // M22: tahmini emek -30 ve 99 999 999 kabul ediliyor, kayıtta yalnız "İstek işlenemedi." çıkıyordu
  for (const bad of ['-30', '99999999']) {
    await d.click('.content button.primary:has-text("Yeni iş")');
    await d.fill('.modal input[name="title"]', 'Tahmin denemesi');
    await d.click('.modal summary:has-text("Diğer seçenekler")');
    await d.fill('.modal input[name="estimatedMinutes"]', bad);
    await d.click('.modal summary:has-text("Diğer seçenekler")');
    await d.click('.modal button[type="submit"]');
    await d.waitForTimeout(300);
    const field = d.locator('.modal input[name="estimatedMinutes"]');
    const state = (await field.count())
      ? await field.evaluate((el) => ({ valid: el.validity.valid, visible: !!el.closest('details')?.open, focused: document.activeElement === el }))
      : { valid: true };
    const banner = (await d.locator('.modal .error-banner').count()) ? await d.innerText('.modal .error-banner') : '';
    check(!state.valid && state.visible && state.focused && !/İstek işlenemedi/.test(banner),
      `Tahmini emek ${bad}: alan geçersiz, görünür ve odakta; genel hata yok ${JSON.stringify(state)} ${banner} (M22)`);
    if (await d.locator('.modal').count()) await d.click('.modal button[aria-label="Formu kapat"]');
  }
  // M60: "Her gün" tekrarında termin "isteğe bağlı / Terminsiz de kaydedebilirsin" diyordu, kayıt sonra reddediliyordu
  await d.click('.content button.primary:has-text("Yeni iş")');
  await d.fill('.modal input[name="title"]', 'Her gün tekrarlanan iş');
  await d.fill('.modal input[name="dueAt"]', '');
  await d.selectOption('.modal select[name="recurrence"]', 'daily');
  const dueLabel = await d.innerText('.modal .form-due label:has(input[name="dueAt"])');
  const dueRequired = await d.locator('.modal input[name="dueAt"]').evaluate((el) => el.required);
  check(/zorunlu/.test(dueLabel) && !/isteğe bağlı|Terminsiz de/.test(dueLabel) && dueRequired && !(await d.locator('.modal button:has-text("Termini kaldır")').count()),
    `Tekrarlanan işte termin "zorunlu" yazar ve alan zorunlu (${dueLabel.replace(/\s+/g, ' ')}) (M60)`);
  await d.click('.modal button[aria-label="Formu kapat"]');
  // M24: arama Türkçe harfleri katlamıyordu ("isbasi"/"ISBASI" → "Eşleşen iş yok.")
  await d.click('button[aria-label="Genel aramayı aç"]');
  await d.fill('input[aria-label="Tüm işlerde ara"]', 'SEVKIYAT KONTROLU');
  const found = await d.innerText('.global-search-results');
  check(found.includes('Sabah sevkiyat kontrolü'), 'Genel arama Türkçe harf katlar: "SEVKIYAT KONTROLU" → "Sabah sevkiyat kontrolü" (M24)');
  await d.keyboard.press('Escape');
  await d.waitForSelector('.modal', { state: 'detached', timeout: 3000 }).catch(() => {});
  // M11: "Bağlı iş" projeden bağımsız, kapanmış/iptal işler dahil düz listeydi; uyumsuz seçim 400 ile dönüyordu
  await d.click('.sidebar button.more-nav');
  await d.click('.secondary-nav button:has-text("Engeller")');
  await d.click('.content button:has-text("Engel ekle")');
  await d.selectOption('.modal select[name="project"]', { label: 'Vardiya iyileştirme' });
  const options = async () => (await d.locator('.modal select[name="task"] option').allInnerTexts()).filter((t) => !/İş seç/.test(t));
  const listed = await options();
  check(listed.length === 2 && listed.includes('Raf etiketlerini yenile') && !listed.some((t) => /Dünkü sevkiyat|Saha düzeni|Sabah sevkiyat/.test(t)),
    `Bağlı iş yalnız seçilen projenin açık işleri (${listed.join(' | ')}) (M11)`);
  await d.fill('.modal input[aria-label="Bağlı işi ara"]', 'ETIKET');
  check(JSON.stringify(await options()) === '["Raf etiketlerini yenile"]', 'Bağlı iş aranabilir, Türkçe harf katlanır (M11)');
  await d.fill('.modal input[name="title"]', 'Etiket yazıcısı bekleniyor');
  await d.selectOption('.modal select[name="task"]', { label: 'Raf etiketlerini yenile' });
  await d.click('.modal button[type="submit"]');
  await d.waitForSelector('.modal', { state: 'detached', timeout: 5000 }).catch(() => {});
  check(!(await d.locator('.modal').count()) && (await d.isVisible('text=Etiket yazıcısı bekleniyor')), 'Engel seçilen projedeki işe bağlanıp kaydedilir (M11)');
  await d.click('.sidebar nav button:has-text("İş listesi")');
  await d.click('text=Eksik koli bildirimlerini tamamla');
  await d.click('.task-drawer button:has-text("Engel kaydı ekle")');
  // M53: çözüm sorumlusu yalnız serbest metindi; M54: ayrıntı paneli ile form aynı anda iletişim penceresi sayılıyordu
  const ownerChoices = await d.$$eval('.modal input[name="owner"]', ([el]) => [...(el?.list?.options || [])].map((o) => o.value));
  check(ownerChoices.includes('Halil Ekinci'), `Çözüm sorumlusu üyelerden seçilebilir (${ownerChoices.join(', ')}) (M53)`);
  check(await d.evaluate(() => document.querySelector('.drawer-overlay')?.inert === true), 'Form açıkken ayrıntı paneli etkileşimsiz; tek iletişim penceresi (M54)');
  check(await d.locator('.modal select:near(:text("Proje"))').first().isDisabled(), 'İşten açılan engelde Proje işin projesine kilitli (M11)');
  await d.click('.modal button[aria-label="Formu kapat"]');
  await d.keyboard.press('Escape');
  // M30: Ekip panosu satırındaki düğmeler ("Başlat", "Engel / bekleme bildir") hangi işe ait olduğunu söylemiyordu
  await d.click('.sidebar nav button:has-text("Ekip panosu")');
  await d.waitForSelector('.focus-queue-end button');
  const rowNames = await d.$$eval('.focus-queue-end button', (bs) => bs.map((b) => b.getAttribute('aria-label') || ''));
  const firstTitle = await d.innerText('.focus-queue-list article .focus-task-title');
  check(rowNames.length > 0 && rowNames.every((n) => /^.+: /.test(n)) && rowNames.some((n) => n.startsWith(firstTitle.trim() + ':')),
    `Ekip panosu satır düğmelerinin adında iş başlığı var (${rowNames.slice(0, 2).join(' | ')}) (M30)`);
  // M58: "Ekip havuzuna" ana ekip seçilmeden açıklamasız kapalıydı
  await d.getByRole('button', { name: 'Yeni iş', exact: true }).first().click();
  await d.waitForSelector('.modal');
  await d.selectOption('.modal select[aria-label="İşin ana ekibi"]', '');
  const poolHint = await d.evaluate(() => {
    const b = [...document.querySelectorAll('.modal .type-switch button')].find((x) => x.textContent.includes('Ekip havuzuna'));
    const id = b?.getAttribute('aria-describedby');
    return b ? { disabled: b.disabled, hint: id ? document.getElementById(id)?.textContent || '' : '' } : null;
  });
  check(!!poolHint && poolHint.disabled && /önce bir ana ekip seç/.test(poolHint.hint),
    `Kapalı "Ekip havuzuna" nedenini aria-describedby ile söyler (${JSON.stringify(poolHint)}) (M58)`);
  await d.click('.modal button[aria-label="Formu kapat"]');
  // M55: kontrol listesi sayacı yazarken "0 adım" kalıyordu; M59: Escape yazılmış taslağı sorusuz siliyordu
  await d.getByRole('button', { name: 'Yeni iş', exact: true }).first().click();
  await d.waitForSelector('.modal');
  await d.click('.modal summary:has-text("Kontrol listesi ekle")');
  await d.fill('.modal textarea[name="checklistText"]', 'Adım bir\nAdım iki\n\nAdım üç');
  const counter = await d.innerText('.modal summary:has-text("Kontrol listesi ekle") span');
  check(counter.trim() === '3 adım', `Kontrol listesi sayacı yazarken güncellenir (${counter.trim()}) (M55)`);
  let asked = '';
  d.off('dialog', d.autoAccept);
  d.once('dialog', (dialog) => { asked = dialog.message(); dialog.dismiss(); });
  await d.keyboard.press('Escape');
  await d.waitForTimeout(200);
  const keptOpen = (await d.locator('.modal').count()) === 1;
  d.once('dialog', (dialog) => dialog.accept());
  await d.keyboard.press('Escape');
  await d.waitForTimeout(200);
  d.on('dialog', d.autoAccept);
  check(/Taslak silinsin mi/.test(asked) && keptOpen && !(await d.locator('.modal').count()),
    `Yazılmış Yeni iş taslağı Escape'te onay ister; vazgeçince form açık kalır (M59)`);
  // M65: kenar çubuğunu atlayan bağlantı yoktu (içeriğe 14 Tab)
  await d.reload();
  await d.waitForSelector('.sidebar nav button.active');
  await d.keyboard.press('Tab');
  const skip = await d.evaluate(() => document.activeElement?.textContent?.trim());
  await d.keyboard.press('Enter');
  const landed = await d.evaluate(() => document.activeElement?.id);
  check(skip === 'İçeriğe geç' && landed === 'icerik', `İlk Tab "İçeriğe geç", Enter içeriğe götürür (${skip} → ${landed}) (M65)`);
  // M26: dil değişince her ekrandan Benim panom'a dönülüyordu
  await d.click('.sidebar nav button:has-text("Ekipler")');
  await Promise.all([d.waitForEvent('load'), d.click('.sidebar .lang-switch')]);
  await d.waitForSelector('.sidebar nav button.active', { timeout: 10000 });
  const activeEn = await d.innerText('.sidebar nav button.active');
  check(/Teams/.test(activeEn) && (await d.isVisible('.team-hub')), `Dil değişince bulunulan ekran korunur (etkin: ${activeEn.trim()}) (M26)`);
  await Promise.all([d.waitForEvent('load'), d.click('.sidebar .lang-switch')]);
  await d.waitForSelector('.sidebar nav button.active', { timeout: 10000 });
  check(/Ekipler/.test(await d.innerText('.sidebar nav button.active')), 'Türkçeye dönünce de ekran korunur (M26)');
  // M34: ekranların adresi yoktu; Ekipler'de yenileme Benim panom'a dönüyordu
  await d.click('.sidebar nav button:has-text("İş listesi")');
  await d.click('.sidebar nav button:has-text("Ekipler")');
  const teamUrl = d.url();
  await d.reload();
  await d.waitForSelector('.sidebar nav button.active', { timeout: 10000 });
  const afterReload = await d.innerText('.sidebar nav button.active');
  await d.goBack();
  await d.waitForTimeout(300);
  const afterBack = await d.innerText('.sidebar nav button.active');
  check(teamUrl.endsWith('#/ekipler') && /Ekipler/.test(afterReload) && /İş listesi/.test(afterBack),
    `Ekranın adresi var: yenileme ekranı korur, geri tuşu önceki ekrana döner (${teamUrl.split('/').pop()} · ${afterReload.trim()} · ${afterBack.trim()}) (M34)`);
  // M71: karttaki sorumlu seçimi mevcut sorumluları onaysız ve geri alınamaz biçimde değiştiriyordu
  await d.click('.sidebar nav button:has-text("İş listesi")');
  const cardSelect = d.locator('select[aria-label="Eksik koli bildirimlerini tamamla sorumlularını değiştir"]').first();
  const ownerBefore = await d.locator('.ops-task', { has: cardSelect }).locator('.card-assignee-control span').first().innerText();
  await cardSelect.selectOption('none');
  const undoButton = d.locator('.toast button', { hasText: 'Geri al' });
  await undoButton.waitFor({ timeout: 5000 });
  const undoText = await d.innerText('.toast');
  await undoButton.click();
  await d.waitForFunction((name) => [...document.querySelectorAll('.ops-task')].some((c) => c.textContent.includes('Eksik koli bildirimlerini tamamla') && c.querySelector('.card-assignee-control span')?.textContent === name), ownerBefore, { timeout: 5000 }).catch(() => {});
  const ownerAfter = await d.locator('.ops-task', { has: cardSelect }).locator('.card-assignee-control span').first().innerText();
  check(undoText.includes(`${ownerBefore} çıkarıldı`) && ownerAfter === ownerBefore, `Sorumlu değişimi iletisi kimin çıkarıldığını söyler ve "Geri al" eski sorumluyu döndürür (${ownerBefore} → ${ownerAfter}) (M71)`);
  const roleSelect = d.locator('select:has(option:text("Ozan Kılınç · Görüntüleyici"))');
  await roleSelect.selectOption({ label: 'Ozan Kılınç · Görüntüleyici' });
  await d.click('.sidebar nav button:has-text("Benim panom")');
  check(!(await d.isVisible('input[placeholder^="Ne yapılacak?"]')), 'Görüntüleyici iş ekleyemiyor');
  check(d.errors.length === 0, `Sayfa hatası yok ${d.errors.join(' | ')}`);

  const m = await page({ width: 390, height: 844 });
  await m.goto(`${base}/`);
  await m.waitForSelector('text=Bugün benim gündemim');
  const overflow = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(overflow <= 1, 'Telefonda yatay taşma yok');
  check(await m.isVisible('.bottom-nav'), 'Telefonda alt menü görünüyor');
  await m.click('button[aria-label="Diğer araçlar ve ayarlar"]');
  check(await m.isVisible('.mobile-more button:has-text("English")'), 'Telefon menüsünde dil düğmesi var (M27)');
  // Ürün kararları (15 Aralık 2026): Projesiz, iş adı sınırı, Excel'de arşiv, JSON içeriği, proje aşaması, rol alanı
  const k = await page({ width: 1366, height: 900 });
  const fileText = async (download) => (await readFile(await download.path())).toString('utf8');
  await k.goto(`${base}/`);
  await k.waitForSelector('text=Bugün benim gündemim');
  await k.fill('input[placeholder^="Ne yapılacak?"]', 'u'.repeat(230));
  check((await k.inputValue('input[placeholder^="Ne yapılacak?"]')).length === 200 || await k.isVisible('text=İş adı en fazla 200 karakter'), 'Hızlı eklemede 200 karakter sınırı söyleniyor');
  await k.fill('input[placeholder^="Ne yapılacak?"]', 'Projesiz deneme işi');
  await k.keyboard.press('Enter');
  await k.waitForSelector('text=Projesiz deneme işi');
  await k.evaluate(() => {
    const key = 'pusula-offline-design-v5';
    const data = JSON.parse(localStorage.getItem(key));
    const old = { ...data.states.design.tasks.find((t) => t.id === 'd9'), id: 'arsivlik', title: 'Arşivlik eski sevkiyat' };
    (data.archives ||= {}).design = [{ ...old, archivedAt: new Date().toISOString(), archivedRev: 1 }];
    localStorage.setItem(key, JSON.stringify(data));
  });
  await k.reload();
  await k.click('.sidebar nav button:has-text("İş listesi")');
  const [excel] = await Promise.all([k.waitForEvent('download'), k.click('button:has-text("Excel\'e aktar")')]);
  const xlsx = await fileText(excel);
  check(xlsx.includes('name="Arşiv"') && xlsx.includes('Arşivlik eski sevkiyat'), "Excel'de arşivdeki işler ayrı sayfada");
  check(xlsx.includes('>Projesiz<') && xlsx.includes('name="Gebze Ana Dağıtım Merkezi"'), "Excel'de projesiz işin Proje sütunu dolu");
  await k.goto(`${base}/#/ayarlar`);
  const [json] = await Promise.all([k.waitForEvent('download'), k.click('button:has-text("Kayıtları indir (JSON)")')]);
  const records = JSON.parse(await fileText(json));
  check(records.members.length === 4 && records.comments.length >= 1 && records.activities.length >= 5 && records.archived.length === 1 && !('archivedCounts' in records), 'JSON: üyeler, yorumlar, geçmiş ve arşiv var');
  await k.goto(`${base}/#/projeler`);
  const attention = () => k.textContent('.portfolio-summary .risk b');
  const attentionBefore = Number(await attention());
  check(await k.isVisible('.project-overview:has-text("Günlük depo operasyonu") .project-counters span:has-text("Açık engel")'), 'Proje kartında açık engel sayısı var');
  if (process.env.KARAR_GORSEL) await k.screenshot({ path: process.env.KARAR_GORSEL + '/projeler.png' });
  await k.click('[aria-label="Günlük depo operasyonu projesini düzenle"]');
  await k.selectOption('select[name=stage]', 'idea');
  if (process.env.KARAR_GORSEL) await k.screenshot({ path: process.env.KARAR_GORSEL + '/proje-form.png' });
  await k.click('.modal button[type=submit], form button[type=submit]:visible');
  await k.waitForSelector('.project-health.idea');
  check(Number(await attention()) === attentionBefore - 1, 'Fikir aşamasındaki proje müdahale sayısından düşüyor');
  await k.goto(`${base}/#/ekipler`);
  await k.click('button:has-text("Üye ekle")');
  check(await k.isVisible('select[name=role]'), 'Üye ekle formunda yetki alanı açıkta');
  if (process.env.KARAR_GORSEL) await k.screenshot({ path: process.env.KARAR_GORSEL + '/uye.png' });
  check(!k.errors.length, `Karar akışlarında sayfa hatası yok ${k.errors.join(' | ')}`);

  // PUS-05: telefonda ilk iş, kaydırmadan alt menünün üstünde görünür; hızlı ekleme ve ekip kapsamı düğme arkasında
  const tel = await page({ width: 390, height: 800 });
  await tel.goto(`${base}/`);
  await tel.waitForSelector('.focus-queue');
  const kisiler = await tel.$$eval('.design-banner select option', (o) => o.map((x) => x.value));
  for (const kisi of kisiler) {
    await tel.selectOption('.design-banner select', kisi);
    await tel.click('.bottom-nav button >> nth=0');
    await tel.waitForTimeout(400);
    if (await tel.locator('.focus-queue article').count()) break;
  }
  await tel.evaluate(() => scrollTo(0, 0));
  const kart = await tel.locator('.focus-queue article').first().boundingBox();
  const menu = await tel.locator('.bottom-nav').boundingBox();
  check(!!kart && kart.y + kart.height * 0.6 < menu.y, `Telefonda ilk iş kaydırmadan görünüyor (kart ${Math.round(kart?.y)}, menü ${Math.round(menu.y)}) (PUS-05)`);
  check(!(await tel.isVisible('[aria-label="Hızlı iş adı"]')) && !(await tel.isVisible('select[aria-label="Ekip kapsamı"]')), 'Hızlı ekleme ve ekip kapsamı telefonda kapalı gelir');
  await tel.click('.quick-create-ac');
  await tel.fill('[aria-label="Hızlı iş adı"]', 'Telefondan hızlı iş');
  await tel.click('.quick-create button[type=submit]');
  await tel.waitForSelector('text=Telefondan hızlı iş');
  await tel.click('.kapsam-dugme');
  await tel.selectOption('select[aria-label="Ekip kapsamı"]', { index: 1 });
  await tel.click('.kapsam-dugme');
  check((await tel.innerText('.kapsam-dugme')).trim().length > 2 && !(await tel.isVisible('select[aria-label="Ekip kapsamı"]')), 'Seçilen ekip, seçim kapalıyken düğmede yazıyor');
  check(!tel.errors.length, `Telefon panosunda sayfa hatası yok ${tel.errors.join(' | ')}`);
} catch (e) {
  check(false, `Beklenmeyen hata: ${e.message}`);
} finally {
  await browser.close();
  server.close();
}
if (failures.length) { console.error(`${failures.length} kontrol başarısız`); process.exit(1); }
console.log('Tüm duman testleri geçti.');
