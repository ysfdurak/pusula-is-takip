// Koddaki parçaya eklenen değerle kurulan iletiler ('Ekip bulunamadı: ' + ad) İngilizcede tümüyle Türkçe kalıyordu (1 Ocak 2027).
// Çevirmen Destek Merkezi'nden alındı (lib/i18n/translate.mjs); bu dosya onun tests/ceviri-iki-nokta.test.mjs'inin Pusula eşidir.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fill, translateDeep, translateText } from '../../src/shared/i18n/translate.js';
import { completionIssues } from '../../src/shared/taskRules.js';

const EN = JSON.parse(readFileSync(new URL('../../src/shared/i18n/en.json', import.meta.url), 'utf8'));
const cevir = (s) => translateText(EN, s);
// Kullanıcı verisi: sözlükte olmayan, iki noktalı ve sözlükte anahtarı olan (çevrilmemeli) değerler
const VERI = ['55', 'A: B', 'Tamamlandı', 'X-1 (yedek)'];

test('sözlükteki iki noktalı iletiler tam çevrilir, eklenen değer olduğu gibi kalır', () => {
  let denenen = 0;
  for (const k of Object.keys(EN)) {
    if (!k.includes(':') || /^\s/.test(k)) continue; // boşlukla başlayan anahtar ara parçadır, iletinin başı olamaz
    const ornek = [];
    if (/\{\d+\}/.test(k)) { const d = ['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7', 'Q8']; ornek.push([fill(k, d), fill(EN[k], d)]); }
    else if (Object.hasOwn(EN, k + '{0}')) continue; // kalıbıyla yukarıda deneniyor
    else if (/(: |\()$/.test(k)) for (const d of VERI) { const s = k.endsWith('(') ? ')' : ''; ornek.push([k + d + s, EN[k] + d + s]); }
    else ornek.push([k, EN[k]]);
    for (const [tr, en] of ornek) { assert.equal(cevir(tr), en, tr); denenen++; }
  }
  assert.ok(denenen > 100, String(denenen));
});

test('kalıba ve parçaya gelen ad, sözlükte olsa da iki nokta taşısa da çevrilmez', () => {
  // Altı bildirim başlığı, iki dilde aynı ad
  for (const [tr, en] of [['Yeni yorum', 'New comment'], ['İş atandı', 'Task assigned'], ['İş tamamlandı', 'Task completed'], ['Durum değişti', 'Status changed'], ['Ekip havuzunda yeni iş', 'New task in the team pool'], ['Engel bildirildi', null]])
    for (const ad of ['Engel: vana', 'Yapılacak', 'Tekrar: sayım', 'İş atandı: Yapılacak']) {
      assert.equal(cevir(`${tr}: ${ad}`), `${en ?? EN['Engel bildirildi: '].replace(/: $/, '')}: ${ad}`);
    }
  let denenen = 0;
  for (const k of Object.keys(EN)) {
    if (!/^[^{]{4,}.*\{\d+\}/s.test(k)) continue;
    for (const ad of ['Yapılacak', 'Engel: vana']) {
      const d = [ad, 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7', 'Q8'];
      assert.equal(cevir(fill(k, d)), fill(EN[k], d), k);
      denenen++;
    }
  }
  assert.ok(denenen > 50, String(denenen));
  // Örnek veride iş adları bizimdir: bildirim başlığı, çevrilen iş adıyla aynı kalır
  const is = Object.keys(EN).find((k) => /^Sabah sevkiyat/.test(k));
  assert.deepEqual(translateDeep(EN, { title: 'İş atandı: ' + is }, new Set(), true), { title: 'Task assigned: ' + EN[is] });
});

test('tamamlanamayan işin bütün nedenleri çevrilir', () => {
  const is = { id: '1', depends: ['2', 'yok'], waitingReason: 'x', checklistRequired: true, checklist: [{ done: false }], requireApproval: true, criteria: '', verified: false };
  const alan = { blockers: [{ task: '1', title: 'Kapı 3 kapalı' }], tasks: [{ id: '2', title: 'Tamamlandı', status: 'todo' }] };
  const en = cevir('Bu iş henüz tamamlanamaz:\n' + completionIssues(is, alan).join('\n')).split('\n');
  assert.deepEqual([en[1], en[2]], ['Kapı 3 kapalı', 'Prerequisite: Tamamlandı'], 'engelin ve ön koşulun adı kullanıcınındır');
  assert.equal(en.length, 8);
  for (const x of [en[0], ...en.slice(3)]) assert.doesNotMatch(x, /[çğışöüİ]|Bekleme|Zorunlu/, x);
});

test('kullanıcının yazdığı metin çevrilmez', () => {
  for (const s of ['Kapı notu: yarın gel', 'Satırı olmayan yazı (x)', '55: 66']) assert.equal(cevir(s), s);
  assert.deepEqual(translateDeep(EN, { baslik: 'Engel: kapı bozuk', not: 'Etkisi: büyük\nÖn koşul: sayım' }), { baslik: 'Engel: kapı bozuk', not: 'Etkisi: büyük\nÖn koşul: sayım' });
});
