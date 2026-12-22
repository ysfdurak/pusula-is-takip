import test from 'node:test';
import assert from 'node:assert/strict';
import { degerlendir } from '../../tools/yuk-testi/sinir.mjs';

const m = (istek, hata) => ({ http_reqs: { count: istek }, hata: { count: hata } });

test('yük testi: 1000 kişide %1 üstü hata ve boş sonuç kırmızı', () => {
  assert.equal(degerlendir('sonuc/ozet-1000.json', m(10000, 1110)).kotu, true);
  assert.equal(degerlendir('sonuc/ozet-1000.json', m(10000, 35)).kotu, false);
  assert.equal(degerlendir('sonuc/k6.json', null).kotu, true);
});

test('yük testi: 1000 üstü kademe sınır denemesidir, kırmızı yapmaz', () => {
  assert.equal(degerlendir('sonuc/ozet-3000.json', m(10000, 2000)).kotu, false);
});
