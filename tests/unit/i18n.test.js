// Dil desteği: sözlük, kalıplı çeviri, sunucu sayfalarının çevrilmesi ve örnek verinin dile göre açılması.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { translateText, translateDeep } from '../../src/shared/i18n/translate.js';
import { translateHtml, translateSample, langOf } from '../../server/i18n.js';
import { createSampleData } from '../../src/shared/sampleData.js';

const EN = JSON.parse(readFileSync(new URL('../../src/shared/i18n/en.json', import.meta.url), 'utf8'));

test('sözlükte boş karşılık yok', () => {
  for (const [k, v] of Object.entries(EN)) assert.ok(typeof v === 'string' && v.length > 0, k);
});

test('kalıplı çeviri: değer yerleşir', () => {
  assert.equal(translateText(EN, 'İş atandı: Raf sayımı'), 'Task assigned: Raf sayımı');
  assert.equal(translateHtml('en', '<title>Demo alanın hazır · Pusula</title>'), '<title>Your demo workspace is ready · Pusula</title>');
  assert.equal(translateText(EN, 'Sözlükte olmayan metin'), 'Sözlükte olmayan metin');
});

test('sunucu sayfası: metinler çevrilir, kaçışlı karakterler korunur', () => {
  const html = '<html lang="tr"><h1>Sayfa bulunamadı</h1><a>Pusula&#39;ya dön →</a></html>';
  assert.equal(translateHtml('en', html), '<html lang="en"><h1>Page not found</h1><a>Back to Pusula →</a></html>');
  assert.equal(translateHtml('tr', html), html);
});

test('dil seçimi: adres, sonra çerez, yoksa Türkçe', () => {
  const req = (cookie) => ({ headers: { cookie } });
  assert.equal(langOf(req(''), new URL('http://x/?lang=en')), 'en');
  assert.equal(langOf(req('a=1; pusula_dil=en'), new URL('http://x/')), 'en');
  assert.equal(langOf(req('pusula_dil=en'), new URL('http://x/?lang=tr')), 'tr');
  assert.equal(langOf(req(''), new URL('http://x/')), 'tr');
});

test('örnek veri İngilizce açılır; kimlik ve kodlar değişmez', () => {
  const tr = createSampleData(Date.UTC(2026, 10, 15));
  const en = translateSample('en', tr);
  const tasksTr = tr.states.design.tasks, tasksEn = en.states.design.tasks;
  assert.equal(tasksEn.length, tasksTr.length);
  assert.ok(tasksEn.some((t) => t.title === 'Morning shipping check'));
  tasksEn.forEach((t, i) => { assert.equal(t.id, tasksTr[i].id); assert.equal(t.status, tasksTr[i].status); });
  assert.deepEqual(translateSample('tr', tr), tr);
  assert.deepEqual(translateDeep(EN, { status: 'done' }), { status: 'done' });
});

test('İngilizcede sayı 1 ise çoğul isim tekile döner', async () => {
  const { fill, singularize } = await import('../../src/shared/i18n/translate.js');
  assert.equal(fill('{0} tasks overdue', [1]), '1 task overdue');
  assert.equal(fill('{0} tasks overdue', [3]), '3 tasks overdue');
  assert.equal(fill('{0} of {1} records', [1, 1]), '1 of 1 record');
  assert.equal(singularize('timesheet warnings'), 'timesheet warning');
  assert.equal(singularize('People'), 'Person');
  assert.equal(singularize('In progress'), 'In progress');
});

// Çok gözlü tarama M25 (15 Aralık 2026): Ayarlar'daki Arşiv bölümü ve Arşiv ekranı İngilizcede Türkçe kalmıştı;
// sözlükte karşılığı olmayan Türkçe arayüz metni derlemede sessizce Türkçe kalır.
test('arayüzdeki her Türkçe metnin İngilizce karşılığı var (Türkçe harf taşımayan da)', async () => {
  const { readdirSync } = await import('node:fs');
  const { join, relative } = await import('node:path');
  const { candidates, isNatural, TR } = await import('../../ceviri/ortak.js');
  const root = new URL('../../', import.meta.url).pathname;
  // Kişi adları ve dil adı çevrilmez
  const keep = new Set(['Türkçe', 'Nihat Bozkurt', 'Ozan Kılınç']);
  const files = [];
  const walk = (d) => readdirSync(d, { withFileTypes: true }).forEach((e) => {
    const p = join(d, e.name);
    if (e.isDirectory()) { if (e.name !== 'mcp-app' && e.name !== 'i18n') walk(p); }
    else if (/\.(js|jsx)$/.test(e.name) && e.name !== 'i18n.js' && !e.name.startsWith('ortak-')) files.push(p); // ortak-*: iki dili kendi taşır
  });
  walk(join(root, 'src'));
  // "Devret", "Toplam tutar" gibi metinde Türkçe harf yok: sözlüğün Türkçe yanında geçip İngilizce yanında geçmeyen sözcükle tanınır
  // (İvme'de denetim böyle metinleri atlayıp "eksik yok" diyordu, 1 Ocak 2027). Küçük harfli tek sözcük kod sayılır.
  const sozcuk = (s) => s.toLocaleLowerCase('tr').match(/[a-zçğıöşü]{3,}/g) || [];
  const ing = new Set(Object.values(EN).flatMap((v) => String(v).toLowerCase().match(/[a-z]{3,}/g) || []));
  const turkce = new Set(Object.keys(EN).flatMap(sozcuk).filter((k) => !ing.has(k)));
  const turkceMi = (s) => TR.test(s) || ((/\s/.test(s.trim()) || /^[A-Z]/.test(s.trim())) && sozcuk(s).some((k) => turkce.has(k)));
  for (const [s, beklenen] of [['Sorumlu', true], ['Yeni proje', true], ['flex items-center', false], ['proje', false], ['Team board', false]]) assert.equal(turkceMi(s), beklenen, s);
  const missing = [];
  for (const f of files) {
    for (const it of candidates(readFileSync(f, 'utf8'))) {
      const probe = it.kind === 'tpl' ? it.key.replace(/\{\d+\}/g, ' ') : it.key;
      if (EN[it.key] === undefined && isNatural(probe) && turkceMi(probe) && !keep.has(it.key)) missing.push(`${relative(root, f)}: ${it.key}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('uzun kullanıcı metni kalıplarla eşleştirilmez, sunucuyu bekletmez; kendi iletilerimiz çevrilir', () => {
  const uzun = ('Termin yılı ' + ' ile arasında olmalı (yazılan: '.repeat(400)).slice(0, 5000);
  const satirli = 'a\n'.repeat(500000);
  const bas = performance.now();
  for (let i = 0; i < 20; i++) assert.equal(translateText(EN, uzun + i), uzun + i);
  assert.equal(translateText(EN, satirli), satirli);
  const ms = performance.now() - bas;
  assert.ok(ms < 400, `${Math.round(ms)} ms`); // düzeltmeden önce 2 saniyenin üstündeydi
  // Sözlükteki her ileti, değeri 200 harf olsa da sınırın altında kalır ve çevrilir
  const ad = 'Ş'.repeat(200);
  for (const k of Object.keys(EN)) if (/^[^{]{6,}\{0\}[^{]*$/.test(k)) assert.notEqual(translateText(EN, k.replace('{0}', ad)), k.replace('{0}', ad), k);
  assert.equal(translateText(EN, 'İş atandı: ' + 'x'.repeat(989)), 'Task assigned: ' + 'x'.repeat(989));
});
