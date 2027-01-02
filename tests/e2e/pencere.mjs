// Öteki kişinin değişikliği ekrana çizilirken açılan pencere, onun yazdığını silmez (2 Ocak 2027).
// Çizim birkaç tarayıcı görevine bölünür; düğmeye basış yanıttan 0-4 görev sonrasında tek tek denenir, gecikmeye bırakılmaz.
// Kullanım: npm run build:pilot && node tests/e2e/pencere.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

const port = Number(process.env.PENCERE_KAPI) || 5700 + Math.floor(Math.random() * 200);
const base = `http://127.0.0.1:${port}`;
const env = { ...process.env, NODE_ENV: '', AUTH_MODE: 'dev', PUSULA_ADMINS: 'deneme@sirket.test', APP_URL: base + '/', PORT: String(port), HOST: '127.0.0.1', DATA_DIR: mkdtempSync(join(tmpdir(), 'pusula-pencere-')), MAIL_MODE: 'off' };
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((tamam, olmadi) => {
  server.stdout.on('data', (d) => String(d).includes('Pusula pilot sunucusu') && tamam());
  server.on('exit', (kod) => olmadi(Error('sunucu kapandı: ' + kod)));
});
const failures = [];
const check = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${label}`); if (!ok) failures.push(label); };
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const GOREVLER = [0, 1, 2, 3, 4];

// Tetikten sonraki ilk çalışma alanı yanıtından `gorev` tarayıcı görevi sonra düğmeye basar.
const basArada = (page, tetik, dugme, gorev) =>
  page.evaluate(([tetik, dugme, gorev]) => new Promise((tamam, olmadi) => {
    setTimeout(() => olmadi(Error('yanıt gelmedi: ' + dugme)), 8000);
    const p = Response.prototype, asil = p.json;
    p.json = async function () {
      const x = await asil.call(this);
      if (/\/api\/workspace/.test(this.url) && x.revision !== undefined) {
        p.json = asil;
        const k = new MessageChannel();
        let n = gorev;
        k.port1.onmessage = () => (n-- ? k.port2.postMessage(0) : (document.querySelector(dugme).click(), tamam()));
        k.port2.postMessage(0);
      }
      return x;
    };
    if (tetik) document.querySelector(tetik).click();
    else window.dispatchEvent(new Event('focus'));
  }), [tetik, dugme, gorev]);

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => check(false, 'sayfa hatası: ' + e));
  await page.goto(base + '/auth/dev?email=deneme@sirket.test');
  await page.waitForSelector('.sidebar');
  const istek = async (govde) => {
    const r = await context.request.post(base + '/api/workspace', { data: govde, headers: { origin: base } });
    const b = await r.json();
    if (!r.ok()) throw Error(JSON.stringify(b));
    return b;
  };
  const id = (await (await context.request.get(base + '/api/workspace')).json()).workspaces[0].id;
  const al = async () => (await context.request.get(base + '/api/workspace?id=' + id)).json();
  // Öteki kişinin kaydı
  const oteki = async (degistir) => {
    const d = await al();
    degistir(d.state);
    await istek({ action: 'save', id, revision: d.revision, state: d.state });
  };
  for (const ad of ['ali', 'ayse']) await istek({ action: 'member', id, email: ad + '@sirket.test', name: ad, department: '', role: 'editor', active: true, originalEmail: '' });
  await page.fill('input[placeholder^="Ne yapılacak?"]', 'İş A');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(800);
  await oteki((s) => {
    s.teams.push({ id: 'e1', name: 'Ekip', members: [], leads: [], active: true, workTypes: ['Sayım'] });
    s.projects.push({ id: 'p1', name: 'Proje', goal: 'Amaç', scope: 'Kapsam', excluded: 'Yok', date: '' });
    s.decisions.push({ id: 'k1', project: 'p1', title: 'Karar', reason: 'neden', impact: 'Etki', date: '2027-01-02' });
    s.blockers.push({ id: 'b1', project: 'p1', task: '', title: 'Engel', owner: 'Kişi', resolved: false });
  });
  const isId = (await al()).state.tasks[0].id;
  const PENCERE = '.modal-backdrop form, [role=dialog] form';
  const kaydet = async () => {
    await page.locator('[role=dialog] form button[type=submit]').click();
    await page.locator('[role=dialog] form').first().waitFor({ state: 'detached', timeout: 8000 }).catch(() => {});
  };
  const ekran = async (ad, isAcik = '') => {
    await page.goto('about:blank');
    await page.goto(base + '/' + (isAcik ? '?task=' + isId : '') + '#/' + ad);
    await page.waitForSelector('.sidebar');
    await page.waitForTimeout(500);
  };
  const kayit = async (bolum, kimlik) => (await al()).state[bolum].find((x) => x.id === kimlik);
  const yaz = (secici, deger) => page.locator('[role=dialog] form').locator(secici).first().fill(deger);

  // [ad, ekran, tetik, düğme, bölüm, kimlik, ötekinin yazdığı, pencerede yapılan, benim yazdığım]
  const ACILANLAR = [
    ['ekip', 'ekipler', '', '.team-definition-card footer button:last-child, .team-hub article footer button:last-child', 'teams', 'e1', (x, i) => { x.workTypes = [...x.workTypes, 'Tür ' + i]; }, (i) => yaz('input[maxlength="120"]', 'Ekip ' + i), (x, i) => x.name === 'Ekip ' + i],
    ['proje', 'projeler', '', '[aria-label$="projesini düzenle"]', 'projects', 'p1', (x, i) => { x.goal = 'Amaç ' + i; }, (i) => yaz('input[name=name]', 'Proje ' + i), (x, i) => x.name === 'Proje ' + i],
    ['karar', 'kararlar', '', '.record-card button:last-child', 'decisions', 'k1', (x, i) => { x.impact = 'Etki ' + i; }, (i) => yaz('input[name=title]', 'Karar ' + i), (x, i) => x.title === 'Karar ' + i],
    ['engel', 'engeller', '', '.record-card button:last-child', 'blockers', 'b1', (x, i) => { x.owner = 'Kişi ' + i; }, (i) => yaz('input[name=title]', 'Engel ' + i), (x, i) => x.title === 'Engel ' + i],
    ['iş', 'isler', '.task-quick-actions button', '.drawer-top button.small-button:has(svg.lucide-pencil)', 'tasks', isId, (x, i) => { x.description = 'Açıklama ' + i; }, (i) => yaz('input[name=title]', 'İş ' + i), (x, i) => x.title === 'İş ' + i],
    ['sorumlular', 'isler', '.task-quick-actions button', '.drawer-people', 'tasks', isId, (x, i) => { x.phase = 'Bölüm ' + i; x.assignees = i % 2 ? ['deneme@sirket.test'] : ['deneme@sirket.test', 'ali@sirket.test']; x.kind = i % 2 ? 'individual' : 'shared'; }, async () => {}, () => true],
  ];
  for (const [ad, yer, tetik, dugme, bolum, kimlik, onun, benim, yazildi] of ACILANLAR) {
    const ac = () => ekran(yer, tetik);
    await ac();
    const bozuk = [];
    for (const i of GOREVLER) {
      let beklenen;
      await oteki((s) => { const x = s[bolum].find((y) => y.id === kimlik); onun(x, i); beklenen = structuredClone(x); });
      await basArada(page, tetik, dugme, i);
      await page.locator('[role=dialog] form').first().waitFor();
      await page.waitForTimeout(tetik ? 700 : 100);
      await benim(i);
      await kaydet();
      const k = await kayit(bolum, kimlik);
      const alanlar = { teams: ['workTypes'], projects: ['goal'], decisions: ['impact'], blockers: ['owner'], tasks: ad === 'iş' ? ['description'] : ['phase', 'assignees'] }[bolum];
      for (const a of alanlar) if (JSON.stringify(k[a]) !== JSON.stringify(beklenen[a])) bozuk.push(`${i}. görev: ${a} ${JSON.stringify(beklenen[a])} → ${JSON.stringify(k[a])}`);
      if (!yazildi(k, i)) bozuk.push(`${i}. görev: benim yazdığım kayıtlı değil`, (await page.locator('[role=dialog]').allInnerTexts()).join(' ').slice(0, 300));
      if (await page.locator('[role=dialog]:not(.task-drawer)').count()) { await page.keyboard.press('Escape'); await ac(); }
      await page.waitForTimeout(300);
    }
    check(!bozuk.length, `${ad} penceresi: ikisinin yazdığı da kayıtlı ${bozuk.join(' | ')}`);
  }

  // Sorumlular penceresi açıkken öteki başka bir alanı iki kez değiştirir: dokunulmayan alan sorulmaz
  await ekran('isler', true);
  await oteki((s) => { const x = s.tasks.find((y) => y.id === isId); x.phase = 'Depo'; x.assignees = []; x.kind = 'individual'; });
  await basArada(page, '.task-quick-actions button', '.drawer-people', 0);
  await page.locator('[role=dialog] form').first().waitFor();
  await page.waitForTimeout(900);
  await oteki((s) => { s.tasks.find((y) => y.id === isId).phase = 'Sevk'; });
  await page.locator('[role=dialog] form button[type=submit]').click();
  await page.waitForTimeout(1200);
  const soruldu = await page.locator('.conflict-dialog').count();
  check(!soruldu && (await kayit('tasks', isId)).phase === 'Sevk', 'Pencerenin yazmadığı alan sorulmaz, ötekinin son hâli kalır');

  // İş, penceresi açılırken listeden düşer: kaydedildi denmez, kişiye söylenir
  await oteki((s) => { const x = s.tasks.find((y) => y.id === isId); s.tasks.push({ ...structuredClone(x), id: 'dusen', title: 'Düşen iş', depends: [], waitingReason: 'information', waitingNote: 'Koli' }); });
  await ekran('isler');
  await page.locator('.waiting-chip').first().waitFor();
  await oteki((s) => { s.tasks = s.tasks.filter((x) => x.id !== 'dusen'); });
  await basArada(page, '', '.waiting-chip', 0);
  await page.locator('[role=dialog] form').first().waitFor();
  await page.waitForTimeout(300);
  await yaz('textarea', 'Yarın gelecek');
  await page.locator('[role=dialog] form button[type=submit]').click();
  await page.waitForTimeout(900);
  const dusen = page.locator('[role=dialog]');
  check((await dusen.count()) === 1 && /artık listede bulunmuyor/.test(await dusen.innerText()) && (await dusen.locator('textarea').inputValue()) === 'Yarın gelecek', 'Listeden düşen iş kaydedildi sanılmaz, yazılan formda kalır');

  // Üye formu açıkken başkası üyeyi kapatır: yalnız adı düzelten kayıt onu yeniden açmaz; aynı alanda ileti çıkar, form durur
  await ekran('ekipler');
  const uyeKaydi = (o) => istek({ action: 'member', id, email: 'ali@sirket.test', originalEmail: 'ali@sirket.test', name: 'ali', department: '', role: 'editor', active: true, ...o });
  const ali = async () => (await al()).members.find((m) => m.email === 'ali@sirket.test');
  await page.click('[aria-label="ali bilgilerini düzenle"]');
  await uyeKaydi({ role: 'viewer', active: false });
  await yaz('input[name=name]', 'Ali Kaya');
  await kaydet();
  let uye = await ali();
  check(uye.name === 'Ali Kaya' && uye.role === 'viewer' && !uye.active, 'Eski üye formu kapatılan kişiyi yeniden açmıyor ' + JSON.stringify(uye));
  await page.click('[aria-label="Ali Kaya bilgilerini düzenle"]');
  await uyeKaydi({ name: 'Ali Demir' });
  await yaz('input[name=name]', 'Ali Kara');
  await page.locator('[role=dialog] form button[type=submit]').click();
  await page.waitForSelector('[role=dialog] >> text=başkası değiştirdi');
  check((await ali()).name === 'Ali Demir' && (await page.inputValue('[role=dialog] input[name=name]')) === 'Ali Kara', 'Aynı üye alanında ileti çıkar, yazılan formda kalır');

  // Ayarlar: eski sekmede bir bildirim kuralı değişince ötekinin kapattığı kural geri açılmaz
  await ekran('ayarlar');
  const kurallar = page.locator('.switch-row input:not(:disabled)');
  await istek({ action: 'policy', id, policy: { assigned: true, status: true, comment: true, completed: true, managers: false } });
  await kurallar.first().click();
  await page.waitForTimeout(800);
  const kural = (await al()).policy;
  check(kural.managers === false && Object.values(kural).filter((x) => !x).length === 2, 'Eski sekmede değişen bildirim kuralı ötekinin kapattığını açmıyor ' + JSON.stringify(kural));
  check((await kurallar.evaluateAll((l) => l.filter((x) => !x.checked).length)) === 2, 'Kaydedince ötekinin değiştirdiği kural da ekranda');

  // Aynı alan: çakışma sorulur, "Forma dön"de yazılan durur, seçim kaydedilir
  await ekran('ekipler');
  const sorulan = [];
  for (const i of GOREVLER) {
    await oteki((s) => { s.teams[0].name = 'Onun adı ' + i; });
    await basArada(page, '', ACILANLAR[0][3], i);
    await page.locator('[role=dialog] form').first().waitFor();
    const gorulen = await page.locator('[role=dialog] form input[maxlength="120"]').first().inputValue();
    await yaz('input[maxlength="120"]', 'Benim adım ' + i);
    await page.locator('[role=dialog] form button[type=submit]').click();
    await page.waitForTimeout(700);
    const pencere = page.locator('.conflict-dialog');
    if (gorulen === 'Onun adı ' + i) { await page.waitForTimeout(300); continue; } // kişi ötekinin adını gördü, bilerek değiştirdi
    sorulan.push([i, (await pencere.count()) === 1 && /Onun adı/.test(await pencere.innerText()) && (await kayit('teams', 'e1')).name === 'Onun adı ' + i]);
    if (!(await pencere.count())) continue;
    await pencere.getByRole('button', { name: 'Forma dön' }).click();
    sorulan.push([i, (await page.locator('[role=dialog] form input[maxlength="120"]').first().inputValue()) === 'Benim adım ' + i]);
    await page.locator('[role=dialog] form button[type=submit]').click();
    await pencere.getByText('Benim değişikliğim').click();
    await pencere.getByRole('button', { name: 'Seçimlerimle kaydet' }).click();
    await page.waitForTimeout(700);
    sorulan.push([i, (await kayit('teams', 'e1')).name === 'Benim adım ' + i]);
  }
  check(sorulan.length > 0 && sorulan.every((x) => x[1]), 'Aynı alanı ikisi de değiştirdiyse sorulur, yazılan formda kalır ' + JSON.stringify(sorulan));
} catch (e) {
  check(false, `Beklenmeyen hata: ${e.stack.slice(0, 900)}`);
} finally {
  await browser.close();
  server.removeAllListeners('exit');
  server.kill('SIGTERM');
}
if (failures.length) { console.error(`${failures.length} kontrol başarısız`); process.exit(1); }
console.log('Pencere testleri geçti.');
