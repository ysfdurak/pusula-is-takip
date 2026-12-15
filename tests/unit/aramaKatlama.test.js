// Aramada Türkçe harf katlama (çok gözlü tarama M24, 15 Aralık 2026): "isbasi" ve "ISBASI" "İşbaşı"yı bulmuyordu.
import test from 'node:test';
import assert from 'node:assert/strict';
import { foldSearch, matchesSearch } from '../../src/shared/search.js';

test('katlama: ı/i/İ/I, ş/s, ç/c, ğ/g, ö/o, ü/u ve BOM aynı anahtara iner', () => {
  assert.equal(foldSearch('İşbaşı Simülasyonu'), 'isbasi simulasyonu');
  assert.equal(foldSearch('ISBASI'), 'isbasi');
  assert.equal(foldSearch('﻿ÇĞÖÜ çğöü'), 'cgou cgou');
  assert.equal(foldSearch('ID'), foldSearch('id'));
  assert.equal(foldSearch('Hikâye'), 'hikaye');
});

test('arama: isbasi, ISBASI, işbaşı ve İŞBAŞI aynı işi bulur; boş sorgu her şeyi eşler', () => {
  const title = 'İşbaşı Simülasyonu · 4 haftalık omurga';
  for (const q of ['isbasi', 'ISBASI', 'işbaşı', 'İŞBAŞI', 'Isbasi simulasyon']) assert.ok(matchesSearch(q, title), q);
  assert.ok(!matchesSearch('kesit', title));
  assert.ok(matchesSearch('  ', title));
  assert.ok(matchesSearch('ayse', ['Ayşe Yılmaz', 'ayse@example.test']));
});
