// Arayüz sayfasının bir kez sıkıştırılıp hazır tutulması ve ETag ile 304 dönmesi (Kasım 2026 yük testi bulgusu).
import test from 'node:test';
import assert from 'node:assert/strict';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { hazirSayfa, sayfaGonder } from '../../server/app.js';

const HTML = Buffer.from('<!doctype html><title>Pusula</title>' + '<script>var x=1;</script>'.repeat(2000));

function sahteYanit() {
  const basliklar = {};
  return {
    basliklar,
    statusCode: 0,
    govde: null,
    setHeader(k, v) { basliklar[k.toLowerCase()] = v; },
    end(b) { this.govde = b; },
  };
}
const istek = (basliklar = {}, method = 'GET') => ({ method, headers: basliklar });

test('br isteyen tarayıcıya önceden sıkıştırılmış br gider, içerik aynıdır', () => {
  const s = hazirSayfa(HTML);
  const res = sahteYanit();
  sayfaGonder(istek({ 'accept-encoding': 'gzip, deflate, br, zstd' }), res, s);
  assert.equal(res.statusCode, 200);
  assert.equal(res.basliklar['content-encoding'], 'br');
  assert.equal(res.basliklar['vary'], 'Accept-Encoding');
  assert.equal(res.basliklar['cache-control'], 'no-cache');
  assert.equal(Number(res.basliklar['content-length']), res.govde.length);
  assert.ok(res.govde.length < HTML.length / 10, 'sıkıştırma etkili olmalı');
  assert.deepEqual(brotliDecompressSync(res.govde), HTML);
});

test('yalnız gzip bilen istemciye gzip, hiç bilmeyene ham sayfa gider', () => {
  const s = hazirSayfa(HTML);
  const g = sahteYanit();
  sayfaGonder(istek({ 'accept-encoding': 'gzip' }), g, s);
  assert.equal(g.basliklar['content-encoding'], 'gzip');
  assert.deepEqual(gunzipSync(g.govde), HTML);
  const h = sahteYanit();
  sayfaGonder(istek({}), h, s);
  assert.equal(h.basliklar['content-encoding'], undefined);
  assert.deepEqual(h.govde, HTML);
});

test('aynı ETag ile gelen istek 304 alır ve gövde gönderilmez', () => {
  const s = hazirSayfa(HTML);
  const ilk = sahteYanit();
  sayfaGonder(istek({ 'accept-encoding': 'br' }), ilk, s);
  const etag = ilk.basliklar['etag'];
  assert.match(etag, /^"[\w-]{22}"$/);
  for (const deger of [etag, `W/${etag}`, `"baska", ${etag}`]) {
    const r = sahteYanit();
    sayfaGonder(istek({ 'if-none-match': deger, 'accept-encoding': 'br' }), r, s);
    assert.equal(r.statusCode, 304, deger);
    assert.equal(r.govde, undefined);
  }
  const eski = sahteYanit();
  sayfaGonder(istek({ 'if-none-match': '"eski-surum"' }), eski, s);
  assert.equal(eski.statusCode, 200);
});

test('sayfa değişince ETag değişir', () => {
  assert.notEqual(hazirSayfa(HTML).etag, hazirSayfa(Buffer.concat([HTML, Buffer.from(' ')])).etag);
});
